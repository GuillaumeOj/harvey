/** The inline form of a contact point, or of a company's head office (contacts-ux.md §5.3, §4.2). */
import { useQueryClient } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useController, useForm, useFormContext, useWatch } from "react-hook-form";
import type { ContactPointKind } from "@/bindings";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Combobox,
  Field,
  Form,
  FormBanner,
  fieldNotes,
  mapAppErrorToForm,
  TextField,
  useAnnounce,
} from "@/components/ui-kit";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { ConflictNotice } from "@/components/ui-kit/form/ConflictNotice";
import { useFieldControl } from "@/components/ui-kit/form/Field";
import { type MessageKey, t } from "@/i18n";
import { formatAppError } from "@/lib/errors";
import {
  addContactPoint,
  type ContactPoint,
  type ContactPointValues,
  compareOpened,
  editContactPoint,
  HEAD_OFFICE,
  saveHeadOffice,
} from "../../contactPoints";
import { ChangedElsewhere } from "../../errors";
import type { RecordRef } from "../../keys";
import { countryOption, countryOptions, FRANCE } from "./countries";
import { KIND } from "./pointText";
import { usePointForms } from "./usePointForms";

const TEXTS = ["value", "address_line1", "address_line2", "postal_code", "city", "country", "label"] as const;
type Values = Record<(typeof TEXTS)[number], string> & { is_primary: boolean };

function valuesOf(point: ContactPoint | null, isPrimary: boolean): Values {
  const texts = Object.fromEntries(TEXTS.map((field) => [field, point?.[field] ?? ""])) as Omit<Values, "is_primary">;
  return { ...texts, country: texts.country || FRANCE, is_primary: point?.is_primary ?? isPrimary };
}

/** What is sent: the fields of the kind only, `null` for an empty one. */
function pointOf(kind: ContactPointKind, values: Values): ContactPointValues {
  const text = (field: (typeof TEXTS)[number]) => values[field].trim() || null;
  const common = { kind, label: text("label"), is_primary: values.is_primary };
  if (kind !== "address") return { ...common, value: text("value") };
  return {
    ...common,
    address_line1: text("address_line1"),
    address_line2: text("address_line2"),
    postal_code: text("postal_code"),
    city: text("city"),
    country: text("country"),
  };
}

const ADDRESS = ["address_line1", "address_line2", "postal_code", "city", "country"] as const;

/**
 * What « Enregistrer ma saisie » writes over `stored`: what was typed or checked since the form `opened`, and the stored
 * value of the rest. An address is one: it is all the form's or all the stored one.
 */
function mineOver(typed: Values, opened: Values, stored: Values): Values {
  const touched = (field: (typeof TEXTS)[number]) => typed[field].trim() !== opened[field].trim();
  const address = ADDRESS.some(touched);
  const texts = TEXTS.map((field) => {
    const mine = (ADDRESS as readonly string[]).includes(field) ? address : touched(field);
    return [field, (mine ? typed : stored)[field]];
  });
  const primary = typed.is_primary === opened.is_primary ? stored : typed;
  return { ...(Object.fromEntries(texts) as Omit<Values, "is_primary">), is_primary: primary.is_primary };
}

const SUGGESTIONS: Record<ContactPointKind, readonly MessageKey[]> = {
  email: ["contacts.point.suggest.professional", "contacts.point.suggest.personal"],
  phone: ["contacts.point.suggest.mobile", "contacts.point.suggest.office", "contacts.point.suggest.home"],
  address: ["contacts.point.suggest.home", "contacts.point.suggest.office", "contacts.point.suggest.mail"],
  other: ["contacts.point.suggest.fax", "contacts.point.suggest.messaging", "contacts.point.suggest.social"],
};

interface PointFormProps {
  recordRef: RecordRef;
  kind: ContactPointKind;
  /** The point as it is stored now; `undefined` for a new one, or once it is deleted elsewhere. */
  stored: ContactPoint | undefined;
  /** The « Siège social » block: no label and no « principale ». */
  headOffice?: boolean;
  /** A new point is primary from the start (the first of its kind). */
  firstOfKind?: boolean;
  /** The form has closed; `label` is that of the point saved, `undefined` when it was cancelled. */
  onClosed: (saved?: { label: string | null; added: boolean }) => void;
}

export function PointForm({
  recordRef,
  kind,
  stored,
  headOffice = false,
  firstOfKind = false,
  onClosed,
}: PointFormProps) {
  const client = useQueryClient();
  const announce = useAnnounce();
  const { close, setChanged, onFormFocus } = usePointForms();
  const noticeId = useId();
  /** The point as the form opened it: a save must not overwrite what changed since. */
  const [base, setBase] = useState<ContactPoint | null>(stored ?? null);
  const form = useForm<Values>({ defaultValues: valuesOf(base, firstOfKind) });
  const { isDirty } = form.formState;
  const values = useWatch({ control: form.control }) as Values;
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(false);
  const [banner, setBanner] = useState<string | null>(null);

  useEffect(() => {
    setChanged(isDirty);
    // The form may go without being closed: the record was deleted elsewhere.
    return () => setChanged(false);
  }, [isDirty, setChanged]);

  // An unchanged form follows what is stored.
  useEffect(() => {
    if (isDirty || saving || !stored || stored === base) return;
    setBase(stored);
    form.reset(valuesOf(stored, false));
  }, [isDirty, saving, stored, base, form]);

  const point = pointOf(kind, headOffice ? { ...values, label: HEAD_OFFICE } : values);
  const deleted = base !== null && !stored;
  const conflict =
    !saving &&
    isDirty &&
    stored !== undefined &&
    // Another point took its place (the head office): a write over `base` is refused, even with the same values.
    (base === null || stored.id !== base.id || compareOpened(stored, base, point).moved.length > 0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Saves over `from`; `null` adds the point. */
  const save = async (from: ContactPoint | null) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setBanner(null);
    const sent = pointOf(kind, form.getValues());
    try {
      if (headOffice) await saveHeadOffice(client, recordRef.id, from, sent);
      else if (from) await editContactPoint(client, recordRef, from, sent);
      else await addContactPoint(client, recordRef, sent);
      announce(t("contacts.point.saved"));
      // Another form took its place meanwhile: that one stays open.
      if (!mounted.current) return;
      close();
      onClosed({ label: sent.label ?? null, added: from === null });
    } catch (error) {
      setSaving(false);
      // The notice says it: the stored point is read again before a write is refused.
      if (error instanceof ChangedElsewhere) return;
      if (!mapAppErrorToForm(error, form)) setBanner(formatAppError(error));
    } finally {
      busy.current = false;
    }
  };

  const cancel = () => {
    if (busy.current) return;
    close();
    onClosed();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  };

  const text = { readOnly: saving, marker: false } as const;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: `Échap` in any field of the form cancels it.
    <div
      className="@container rounded-(--rayon-moyen) border border-border bg-background p-4"
      onKeyDown={onKeyDown}
      onFocus={(event) => onFormFocus(event.target)}
    >
      <Form form={form} onSubmit={() => save(base)} className="flex flex-col gap-4">
        {banner !== null && <FormBanner message={banner} />}
        {kind === "address" ? (
          <>
            <TextField {...text} name="address_line1" label={t("firm.field.address_line1")} autoFocus />
            <TextField name="address_line2" label={t("firm.field.address_line2")} readOnly={saving} />
            <div className="flex flex-col gap-4 @sm:flex-row @sm:gap-3">
              <div className="w-[8.75rem] shrink-0">
                <TextField {...text} name="postal_code" label={t("firm.field.postal_code")} />
              </div>
              <div className="min-w-0 flex-1">
                <TextField {...text} name="city" label={t("firm.field.city")} />
              </div>
            </div>
            <Field name="country" label={t("firm.field.country")} readOnly={saving} required>
              <CountryControl />
            </Field>
          </>
        ) : (
          <TextField
            {...text}
            name="value"
            label={t(kind === "other" ? "contacts.point.value" : KIND[kind].one)}
            {...(kind === "email" && { type: "email" })}
            {...(kind === "phone" && { type: "tel" })}
            required
            autoFocus
          />
        )}
        {!headOffice && (
          <>
            <Field name="label" label={t("contacts.point.label")} readOnly={saving}>
              <LabelControl
                suggestions={[
                  ...SUGGESTIONS[kind].map((key) => t(key)),
                  ...(kind === "address" && recordRef.entity === "company" ? [t("contacts.head_office")] : []),
                ]}
              />
            </Field>
            <Field
              name="is_primary"
              label={t(kind === "address" ? "contacts.point.is_primary.address" : "contacts.point.is_primary")}
              layout="inline"
              marker={false}
              disabled={saving}
            >
              <PrimaryControl />
            </Field>
          </>
        )}
        {deleted && !saving && (
          <ConflictNotice
            id={noticeId}
            message={t("contacts.point.deleted_elsewhere")}
            retryLabel={t("contacts.point.add_again")}
            onRetry={() => void save(null)}
          />
        )}
        {conflict &&
          fieldNotes("conflict", noticeId, {
            disabled: false,
            onRetry: () => {
              const mine = mineOver(form.getValues(), valuesOf(base, firstOfKind), valuesOf(stored, false));
              form.reset(mine, { keepDefaultValues: true });
              // What is stored now is what the form is saved over.
              setBase(stored);
              void save(stored);
            },
          }).content}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            className={SECONDARY_BUTTON}
            aria-disabled={saving || undefined}
            onClick={cancel}
          >
            {t("confirm.cancel")}
          </Button>
          <Button type="submit" className={PRIMARY_BUTTON} aria-busy={saving || undefined}>
            {saving && <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />}
            {t(saving ? "firm.saving" : "contacts.point.save")}
          </Button>
        </div>
      </Form>
    </div>
  );
}

/** Free text, with a few usual labels. */
function LabelControl({ suggestions }: { suggestions: readonly string[] }) {
  const { control } = useFormContext<Values>();
  const { field } = useController({ control, name: "label" });
  return (
    <Combobox
      {...useFieldControl()}
      mode="free"
      ref={field.ref}
      name={field.name}
      value={field.value}
      onValueChange={field.onChange}
      onBlur={field.onBlur}
      suggestions={suggestions}
      wrapperClassName="max-w-72"
    />
  );
}

function CountryControl() {
  const { control } = useFormContext<Values>();
  const { field } = useController({ control, name: "country" });
  return (
    <Combobox
      {...useFieldControl()}
      mode="choice"
      ref={field.ref}
      name={field.name}
      value={countryOption(field.value)}
      onChange={(option) => field.onChange(option.value)}
      onBlur={field.onBlur}
      options={countryOptions()}
      wrapperClassName="max-w-72"
    />
  );
}

function PrimaryControl() {
  const { control } = useFormContext<Values>();
  const { field } = useController({ control, name: "is_primary" });
  const { id, disabled } = useFieldControl();
  return (
    <Checkbox
      id={id}
      ref={field.ref}
      name={field.name}
      checked={field.value}
      onCheckedChange={(checked) => field.onChange(checked === true)}
      onBlur={field.onBlur}
      disabled={disabled}
    />
  );
}
