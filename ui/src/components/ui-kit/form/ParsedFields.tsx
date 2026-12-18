import { type ReactNode, useEffect, useRef, useState } from "react";
import { type FieldValues, useController, useFormContext } from "react-hook-form";
import { Input } from "@/components/ui/input";
import { type MessageKey, t } from "@/i18n";
import { formatDate, formatDuration, formatMoneyInput, type LocalDate } from "@/lib/format";
import { type ParseResult, parseDuration, parseLocalDate, parseMoney, parseTime } from "@/lib/parse";
import { cn } from "@/lib/utils";
import { Field, type FieldBase, useFieldControl } from "./Field";
import { useDraftRegistry } from "./Form";

interface Parsed<T> {
  parse: (text: string) => ParseResult<T>;
  /** The text of a stored value, in the editing format (re-parsable). */
  format: (value: T) => string;
}

/** What the user typed and what it meant: `value` is `undefined` while the text does not parse. */
interface Draft<T> {
  text: string;
  value: T | null | undefined;
  error?: Extract<ParseResult<T>, { ok: false }>["error"];
}

interface ControlProps<T> extends Parsed<T> {
  name: string;
  placeholder: string;
  align?: "end";
  inputMode: "numeric" | "decimal";
  suffix?: ReactNode;
}

/**
 * A text input holding a typed value (spec decisions 9, 10). While the user types, the draft is shown as typed and,
 * once it parses, the parsed value goes to the form (so an error clears as soon as the draft is valid). On blur a good
 * draft is reformatted, a bad one gets its parser error; at submit a bad draft blocks the form (`useDraftRegistry`).
 */
function ParsedControl<T extends string | number>({
  name,
  placeholder,
  align,
  inputMode,
  suffix,
  parse,
  format,
}: ControlProps<T>) {
  const { control, setError, clearErrors, getFieldState } = useFormContext<FieldValues>();
  const { field, fieldState } = useController({ control, name });
  const attrs = useFieldControl();
  const drafts = useDraftRegistry();
  const [draft, setDraft] = useState<Draft<T> | null>(null);

  // A value set from outside (`reset`, `setValue`) is not the draft's: show it formatted.
  const [focused, setFocused] = useState(false);
  // An unparsable draft left behind by `form.reset()` is gone: reset clears « touched », and a draft being typed is focused.
  const staleInvalid = draft?.value === undefined && !focused && !fieldState.isTouched;
  const stale = draft !== null && (draft.value === undefined ? staleInvalid : draft.value !== (field.value ?? null));
  const shown =
    draft !== null && !stale
      ? draft.text
      : (typeof field.value === "string" && field.value !== "") || typeof field.value === "number"
        ? format(field.value as T)
        : "";

  // A stale draft is gone for good: it must not block the submit of a field that shows a valid value.
  useEffect(() => {
    if (stale) setDraft(null);
  }, [stale]);
  const checkRef = useRef<() => { name: string; error: MessageKey } | null>(() => null);
  checkRef.current = () => (draft?.error && !stale ? { name, error: draft.error } : null);
  useEffect(() => drafts?.register(() => checkRef.current()), [drafts]);

  const read = (text: string): Draft<T> => {
    if (text.trim() === "") return { text, value: null };
    const result = parse(text);
    return result.ok ? { text, value: result.value } : { text, value: undefined, error: result.error };
  };

  return (
    <div className="relative">
      <Input
        {...attrs}
        ref={field.ref}
        name={field.name}
        value={shown}
        placeholder={placeholder}
        inputMode={inputMode}
        autoComplete="off"
        className={cn(align === "end" && "text-right tabular-nums", suffix !== undefined && "pe-8")}
        onChange={(event) => {
          const next = read(event.target.value);
          setDraft(next);
          if (next.value !== undefined) {
            field.onChange(next.value);
            clearErrors(name);
          }
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          if (draft?.error) {
            setError(name, { type: "parse", message: draft.error });
            // A form in `onBlur` / `onTouched` mode validates in `field.onBlur()` and, finding the (old) value fine, clears
            // the error just set: put it back once that validation has settled, if the draft is still unparsable.
            setTimeout(() => {
              const bad = checkRef.current();
              if (bad && !getFieldState(name).error) setError(name, { type: "parse", message: bad.error });
            }, 0);
          } else setDraft(null); // What parsed is reformatted (the draft gives way to the formatted value).
          field.onBlur();
        }}
      />
      {suffix !== undefined && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 end-3 flex items-center corps text-muted-foreground"
        >
          {suffix}
        </span>
      )}
    </div>
  );
}

/** `jj/mm/aaaa`; the form holds a `LocalDate` (`YYYY-MM-DD`) or `null`. No calendar popover (spec 15). */
export function DateField({ help, ...base }: FieldBase) {
  return (
    <Field {...base} help={help ?? t("form.date.hint")}>
      <ParsedControl<string>
        name={base.name}
        placeholder={t("form.date.placeholder")}
        inputMode="numeric"
        parse={parseLocalDate}
        format={(value) => formatDate(value as LocalDate)}
      />
    </Field>
  );
}

/** `hh:mm` (24 h; `14h05` and `14h` accepted); the form holds `"HH:MM"` or `null`. */
export function TimeField(base: FieldBase) {
  return (
    <Field {...base}>
      <ParsedControl<string>
        name={base.name}
        placeholder={t("form.time.placeholder")}
        inputMode="numeric"
        parse={parseTime}
        format={(v) => v}
      />
    </Field>
  );
}

/** Euros typed, cents held (`number | null`); right-aligned with a fixed « € ». */
export function MoneyField({ allowNegative, ...base }: FieldBase & { allowNegative?: boolean }) {
  return (
    <Field {...base}>
      <ParsedControl<number>
        name={base.name}
        placeholder={t("form.money.placeholder")}
        align="end"
        inputMode="decimal"
        suffix={t("form.money.currency")}
        parse={(text) => parseMoney(text, allowNegative === undefined ? {} : { allowNegative })}
        format={formatMoneyInput}
      />
    </Field>
  );
}

/** Hours and minutes typed, seconds held (`number | null`, a multiple of 60). A bare number is minutes. */
export function DurationField({ help, ...base }: FieldBase) {
  return (
    <Field {...base} help={help ?? t("form.duration.hint")}>
      <ParsedControl<number>
        name={base.name}
        placeholder={t("form.duration.placeholder")}
        align="end"
        inputMode="numeric"
        parse={parseDuration}
        format={formatDuration}
      />
    </Field>
  );
}
