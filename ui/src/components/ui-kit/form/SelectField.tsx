import { type FieldValues, useController, useFormContext } from "react-hook-form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n";
import { Field, type FieldBase, useFieldControl } from "./Field";

export interface SelectOption {
  value: string;
  label: string;
}

function SelectControl({ name, options }: { name: string; options: readonly SelectOption[] }) {
  const { control } = useFormContext<FieldValues>();
  const { field } = useController({ control, name });
  const { id, disabled, readOnly, ...attrs } = useFieldControl();
  const empty = options.length === 0;
  const value = typeof field.value === "string" ? field.value : "";
  return (
    <Select
      value={value}
      onValueChange={(next) => field.onChange(next)}
      disabled={disabled || empty || readOnly}
      name={field.name}
    >
      <SelectTrigger
        id={id}
        ref={field.ref}
        onBlur={field.onBlur}
        aria-invalid={attrs["aria-invalid"]}
        aria-required={attrs["aria-required"]}
        aria-describedby={attrs["aria-describedby"]}
        className={readOnly ? "[&>svg]:hidden" : undefined}
      >
        <SelectValue placeholder={empty ? t("form.select.empty") : t("form.select.placeholder")} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A choice among `options` (Radix select); the form holds the option's `value`. */
export function SelectField({ options, ...base }: FieldBase & { options: readonly SelectOption[] }) {
  return (
    <Field {...base}>
      <SelectControl name={base.name} options={options} />
    </Field>
  );
}
