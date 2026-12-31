/** The fields of the record itself in the two creation modals (clients-ux.md §11.2). */
import { useFormContext, useWatch } from "react-hook-form";
import type { RefValue_Serialize } from "@/bindings";
import { DateField, RadioGroupField, SelectField, TextField } from "@/components/ui-kit";
import { t } from "@/i18n";
import { formatIdentifier } from "@/lib/identifiers";
import { type ClientValues, type ContactBilling, defaultType, isProfessional, NONE } from "./clientForm";

type RefValues = readonly RefValue_Serialize[] | undefined;

const optionsOf = (values: RefValues) => [
  // Takes a choice back.
  { value: NONE, label: t("contacts.empty_value") },
  ...(values ?? [])
    .filter((value) => value.active)
    .sort((a, b) => a.position - b.position)
    .map(({ id, label }) => ({ value: id, label })),
];

function AreaField({ areas }: { areas: RefValues }) {
  return <SelectField name="expected_area_id" label={t("clients.field.area")} options={optionsOf(areas)} />;
}

export function ProspectFields({ sources, areas }: { sources: RefValues; areas: RefValues }) {
  return (
    <>
      <SelectField name="source_id" label={t("clients.field.source")} options={optionsOf(sources)} />
      <DateField name="first_contact_date" label={t("clients.field.first_contact")} />
      <AreaField areas={areas} />
    </>
  );
}

const fallbackHelp = (value: string) => t("clients.billing.fallback", { value });

export function ClientFields({ areas, billing }: { areas: RefValues; billing: ContactBilling | undefined }) {
  const { control } = useFormContext<ClientValues>();
  const [mode, person_id, is_professional] = useWatch({ control, name: ["mode", "person_id", "is_professional"] });
  const { siren = null, vatNumber = null, foreign = false } = (mode === "chosen" && billing) || {};
  const vatHelp = vatNumber
    ? fallbackHelp(formatIdentifier("vat_number", vatNumber))
    : foreign
      ? undefined
      : t("clients.create.foreign_help");
  return (
    <>
      <AreaField areas={areas} />
      <RadioGroupField
        name="is_professional"
        label={t("clients.billing.type")}
        required
        orientation="horizontal"
        fallback={defaultType({ mode, person_id })}
        options={[
          { value: "professional", label: t("clients.billing.professional") },
          { value: "consumer", label: t("clients.billing.consumer") },
        ]}
      />
      {isProfessional({ mode, person_id, is_professional }) && (
        <>
          {/* A new company has its own SIREN field. */}
          {mode !== "new_company" && (
            <TextField
              name="billing_siren"
              label={t("firm.field.siren")}
              required={!foreign}
              {...(siren && { help: fallbackHelp(formatIdentifier("siren", siren)) })}
            />
          )}
          <TextField
            name="billing_vat_number"
            label={t("contacts.field.vat_number")}
            required={!foreign}
            {...(vatHelp && { help: vatHelp })}
          />
        </>
      )}
    </>
  );
}
