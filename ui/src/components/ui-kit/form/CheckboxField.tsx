import { useId } from "react";
import { type FieldValues, useController, useFormContext, useFormState } from "react-hook-form";
import { Checkbox } from "@/components/ui/checkbox";
import { ICON_SLOT } from "@/lib/controlClasses";
import { ErrorLine, type FieldBase, useFieldError } from "./Field";

/**
 * A checkbox with its label on its right, and under the label a detail, notes and its error. While the form is
 * submitted it is `aria-disabled` and keeps the focus (`QuickCreateModal` locks only inputs and textareas).
 */
export function CheckboxField({
  name,
  label,
  detail,
  notes,
}: Pick<FieldBase, "name" | "label" | "notes"> & { detail?: string }) {
  const id = useId();
  const detailId = `${id}-detail`;
  const errorId = `${id}-error`;
  const error = useFieldError(name);
  const { control } = useFormContext<FieldValues>();
  const { field } = useController({ control, name });
  const { isSubmitting } = useFormState({ control });
  const describedBy = [detail === undefined ? null : detailId, ...(notes?.ids ?? []), error ? errorId : null]
    .filter(Boolean)
    .join(" ");
  return (
    <div data-slot="field" className="flex items-start gap-2">
      <span className={ICON_SLOT}>
        <Checkbox
          id={id}
          ref={field.ref}
          name={field.name}
          checked={field.value === true}
          onCheckedChange={(checked) => {
            if (!isSubmitting) field.onChange(checked === true);
          }}
          onBlur={field.onBlur}
          aria-disabled={isSubmitting || undefined}
          aria-invalid={error !== undefined || undefined}
          aria-describedby={describedBy || undefined}
        />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <label htmlFor={id} className="corps text-foreground">
          {label}
        </label>
        {detail !== undefined && (
          <span id={detailId} className="mt-0.5 text-[0.75rem]/[1rem] text-muted-foreground">
            {detail}
          </span>
        )}
        {/* Always there, so that a note is announced when it appears. */}
        <div role="status" className="mt-1 empty:sr-only">
          {notes?.content}
        </div>
        {error !== undefined && <ErrorLine id={errorId} error={error} />}
      </div>
    </div>
  );
}
