/** « Profil de facturation » (clients-ux.md §9), on its own or after a refused conversion (§9.4). */
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { type FieldErrors, type Resolver, useForm, useWatch } from "react-hook-form";
import { FormBanner, QuickCreateModal, RadioGroupField, TextField, useAnnounce } from "@/components/ui-kit";
import { t } from "@/i18n";
import { formatIdentifier } from "@/lib/identifiers";
import { CountryField } from "../../contacts/detail/points/CountryField";
import { isNotFound, isStale } from "../../contacts/errors";
import { type Client, detailKey } from "../../contacts/keys";
import { useRecord } from "../../contacts/queries";
import {
  addressText,
  type BillingValues,
  billingPatch,
  billingValues,
  type Fallbacks,
  fallbacksOf,
  requiresNumbers,
  sameProfile,
  showsNumbers,
} from "../billing";
import { cardOfClient, type MoveOutcome, type MoveTarget, moveProspect } from "../move";
import { clientRef, updateClient } from "../writes";
import { conflictError } from "./errors";
import { toastRefused } from "./outcome";

export interface BillingDialogProps {
  /** The stored record: the form opens on it, and follows it where nothing was typed. */
  record: Client;
  /** A conversion was refused with `error`: saving converts to `target`. */
  convert?: { target: MoveTarget; error: unknown } | undefined;
  /** What the focus goes back to on close. */
  opener?: HTMLElement | null | undefined;
  /** It closes: with what came of the conversion, else `null`. A conversion is for the caller to tell. */
  onClose: (outcome: MoveOutcome | null) => void;
  /** Once closed after a conversion, in place of giving the focus back. */
  afterConvert?: ((outcome: MoveOutcome) => void) | undefined;
}

const TITLE = "clients.billing.title";

/** What is checked before anything is sent; the server has every rule. */
function missingNumbers(values: BillingValues, fallbacks: Fallbacks, client: boolean): FieldErrors<BillingValues> {
  if (!requiresNumbers(values, fallbacks, client)) return {};
  const missing = (typed: string, fallback: string | null | undefined) => typed.trim() === "" && fallback === null;
  const issue = (message: string) => ({ type: "required", message });
  return {
    ...(missing(values.billing_siren, fallbacks.siren) && {
      billing_siren: issue("validation.client.professional_requires_siren"),
    }),
    ...(missing(values.billing_vat_number, fallbacks.vatNumber) && {
      billing_vat_number: issue("validation.client.professional_requires_vat"),
    }),
  };
}

export function BillingDialog({ record, convert, opener, onClose, afterConvert }: BillingDialogProps) {
  const client = useQueryClient();
  const announce = useAnnounce();
  const helpId = useId();
  const noticeId = useId();
  const contact = useRecord(record.contact.kind, record.contact.id).data;
  /** The record whose version is sent: a save must not overwrite what changed since. */
  const [base, setBase] = useState(record);
  const fallbacks = fallbacksOf(base, contact);
  const isClient = convert !== undefined || base.stage === "client";

  const rules = useRef({ fallbacks, isClient });
  rules.current = { fallbacks, isClient };
  const resolver: Resolver<BillingValues> = (values) => {
    const errors = missingNumbers(values, rules.current.fallbacks, rules.current.isClient);
    return Object.keys(errors).length > 0 ? { values: {}, errors } : { values, errors: {} };
  };
  const form = useForm<BillingValues>({ resolver, defaultValues: billingValues(record) });
  // Read during render: react-hook-form tracks `dirtyFields`, which `rebase` relies on, once something asks for it.
  const { isDirty, dirtyFields } = form.formState;
  void dirtyFields;
  const values = useWatch({ control: form.control }) as BillingValues;
  const professional = values.is_professional === "professional";
  const numbers = showsNumbers(professional, base);
  const required = requiresNumbers(values, fallbacks, isClient);

  /** The fields nobody touched take the values of `next`, and its version is the one to send. */
  const rebase = (next: Client) => {
    form.reset(billingValues(next), { keepDirtyValues: true, keepErrors: true });
    setBase(next);
  };
  // A version that changes nothing for this form, or finds it untouched, is no conflict.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on a new version only.
  useEffect(() => {
    if (record !== base && (!isDirty || sameProfile(record, base))) rebase(record);
  }, [record]);

  const outcome = useRef<MoveOutcome | null>(null);
  const submit = async (typed: BillingValues) => {
    const saved = await updateClient(client, base.id, billingPatch(typed, numbers), base.updated_at).catch((error) => {
      const stored = isStale(error) && client.getQueryData<Client>(detailKey(clientRef(base.id)));
      if (stored) rebase(stored);
      throw error;
    });
    // Deleted from this window meanwhile.
    if (saved === null) return;
    announce(t("clients.billing.saved"));
    if (!convert) return;

    // Saved, whatever comes of the conversion: nothing typed is left to keep.
    form.reset(billingValues(saved), { keepFieldsRef: true });
    setBase(saved);
    const result = await moveProspect(client, cardOfClient(saved), convert.target);
    if (result.kind === "billing") throw result.error;
    if (result.kind === "changed") {
      rebase(result.record);
      throw conflictError();
    }
    if (result.kind === "failed" && !isNotFound(result.error)) throw result.error;
    toastRefused(result);
    outcome.current = result;
    return afterConvert && (() => afterConvert(result));
  };

  const followed = (value: string | null | undefined) => value && { help: t("clients.billing.fallback", { value }) };
  const { address } = fallbacks;
  const addressHelp =
    address === undefined
      ? undefined
      : address === null
        ? t("clients.billing.no_contact_address")
        : t("clients.billing.fallback_address", { address: addressText(address) });

  return (
    <QuickCreateModal
      open
      title={TITLE}
      form={form}
      onSubmit={submit}
      onOpenChange={(open) => !open && onClose(outcome.current)}
      submitVerb={
        convert
          ? { label: "clients.billing.submit_convert", busy: "clients.converting" }
          : { label: "contacts.point.save", busy: "firm.saving" }
      }
      submitHint={!convert}
      describedBy={convert && noticeId}
      initialError={convert?.error}
      opener={opener}
    >
      {convert && <FormBanner tone="info" id={noticeId} message={t("clients.billing.convert_banner")} />}
      <RadioGroupField
        name="is_professional"
        label={t("clients.billing.type")}
        required
        orientation="horizontal"
        options={[
          { value: "professional", label: t("clients.billing.professional") },
          { value: "consumer", label: t("clients.billing.consumer") },
        ]}
      />
      <TextField name="billing_name" label={t("clients.billing.name")} {...followed(fallbacks.name)} />
      <fieldset aria-describedby={addressHelp && helpId} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
        <legend className="corps-fort mb-1 p-0 text-foreground">{t("clients.billing.address")}</legend>
        {addressHelp && (
          <p id={helpId} className="corps wrap-anywhere text-muted-foreground">
            {addressHelp}
          </p>
        )}
        <TextField name="billing_address.line1" label={t("firm.field.address_line1")} />
        <TextField name="billing_address.line2" label={t("firm.field.address_line2")} />
        <div className="flex gap-3">
          <div className="w-[9.375rem] shrink-0">
            <TextField name="billing_address.postal_code" label={t("firm.field.postal_code")} />
          </div>
          <div className="min-w-0 flex-1">
            <TextField name="billing_address.city" label={t("firm.field.city")} />
          </div>
        </div>
        <CountryField name="billing_address.country" />
      </fieldset>
      {numbers && (
        <>
          <TextField
            name="billing_siren"
            label={t("firm.field.siren")}
            required={required}
            {...followed(fallbacks.siren && formatIdentifier("siren", fallbacks.siren))}
          />
          <TextField
            name="billing_vat_number"
            label={t("contacts.field.vat_number")}
            required={required}
            {...followed(fallbacks.vatNumber && formatIdentifier("vat_number", fallbacks.vatNumber))}
          />
        </>
      )}
    </QuickCreateModal>
  );
}
