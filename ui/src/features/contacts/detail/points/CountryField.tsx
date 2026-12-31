/** « Pays » of an address: a choice among every country, France first. The form holds its code. */
import { useController, useFormContext } from "react-hook-form";
import { Combobox, Field } from "@/components/ui-kit";
import { useFieldControl } from "@/components/ui-kit/form/Field";
import { t } from "@/i18n";
import { countryOption, countryOptions } from "./countries";

function CountryControl({ name }: { name: string }) {
  const { control } = useFormContext();
  const { field } = useController({ control, name });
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

export function CountryField({ name, readOnly = false }: { name: string; readOnly?: boolean }) {
  return (
    <Field name={name} label={t("firm.field.country")} readOnly={readOnly} required>
      <CountryControl name={name} />
    </Field>
  );
}
