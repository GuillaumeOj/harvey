import type { ReactNode } from "react";
import { type FieldValues, useController, useFormContext } from "react-hook-form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n";
import { Field, type FieldBase, useFieldControl } from "./Field";

export interface SelectOption {
  value: string;
  label: string;
}

/** « Non renseigné »: Radix has no empty value, the form holds `""`. */
export const NO_VALUE = "none";

interface ListSelectProps {
  name: string;
  /** « Non renseigné » comes first, to take a choice back. */
  clearable?: boolean;
  options: readonly { value: string; content: ReactNode }[];
}

/** The select both `SelectField` and `RefValuePicker` draw: a form-kit trigger wired to the enclosing `Field`. */
export function ListSelect({ name, options, clearable = false }: ListSelectProps) {
  const { control } = useFormContext<FieldValues>();
  const { field } = useController({ control, name });
  const { id, disabled, readOnly, ...attrs } = useFieldControl();
  const empty = !clearable && options.length === 0;
  const value = typeof field.value === "string" ? field.value : "";
  return (
    <Select
      value={clearable ? value || NO_VALUE : value}
      onValueChange={(next) => field.onChange(clearable && next === NO_VALUE ? "" : next)}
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
        className={readOnly ? "border-transparent bg-muted [&>svg]:hidden" : undefined}
      >
        <SelectValue placeholder={empty ? t("form.select.empty") : t("form.select.placeholder")} />
      </SelectTrigger>
      <SelectContent>
        {clearable && <SelectItem value={NO_VALUE}>{t("contacts.empty_value")}</SelectItem>}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.content}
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
      <ListSelect name={base.name} options={options.map((o) => ({ value: o.value, content: o.label }))} />
    </Field>
  );
}
