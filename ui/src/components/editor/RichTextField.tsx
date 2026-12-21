/**
 * `RichTextEditor` as a react-hook-form field (api-contract §2): built on `useController`, the field value is
 * `EditorDocument | null`. A contenteditable is not labelable, so the label is wired with `aria-labelledby`; help and
 * error text through `aria-describedby`; `onBlur` marks the field touched. #41's `Field` can wrap it later.
 *
 * TODO(#52): when an autosaved field is a form field, its error takes the left slot of `.harvey-editor-footer` (in place
 * of the paste notice), the `SaveStatus` the right one (ux-notes #52 §2): pass it through `RichTextEditor`'s row.
 */
import { AlertCircle } from "lucide-react";
import { useId } from "react";
import {
  type Control,
  type FieldPath,
  type FieldValues,
  type UseControllerProps,
  useController,
} from "react-hook-form";
import { RichTextEditor } from "./RichTextEditor";
import type { EditorDocument } from "./schema";

export type RichTextFieldProps<T extends FieldValues> = {
  name: FieldPath<T>;
  control: Control<T>;
  label: string;
  help?: string;
  variant?: "compact" | "document";
  placeholder?: string;
  disabled?: boolean;
  rules?: UseControllerProps<T>["rules"];
};

export function RichTextField<T extends FieldValues>({
  name,
  control,
  label,
  help,
  variant = "compact",
  placeholder,
  disabled,
  rules,
}: RichTextFieldProps<T>) {
  const base = useId();
  const labelId = `${base}-label`;
  const helpId = `${base}-help`;
  const errorId = `${base}-error`;
  const { field, fieldState } = useController({
    name,
    control,
    ...(rules ? { rules } : {}),
    ...(disabled === undefined ? {} : { disabled }),
  });
  const error = fieldState.error?.message;
  const describedBy = [help ? helpId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;

  return (
    <div className="harvey-field" data-variant={variant} data-invalid={error ? "" : undefined}>
      <span id={labelId} className="harvey-field-label">
        {label}
      </span>
      <RichTextEditor
        value={(field.value as EditorDocument | null | undefined) ?? null}
        onChange={field.onChange}
        onBlur={field.onBlur}
        ref={field.ref}
        variant={variant}
        ariaLabel={label}
        ariaLabelledBy={labelId}
        {...(describedBy ? { ariaDescribedBy: describedBy } : {})}
        ariaInvalid={Boolean(error)}
        {...(placeholder ? { placeholder } : {})}
        disabled={field.disabled === true || disabled === true}
        id={`${base}-editor`}
      />
      {help && (
        <p id={helpId} className="harvey-field-help">
          {help}
        </p>
      )}
      {error && (
        <p id={errorId} className="harvey-field-error" role="alert">
          <AlertCircle aria-hidden="true" size={16} />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
