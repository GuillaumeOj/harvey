import type { ReactNode } from "react";
import { type FieldValues, useController, useFormContext } from "react-hook-form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n";
import { Field, type FieldBase, useFieldControl } from "./Field";

export interface SelectOption {
  value: string;
  label: string;
}

interface ListSelectProps {
  name: string;
  options: readonly { value: string; content: ReactNode }[];
}

/** The select both `SelectField` and `RefValuePicker` draw: a form-kit trigger wired to the enclosing `Field`. */
export function ListSelect({ name, options }: ListSelectProps) {
  const { control } = useFormContext<FieldValues>();
  const { field } = useController({ control, name });
  const { id, disabled, readOnly, ...attrs } = useFieldControl();
  const empty = options.length === 0;
  return (
    <Select
      value={typeof field.value === "string" ? field.value : ""}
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
        className={readOnly ? "border-transparent bg-muted [&>svg]:hidden" : undefined}
      >
        <SelectValue placeholder={empty ? t("form.select.empty") : t("form.select.placeholder")} />
      </SelectTrigger>
      <SelectContent>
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
