import { type FieldValues, useController, useFormContext, useWatch } from "react-hook-form";
import { Input } from "@/components/ui/input";
import { t } from "@/i18n";
import { Field, type FieldBase, useFieldControl } from "./Field";

/** The counter shows from 80 % of the limit (kit-ux.md §6.2). */
const COUNTER_FROM = 0.8;

/** « 168 / 200 » from 80 % of `max`, else `undefined` (kit-ux.md §6.2). */
export function counterText(length: number, max: number | undefined): string | undefined {
  return max !== undefined && length >= max * COUNTER_FROM ? t("form.counter", { count: length, max }) : undefined;
}

/** Typing past the limit is blocked; a paste goes through and is flagged on blur (kit-ux.md §6.2). */
export function blocksTyping(next: string, previous: string, max: number | undefined, pasted: boolean): boolean {
  return max !== undefined && next.length > max && next.length > previous.length && !pasted;
}

export interface TextFieldProps extends FieldBase {
  maxLength?: number;
  autoFocus?: boolean;
  type?: "text" | "email" | "tel" | "url";
  placeholder?: string;
  /** For a number read digit by digit (a docket number). */
  mono?: boolean;
}

interface ControlProps {
  mono: boolean;
  name: string;
  maxLength: number | undefined;
  autoFocus: boolean | undefined;
  type: TextFieldProps["type"] | undefined;
  placeholder: string | undefined;
}

function TextControl({ name, maxLength, autoFocus, type, placeholder, mono }: ControlProps) {
  const { control, setError, getValues, getFieldState } = useFormContext<FieldValues>();
  const { field } = useController({ control, name });
  const attrs = useFieldControl();
  const value = typeof field.value === "string" ? field.value : "";
  return (
    <Input
      {...attrs}
      ref={field.ref}
      name={field.name}
      value={value}
      type={type}
      placeholder={placeholder}
      autoFocus={autoFocus}
      autoComplete="off"
      {...(mono && { className: "font-mono" })}
      onChange={(event) => {
        const next = event.target.value;
        const pasted = (event.nativeEvent as InputEvent).inputType === "insertFromPaste";
        if (blocksTyping(next, value, maxLength, pasted)) return;
        field.onChange(next);
      }}
      onBlur={() => {
        const trimmed = value.trim();
        if (trimmed !== value) field.onChange(trimmed);
        if (maxLength !== undefined && trimmed.length > maxLength) {
          const message = t("form.too_long", { max: maxLength });
          setError(name, { type: "maxLength", message });
          // `field.onChange` / `field.onBlur` may validate (modes `onChange`, `onBlur`, `onTouched`) and clear the error
          // just set: put it back once that has settled, if the text is still too long.
          setTimeout(() => {
            const current = getValues(name);
            if (typeof current === "string" && current.length > maxLength && !getFieldState(name).error)
              setError(name, { type: "maxLength", message });
          }, 0);
        }
        field.onBlur();
      }}
    />
  );
}

/** Single-line text. */
export function TextField({ maxLength, autoFocus, type, placeholder, mono = false, ...base }: TextFieldProps) {
  const { control } = useFormContext<FieldValues>();
  const value: unknown = useWatch({ control, name: base.name });
  const counter = counterText(typeof value === "string" ? value.length : 0, maxLength);
  return (
    <Field {...base} counter={counter}>
      <TextControl
        name={base.name}
        maxLength={maxLength}
        autoFocus={autoFocus}
        type={type}
        placeholder={placeholder}
        mono={mono}
      />
    </Field>
  );
}
