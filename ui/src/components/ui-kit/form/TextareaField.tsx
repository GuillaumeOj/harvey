import { type FieldValues, useController, useFormContext, useWatch } from "react-hook-form";
import { Textarea } from "@/components/ui/input";
import { t } from "@/i18n";
import { Field, type FieldBase, useFieldControl } from "./Field";

function TextareaControl({ name, maxLength, rows }: { name: string; maxLength: number; rows: number }) {
  const { control } = useFormContext<FieldValues>();
  const { field } = useController({ control, name });
  return (
    <Textarea
      {...useFieldControl()}
      ref={field.ref}
      name={field.name}
      value={typeof field.value === "string" ? field.value : ""}
      rows={rows}
      maxLength={maxLength}
      className="min-h-0 resize-none"
      onChange={field.onChange}
      onBlur={field.onBlur}
    />
  );
}

/**
 * A text of a few lines. The count is there from `countFrom` characters, always by default; the error takes the start
 * of its line. `↩` is a new line.
 */
export function TextareaField({
  maxLength,
  rows = 4,
  countFrom = 0,
  ...base
}: Omit<FieldBase, "help"> & { maxLength: number; rows?: number; countFrom?: number }) {
  const { control } = useFormContext<FieldValues>();
  const value: unknown = useWatch({ control, name: base.name });
  const count = typeof value === "string" ? value.length : 0;
  return (
    <Field
      {...base}
      counter={count >= countFrom ? t("form.counter", { count, max: maxLength }) : ""}
      errorBesideCounter
    >
      <TextareaControl name={base.name} maxLength={maxLength} rows={rows} />
    </Field>
  );
}
