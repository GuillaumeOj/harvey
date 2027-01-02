import { CircleAlert } from "lucide-react";
import { createContext, type ReactNode, useContext, useId } from "react";
import { type FieldValues, get, useFormContext, useFormState } from "react-hook-form";
import { Label } from "@/components/ui/label";
import { catalogs, DEFAULT_LOCALE, type MessageKey, t } from "@/i18n";
import { cn } from "@/lib/utils";

/** Props every form-kit field takes (api-contract.md « Form kit », kit-ux.md §6 and §9). */
export interface FieldBase {
  name: string;
  label: string;
  help?: string;
  /** Defaults to `false`: an optional field says « (facultatif) », a required one carries no marker. */
  required?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  /** Notes between the help row and the error (a held value, a conflict notice), with their ids for `aria-describedby`. */
  notes?: { ids: readonly string[]; content: ReactNode } | undefined;
}

interface FieldState {
  id: string;
  invalid: boolean;
  required: boolean;
  disabled: boolean;
  readOnly: boolean;
  describedBy: string | undefined;
}

const FieldContext = createContext<FieldState | null>(null);

/** The a11y wiring of the enclosing `Field`: spread it on the control. */
export function useFieldControl() {
  const state = useContext(FieldContext);
  if (!state) throw new Error("useFieldControl must be used inside a <Field>");
  return {
    id: state.id,
    "aria-invalid": state.invalid || undefined,
    "aria-required": (state.required && !state.readOnly) || undefined,
    "aria-describedby": state.describedBy,
    disabled: state.disabled || undefined,
    readOnly: state.readOnly,
  };
}

/** A schema's issue message is a `MessageKey` (translated here); a server message arrives already translated. */
export function resolveFormMessage(message: string): string {
  return Object.hasOwn(catalogs[DEFAULT_LOCALE], message) ? t(message as MessageKey) : message;
}

/** The error of field `name` as text, or `undefined`. */
export function useFieldError(name: string): string | undefined {
  const { control } = useFormContext<FieldValues>();
  const { errors } = useFormState({ control, name });
  const message = (get(errors, name) as { message?: unknown } | undefined)?.message;
  return typeof message === "string" && message !== "" ? resolveFormMessage(message) : undefined;
}

/** The error line of a field, also for what is wired by hand beside a `Field`. */
export function ErrorLine({ id, error, alert = false }: { id: string; error: string; alert?: boolean }) {
  return (
    <p id={id} role={alert ? "alert" : undefined} className="flex items-start gap-1 corps text-destructive">
      <CircleAlert className="mt-0.5 size-[0.875rem] shrink-0" aria-hidden="true" />
      <span>
        <span className="sr-only">{t("form.error_prefix")} </span>
        {error}
      </span>
    </p>
  );
}

export interface FieldProps extends FieldBase {
  /** `group`: a `fieldset` with a `legend` (radio groups). `inline`: the control, then the label on its right (switch). */
  layout?: "stacked" | "group" | "inline";
  /** The trailing end of the help row (character counter). */
  counter?: ReactNode;
  /** The error takes the start of the counter's row (a textarea, whose counter is always there). */
  errorBesideCounter?: boolean;
  /** Whether the optional marker follows the label (a switch always has a value). Default `true`. */
  marker?: boolean;
  /** Stacked layout: content at the trailing end of the label row (autosave feedback). */
  labelAside?: ReactNode;
  /** The error is announced as it appears (`role="alert"`), for errors that arrive without a focus move. */
  alertError?: boolean;
  children: ReactNode;
}

/** Label, control, help and error of one field, with `aria-describedby` / `aria-invalid` wired for the control. */
export function Field({
  name,
  label,
  help,
  required = false,
  disabled = false,
  readOnly = false,
  layout = "stacked",
  counter,
  errorBesideCounter = false,
  marker = true,
  labelAside,
  notes,
  alertError = false,
  children,
}: FieldProps) {
  const id = useId();
  const error = useFieldError(name);
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const hasHelpRow = help !== undefined || counter !== undefined;
  const describedBy =
    [hasHelpRow ? helpId : null, ...(notes?.ids ?? []), error ? errorId : null].filter(Boolean).join(" ") || undefined;

  const text = (
    <>
      {label}
      {marker && !required && <span className="corps ms-1 text-muted-foreground">{t("form.optional")}</span>}
    </>
  );
  const Wrapper = layout === "group" ? "fieldset" : "div";
  const helpRow = hasHelpRow && (
    <div id={helpId} className="flex items-baseline justify-between gap-2 corps text-muted-foreground">
      <span>{help}</span>
      {counter !== undefined && <span className="tabular-nums">{counter}</span>}
    </div>
  );
  const errorRow = error && <ErrorLine id={errorId} error={error} alert={alertError} />;

  return (
    <FieldContext.Provider value={{ id, invalid: error !== undefined, required, disabled, readOnly, describedBy }}>
      <Wrapper
        data-slot="field"
        {...(layout === "group" && { "aria-describedby": describedBy })}
        className={cn("m-0 flex min-w-0 flex-col gap-1 border-0 p-0", disabled && "opacity-50")}
      >
        {layout === "group" && <legend className="libelle mb-1 p-0 text-foreground">{text}</legend>}
        {layout === "inline" ? (
          <div className="flex items-center gap-2">
            {children}
            <Label htmlFor={id}>{text}</Label>
          </div>
        ) : (
          <>
            {layout === "stacked" &&
              (labelAside === undefined ? (
                <Label htmlFor={id}>{text}</Label>
              ) : (
                <div className="flex items-start justify-between gap-2">
                  <Label htmlFor={id} className="min-w-0">
                    {text}
                  </Label>
                  {labelAside}
                </div>
              ))}
            {children}
          </>
        )}
        {errorBesideCounter ? (
          <>
            {notes?.content}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">{errorRow}</div>
              <span id={helpId} className="shrink-0 text-[0.75rem]/[1.25rem] text-muted-foreground tabular-nums">
                {counter}
              </span>
            </div>
          </>
        ) : (
          <>
            {helpRow}
            {notes?.content}
            {errorRow}
          </>
        )}
      </Wrapper>
    </FieldContext.Provider>
  );
}
