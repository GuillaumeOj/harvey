/** « Identité » of a company (contacts-ux.md §4): SIREN, SIRET and VAT number are saved together. */
import { Combobox, ExternalLink, SettingGroup } from "@/components/ui-kit";
import { type MessageKey, t } from "@/i18n";
import type { FieldBinding } from "../autosave/useFieldAutosave";
import { type CompanyField, companyFields, LEGAL_FORMS, saveCompanyFields } from "../companyFields";
import type { Company } from "../keys";
import { RecordField, RecordFields, RecordText, useEmptyText, useRecordFields } from "./RecordField";

const LABEL = {
  name: "contacts.field.name",
  legal_form: "contacts.field.legal_form",
  siren: "firm.field.siren",
  siret: "firm.field.siret",
  vat_number: "contacts.field.vat_number",
  website: "contacts.field.website",
} as const satisfies Record<CompanyField, MessageKey>;

export function CompanyIdentity({ company }: { company: Company }) {
  const of = useRecordFields({
    entity: "company",
    record: company,
    fields: companyFields,
    save: saveCompanyFields,
    labels: LABEL,
  });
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
  const empty = useEmptyText(onBlur);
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
          {...empty}
          className={className}
          wrapperClassName="not-hover:not-focus-within:[&>button]:opacity-0"
          onKeyDown={onKeyDown}
        />
      )}
    </RecordField>
  );
}
