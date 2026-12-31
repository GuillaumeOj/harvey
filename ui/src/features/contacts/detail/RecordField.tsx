/**
 * A field that reads as a record (contacts-ux.md §8): plain text until hovered or focused, the same box in every state
 * so that nothing moves, and a reserved slot for « Enregistré ».
 */
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { type ChangeEvent, type ComponentProps, type ReactNode, useId, useState } from "react";
import { fieldNotes, savedAnnouncement, useAnnounce } from "@/components/ui-kit";
import { SaveFeedback } from "@/components/ui-kit/form/SaveFeedback";
import { type MessageKey, t } from "@/i18n";
import { ICON_14 } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import type { FieldAutosaveConfig, FieldDefinitions } from "../autosave/fieldAutosave";
import { type FieldBinding, useFieldAutosave } from "../autosave/useFieldAutosave";
import { type ContactEntity, scopeId } from "../keys";

/** What the control of a `RecordField` takes. */
interface RecordControl {
  id: string;
  "aria-invalid": true | undefined;
  "aria-required": true | undefined;
  "aria-describedby": string | undefined;
  /** The look of the box, for the current state. */
  className: string;
}

/** The borders are shadows and outlines: they take no room. */
const BOX =
  "min-h-9 border-0 bg-transparent pl-2 focus-visible:bg-card focus-visible:shadow-none focus-visible:-outline-offset-2 not-focus-visible:hover:bg-surface-survol";
const line = {
  hover: "not-focus-visible:hover:shadow-[inset_0_0_0_1px_var(--surface-bordure-controle)]",
  error: "shadow-[inset_0_0_0_1px_var(--statut-erreur)]",
  conflict: "shadow-[inset_0_0_0_1px_var(--statut-attention)]",
};

interface RecordFieldProps {
  label: string;
  binding: FieldBinding;
  required?: boolean;
  /** The widest the control gets. */
  width?: string;
  /** After the control, on its line. */
  aside?: ReactNode;
  children: (control: RecordControl) => ReactNode;
}

export function RecordField({ label, binding, required = false, width, aside, children }: RecordFieldProps) {
  const id = useId();
  const { error, note, feedback, retry } = binding;
  const notes = note && fieldNotes(note, `${id}-note`, { disabled: false, onRetry: retry });
  const errorId = `${id}-error`;
  const describedBy = [...(notes ? notes.ids : []), error !== undefined && errorId].filter(Boolean).join(" ");
  const state = error !== undefined ? line.error : note === "conflict" ? line.conflict : line.hover;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-x-2 @lg:grid-cols-[10.5rem_minmax(0,1fr)_7.5rem]">
      <label
        htmlFor={id}
        className="corps col-span-2 px-2 pt-1 text-muted-foreground @lg:col-span-1 @lg:px-0 @lg:pt-[0.5625rem]"
      >
        {label}
      </label>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <div className={cn("w-full min-w-0", width)}>
            {children({
              id,
              "aria-invalid": error !== undefined || undefined,
              "aria-required": required || undefined,
              "aria-describedby": describedBy || undefined,
              className: cn(BOX, state),
            })}
          </div>
          {aside}
        </div>
        {notes && <div className="px-2 pb-1">{notes.content}</div>}
        {error !== undefined && (
          <p id={errorId} role="alert" className="corps flex items-start gap-1 px-2 pb-1 text-destructive">
            <CircleAlert className={cn(ICON_14, "mt-0.5")} aria-hidden="true" />
            <span>
              <span className="sr-only">{t("form.error_prefix")} </span>
              {error}
            </span>
          </p>
        )}
      </div>
      <div className="flex h-9 items-center justify-end">
        <SaveFeedback state={feedback} savingLabel={t("firm.saving")} savedLabel={t("settings.saved")} />
      </div>
    </div>
  );
}

/** « Non renseigné » at rest; on focus, the example of a field that has a format, else nothing. */
export function useEmptyText(onBlur: () => void, example?: string) {
  const [focused, setFocused] = useState(false);
  return {
    placeholder: focused ? example : t("contacts.empty_value"),
    onFocus: () => setFocused(true),
    onBlur: () => {
      setFocused(false);
      onBlur();
    },
  };
}

interface RecordTextProps extends Omit<RecordFieldProps, "children"> {
  /** Shown in the focused empty field. */
  example?: string;
  inputMode?: ComponentProps<"input">["inputMode"];
  spellCheck?: boolean;
}

/** One line of text, which wraps when it is long. */
export function RecordText({ example, inputMode, spellCheck, ...field }: RecordTextProps) {
  const { value, onChange, onBlur, onKeyDown } = field.binding;
  const empty = useEmptyText(onBlur, example);
  const text = "corps px-2 py-[0.5625rem] wrap-anywhere whitespace-pre-wrap";
  return (
    <RecordField {...field}>
      {({ className, ...control }) => (
        <div className="grid">
          {/* The same text in the same cell gives the textarea its height. The space keeps an empty last line. */}
          <span aria-hidden="true" className={cn(text, "invisible col-start-1 row-start-1")}>
            {`${value} `}
          </span>
          <textarea
            {...control}
            rows={1}
            value={value}
            {...empty}
            autoComplete="off"
            inputMode={inputMode}
            spellCheck={spellCheck}
            className={cn(
              "col-start-1 row-start-1 w-full resize-none overflow-hidden rounded-(--rayon-petit) text-foreground outline-none placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
              className,
              text,
            )}
            // A pasted line break becomes a space.
            onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
              onChange(event.target.value.replace(/[\r\n]+/g, " "))
            }
            onKeyDown={onKeyDown}
          />
        </div>
      )}
    </RecordField>
  );
}

/** The rows of an identity card. Its padding depends on the width of the card, like that of the rows. */
export function RecordFields({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-1 p-2 @lg:px-4">{children}</div>;
}

interface RecordFieldsOptions<R extends { id: string }, F extends string> {
  entity: ContactEntity;
  record: R;
  fields: FieldDefinitions<R, F>;
  save: (client: QueryClient, id: string) => FieldAutosaveConfig<R, F>["save"];
  labels: Record<F, MessageKey>;
}

/** The autosave of an identity card: the label and the binding of each field. */
export function useRecordFields<R extends { id: string }, F extends string>({
  entity,
  record,
  fields,
  save,
  labels,
}: RecordFieldsOptions<R, F>) {
  const client = useQueryClient();
  const announce = useAnnounce();
  const { field } = useFieldAutosave<R, F>({
    key: scopeId({ entity, id: record.id }),
    record,
    fields,
    save: save(client, record.id),
    onSaved: (saved) => announce(savedAnnouncement(saved.map((name) => t(labels[name])))),
  });
  return (name: F) => ({ label: t(labels[name]), binding: field(name) });
}
