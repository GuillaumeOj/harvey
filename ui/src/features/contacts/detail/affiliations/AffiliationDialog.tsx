/** The one dialog of an affiliation, for both sides, to add and to edit (contacts-ux.md §7.2). */
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useController, useForm, useFormContext, useWatch } from "react-hook-form";
import { z } from "zod";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Combobox,
  type ComboboxOption,
  type ComboboxSearchResult,
  DateField,
  Field,
  QuickCreateModal,
  RefValuePicker,
  useAnnounce,
} from "@/components/ui-kit";
import { useFieldControl } from "@/components/ui-kit/form/Field";
import { t } from "@/i18n";
import { appErrorOf } from "@/lib/errors";
import { commands, IpcError, unwrap } from "@/lib/ipc";
import { refValueKeys, useRefList } from "@/lib/reference/useRefList";
import { type Affiliation, useAffiliationWrites } from "../../affiliations";
import { API } from "../../api";
import { isNotFound } from "../../errors";
import { type ContactEntity, detailKey, type Records } from "../../keys";

/** The most propositions of the other side; a last line then asks to refine the text. */
const SEARCH_LIMIT = 20;
/** The longest search the server accepts. */
const SEARCH_MAX_LENGTH = 200;

const schema = z.object({
  party: z.custom<ComboboxOption | null>().refine((party): boolean => party !== null, "form.required"),
  role_id: z.string().min(1, "form.required"),
  start_date: z.string().nullable(),
  end_date: z.string().nullable(),
  is_primary_contact: z.boolean(),
});
type Values = z.infer<typeof schema>;

const OTHER = { person: "company", company: "person" } as const;

function valuesOf(entity: ContactEntity, affiliation: Affiliation | null): Values {
  const party = affiliation?.[OTHER[entity]];
  return {
    party: party ? { value: party.id, label: party.display_name } : null,
    role_id: affiliation?.role.id ?? "",
    start_date: affiliation?.start_date ?? null,
    end_date: affiliation?.end_date ?? null,
    is_primary_contact: affiliation?.is_primary_contact ?? false,
  };
}

/** Live records only (spec #58 decision 23). */
async function searchPersons(query: string): Promise<ComboboxSearchResult> {
  const { rows, total } = await unwrap(commands.personList({ query, archived: "exclude", limit: SEARCH_LIMIT }));
  const options = rows.map((row) => ({
    value: row.id,
    label: [row.first_name, row.last_name].filter(Boolean).join(" "),
    ...(row.profession && { detail: row.profession }),
  }));
  return { options, more: total > rows.length };
}

async function searchCompanies(query: string): Promise<ComboboxSearchResult> {
  const { rows, total } = await unwrap(commands.companyList({ query, archived: "exclude", limit: SEARCH_LIMIT }));
  const options = rows.map((row) => ({
    value: row.id,
    label: row.name,
    ...(row.legal_form && { detail: row.legal_form }),
  }));
  return { options, more: total > rows.length };
}

function PartyControl({ other }: { other: ContactEntity }) {
  const { control } = useFormContext<Values>();
  const { field } = useController({ control, name: "party" });
  return (
    <Combobox
      {...useFieldControl()}
      ref={field.ref}
      mode="choice"
      maxLength={SEARCH_MAX_LENGTH}
      value={field.value}
      onChange={field.onChange}
      onBlur={field.onBlur}
      search={other === "person" ? searchPersons : searchCompanies}
      emptyText={t(`contacts.affiliation.no_${other}`)}
      emptyHint={t("contacts.affiliation.create_first")}
    />
  );
}

/** « Contact principal » and what checking it does. `replaces`: the company may have one already. */
function PrimaryField({ replaces }: { replaces: boolean }) {
  const { control } = useFormContext<Values>();
  const { field } = useController({ control, name: "is_primary_contact" });
  const id = useId();
  const noteId = `${id}-note`;
  const noted = replaces && field.value;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <Checkbox
          id={id}
          ref={field.ref}
          checked={field.value}
          onCheckedChange={(checked) => field.onChange(checked === true)}
          onBlur={field.onBlur}
          aria-describedby={noted ? noteId : undefined}
        />
        <Label htmlFor={id}>{t("contacts.affiliation.primary")}</Label>
      </div>
      {/* Always there, so that the note is announced when it appears. */}
      <p id={noteId} role="status" className="corps text-muted-foreground empty:sr-only">
        {noted ? t("contacts.affiliation.replaces") : null}
      </p>
    </div>
  );
}

interface AffiliationDialogProps<E extends ContactEntity> {
  open: boolean;
  /** The side of the page. */
  entity: E;
  record: Records[E];
  /** The affiliation as the dialog opened it; `null` to add one. */
  affiliation: Affiliation | null;
  onClose: () => void;
  /** Once added or saved, and the dialog closed. */
  onDone: (id: string) => void;
}

export function AffiliationDialog<E extends ContactEntity>({
  open,
  entity,
  record,
  affiliation,
  onClose,
  onDone,
}: AffiliationDialogProps<E>) {
  const client = useQueryClient();
  const writes = useAffiliationWrites();
  const announce = useAnnounce();
  const roles = useRefList("affiliation_role").data ?? [];
  const other = OTHER[entity];
  const pageKey = detailKey({ entity, id: record.id });
  /** The version edited; it follows the stored one once a write has been refused. */
  const [base, setBase] = useState(affiliation);
  const [deleted, setDeleted] = useState(false);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: valuesOf(entity, affiliation) });
  const primary = useWatch({ control: form.control, name: "is_primary_contact" });

  /** The affiliation as the page holds it now. */
  const stored = (id: string) =>
    client.getQueryData<Records[E]>(pageKey)?.affiliations.find((entry) => entry.id === id);

  /** What a `not_found` of a new affiliation means: the other side has gone, else the role has. */
  const missingOnAdd = async (partyId: string) => {
    try {
      await API[other].get(partyId);
    } catch (error) {
      if (!isNotFound(error)) return error;
      return new IpcError({ kind: "validation", field: "party", key: "affiliation.party_gone" });
    }
    void client.invalidateQueries({ queryKey: refValueKeys.all });
    return new IpcError({ kind: "validation", field: "role_id", key: "reference_missing" });
  };

  const add = async ({ party, role_id, start_date, end_date, is_primary_contact }: Values) => {
    const partyId = (party as ComboboxOption).value;
    const created = await writes
      .create({
        person_id: entity === "person" ? record.id : partyId,
        company_id: entity === "company" ? record.id : partyId,
        role_id,
        ...(start_date && { start_date }),
        ...(end_date && { end_date }),
        is_primary_contact,
      })
      .catch(async (error) => {
        throw isNotFound(error) ? await missingOnAdd(partyId) : error;
      });
    return created.id;
  };

  const save = async (current: Affiliation, values: Values) => {
    const opened = valuesOf(entity, current);
    try {
      await writes.update(current, {
        ...(values.role_id !== opened.role_id && { role_id: values.role_id }),
        // `""` clears a date.
        ...(values.start_date !== opened.start_date && { start_date: values.start_date ?? "" }),
        ...(values.end_date !== opened.end_date && { end_date: values.end_date ?? "" }),
        ...(values.is_primary_contact !== opened.is_primary_contact && {
          is_primary_contact: values.is_primary_contact,
        }),
      });
    } catch (error) {
      if (isNotFound(error)) {
        await client.refetchQueries({ queryKey: pageKey, exact: true });
        if (stored(current.id)) {
          void client.invalidateQueries({ queryKey: refValueKeys.all });
          throw new IpcError({ kind: "validation", field: "role_id", key: "reference_missing" });
        }
        setDeleted(true);
        throw new IpcError({ kind: "conflict", key: "affiliation.deleted_elsewhere" });
      }
      if (appErrorOf(error)?.kind === "conflict") {
        const fresh = stored(current.id);
        if (fresh && fresh.updated_at !== current.updated_at) {
          // The untouched fields take the stored values; what was typed stays, and closing still asks about it.
          setBase(fresh);
          form.reset(valuesOf(entity, fresh), { keepDirtyValues: true, keepDirty: true });
        }
      }
      throw error;
    }
    return current.id;
  };

  const submit = async (values: Values) => {
    const id = base ? await save(base, values) : await add(values);
    announce(t(base ? "contacts.affiliation.saved" : "contacts.affiliation.added"));
    return () => onDone(id);
  };

  // On the person's page the company's contacts are not known: the note shows whenever the box is checked.
  const replaces =
    entity === "person" ||
    record.affiliations.some((entry) => entry.is_primary_contact && entry.id !== affiliation?.id);

  return (
    <QuickCreateModal
      open={open}
      title={affiliation ? "contacts.affiliation.edit_title" : "contacts.affiliation.add"}
      submitVerb={
        affiliation
          ? { label: "contacts.affiliation.submit_edit", busy: "contacts.affiliation.saving" }
          : { label: "contacts.affiliation.submit_add", busy: "contacts.affiliation.adding" }
      }
      submitDisabled={deleted}
      form={form}
      onSubmit={submit}
      onOpenChange={(next) => !next && onClose()}
    >
      {affiliation ? (
        <dl className="flex flex-col gap-1">
          <dt className="libelle text-foreground">{t(`contacts.affiliation.field.${other}`)}</dt>
          <dd className="corps wrap-anywhere text-foreground">{affiliation[other].display_name}</dd>
        </dl>
      ) : (
        <Field name="party" label={t(`contacts.affiliation.field.${other}`)} required>
          <PartyControl other={other} />
        </Field>
      )}
      <RefValuePicker
        name="role_id"
        label={t("contacts.affiliation.field.role")}
        values={roles}
        preselectDefault={!affiliation}
        required
      />
      <DateField name="start_date" label={t("contacts.affiliation.field.start_date")} />
      <DateField
        name="end_date"
        label={t("contacts.affiliation.field.end_date")}
        help={t("contacts.affiliation.end_help")}
      />
      <PrimaryField replaces={replaces && primary} />
    </QuickCreateModal>
  );
}
