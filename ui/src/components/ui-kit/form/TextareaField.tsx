import { type FieldValues, useController, useFormContext, useWatch } from "react-hook-form";
import { Textarea } from "@/components/ui/input";
import { t } from "@/i18n";
import { Field, type FieldBase, useFieldControl } from "./Field";
import { counterText } from "./TextField";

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
 * A text of a few lines. The count is always there, or only near the limit (`nearLimit`, as a `TextField`); the error
 * takes the start of its line. `↩` is a new line.
 */
export function TextareaField({
  maxLength,
  rows = 4,
  nearLimit = false,
  ...base
}: Omit<FieldBase, "help"> & { maxLength: number; rows?: number; nearLimit?: boolean }) {
  const { control } = useFormContext<FieldValues>();
  const value: unknown = useWatch({ control, name: base.name });
  const count = typeof value === "string" ? value.length : 0;
  return (
    <Field
      {...base}
      counter={nearLimit ? (counterText(count, maxLength) ?? "") : t("form.counter", { count, max: maxLength })}
      errorBesideCounter
    >
      <TextareaControl name={base.name} maxLength={maxLength} rows={rows} />
    </Field>
  );
}
