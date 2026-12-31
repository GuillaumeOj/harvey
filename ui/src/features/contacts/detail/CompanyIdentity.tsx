/** « Identité » of a company (contacts-ux.md §4): SIREN, SIRET and VAT number are saved together. */
import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { Combobox, ExternalLink, SettingGroup, useAnnounce } from "@/components/ui-kit";
import { type MessageKey, t } from "@/i18n";
import { type FieldBinding, useFieldAutosave } from "../autosave/useFieldAutosave";
import { type CompanyField, companyFields, LEGAL_FORMS, saveCompanyFields } from "../companyFields";
import { type Company, scopeId } from "../keys";
import { RecordField, RecordFields, RecordText, savedAnnouncement, useEmptyText } from "./RecordField";

const LABEL = {
  name: "contacts.field.name",
  legal_form: "contacts.field.legal_form",
  siren: "firm.field.siren",
  siret: "firm.field.siret",
  vat_number: "contacts.field.vat_number",
  website: "contacts.field.website",
} as const satisfies Record<CompanyField, MessageKey>;

export function CompanyIdentity({ company }: { company: Company }) {
  const client = useQueryClient();
  const announce = useAnnounce();
  const save = useMemo(() => saveCompanyFields(client, company.id), [client, company.id]);
  const { field } = useFieldAutosave<Company, CompanyField>({
    key: scopeId({ entity: "company", id: company.id }),
    record: company,
    fields: companyFields,
    save,
    onSaved: (saved) => announce(savedAnnouncement(saved.map((f) => t(LABEL[f])))),
  });
  const of = (name: CompanyField) => ({ label: t(LABEL[name]), binding: field(name) });
  return (
    <SettingGroup title={t("contacts.group.identity")} divided={false} spaced={false}>
      <RecordFields>
        <RecordText {...of("name")} required />
        <LegalForm {...of("legal_form")} />
        <RecordText
          {...of("siren")}
          width="max-w-40"
          example={t("firm.placeholder.siren")}
          inputMode="numeric"
          spellCheck={false}
        />
        <RecordText
          {...of("siret")}
          width="max-w-56"
          example={t("firm.placeholder.siret")}
          inputMode="numeric"
          spellCheck={false}
        />
        <RecordText
          {...of("vat_number")}
          width="max-w-56"
          example={t("firm.placeholder.vat_number")}
          spellCheck={false}
        />
        <RecordText
          {...of("website")}
          width="max-w-64"
          inputMode="url"
          spellCheck={false}
          aside={
            company.website && (
              <ExternalLink href={company.website} className="corps">
                {t("contacts.field.website.open")}
              </ExternalLink>
            )
          }
        />
      </RecordFields>
    </SettingGroup>
  );
}

/** Free text, with the usual legal forms as propositions (decision 14). */
function LegalForm({ label, binding }: { label: string; binding: FieldBinding }) {
  const { value, onChange, onBlur, onKeyDown, commit } = binding;
  const { placeholder, setFocused } = useEmptyText();
  return (
    <RecordField label={label} binding={binding} width="max-w-64">
      {({ className, ...control }) => (
        <Combobox
          {...control}
          mode="free"
          value={value}
          onValueChange={onChange}
          onChoose={commit}
          suggestions={LEGAL_FORMS}
          placeholder={placeholder}
          className={className}
          wrapperClassName="not-hover:not-focus-within:[&>button]:opacity-0"
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            onBlur();
          }}
        />
      )}
    </RecordField>
  );
}
