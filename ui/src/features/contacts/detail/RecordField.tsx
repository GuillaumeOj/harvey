/**
 * A field that reads as a record (contacts-ux.md §8): plain text until hovered or focused, the same box in every state
 * so that nothing moves, and a reserved slot for « Enregistré ».
 */
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import {
  type ChangeEvent,
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
  useId,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fieldNotes, savedAnnouncement, useAnnounce } from "@/components/ui-kit";
import { SaveFeedback } from "@/components/ui-kit/form/SaveFeedback";
import { NO_VALUE } from "@/components/ui-kit/form/SelectField";
import { type MessageKey, t } from "@/i18n";
import { ICON_14 } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import type { FieldAutosaveConfig, FieldDefinitions } from "../autosave/fieldAutosave";
import { type FieldBinding, useFieldAutosave } from "../autosave/useFieldAutosave";
import { type RecordEntity, scopeId } from "../keys";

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

export interface RecordFieldProps {
  label: string;
  binding: FieldBinding;
  required?: boolean;
  /** The widest the control gets. */
  width?: string;
  /** After the control, on its line. */
  aside?: ReactNode;
  /** A line under the control. */
  help?: string | undefined;
  /**
   * `row` (default): the label on the left, as in a card. `stacked`: above the control, in a line of values. `title`:
   * the field of a page's heading, its label only said, its `help` shown while it is edited. The last two move nothing
   * around them when they save.
   */
  layout?: "row" | "stacked" | "title";
  children: (control: RecordControl) => ReactNode;
}

/** The line under a `ValueLine` where its `stacked` fields put their errors and notices. */
const LineMessages = createContext<HTMLElement | null>(null);

/**
 * A line of `stacked` values. Their errors and notices go under it, each on a full-width line that starts with its
 * field's name: under the field itself they would widen its column or print over the next one.
 */
export function ValueLine({ children }: { children: ReactNode }) {
  const [below, setBelow] = useState<HTMLDivElement | null>(null);
  return (
    <LineMessages value={below}>
      <div className="mt-3 flex flex-wrap items-start gap-x-6 gap-y-4">{children}</div>
      {/* Room above for « Enregistré ». */}
      <div ref={setBelow} className="-mx-2 mt-5 flex flex-col gap-1 empty:hidden" />
    </LineMessages>
  );
}

export function RecordField({
  label,
  binding,
  required = false,
  width,
  aside,
  help,
  layout = "row",
  children,
}: RecordFieldProps) {
  const id = useId();
  const { error, note, feedback, retry } = binding;
  const below = useContext(LineMessages);
  const notes = note && fieldNotes(note, `${id}-note`, { disabled: false, onRetry: retry });
  const errorId = `${id}-error`;
  const helpId = `${id}-help`;
  const describedBy = [help !== undefined && helpId, ...(notes ? notes.ids : []), error !== undefined && errorId]
    .filter(Boolean)
    .join(" ");
  const state = error !== undefined ? line.error : note === "conflict" ? line.conflict : line.hover;
  const saved = <SaveFeedback state={feedback} savingLabel={t("firm.saving")} savedLabel={t("settings.saved")} />;
  const helpLine = (
    <p
      id={helpId}
      className={cn(
        "text-[0.75rem]/[1rem] text-muted-foreground",
        layout === "title" ? "hidden group-focus-within:block" : "px-2 pb-1",
      )}
    >
      {help}
    </p>
  );
  const messages = (
    <>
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
    </>
  );
  return (
    <div
      className={cn(
        layout === "row" &&
          "grid grid-cols-[minmax(0,1fr)_7.5rem] gap-x-2 @lg:grid-cols-[10.5rem_minmax(0,1fr)_7.5rem]",
        layout !== "row" && "relative flex min-w-0 flex-col",
        layout === "title" && "group w-full",
      )}
    >
      <label
        htmlFor={id}
        className={cn(
          layout === "row" &&
            "corps col-span-2 px-2 pt-1 text-muted-foreground @lg:col-span-1 @lg:px-0 @lg:pt-[0.5625rem]",
          layout === "stacked" && "legende px-2 text-muted-foreground",
          layout === "title" && "sr-only",
        )}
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
        {help !== undefined && layout !== "title" && helpLine}
        {layout === "stacked" && below
          ? (notes || error !== undefined) &&
            createPortal(
              <div className="flex flex-col">
                {/* Each message names its field: they are no longer next to it. */}
                <p aria-hidden="true" className="legende px-2 text-muted-foreground">
                  {label}
                </p>
                {messages}
              </div>,
              below,
            )
          : messages}
      </div>
      {layout === "row" && <div className="flex h-9 items-center justify-end">{saved}</div>}
      {layout !== "row" && (
        // Under the field and out of the flow: nothing moves when it shows.
        <div
          className={cn(
            "pointer-events-none absolute top-full flex items-center gap-3 whitespace-nowrap",
            layout === "title" ? "right-2" : "left-2",
          )}
        >
          {layout === "title" && help !== undefined && helpLine}
          {saved}
        </div>
      )}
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
  maxLength?: number;
  /** `↩` is a new line and `⌘↩` saves. */
  multiline?: boolean;
  /** Shows capitals. The text stays as typed, so that the caret does: `normalize` makes it what is saved. */
  uppercase?: boolean;
}

/** One line of text, which wraps when it is long, or several with `multiline`. */
export function RecordText({
  example,
  inputMode,
  spellCheck,
  maxLength,
  multiline = false,
  uppercase = false,
  ...field
}: RecordTextProps) {
  const { value, onChange, onBlur, onKeyDown } = field.binding;
  const empty = useEmptyText(onBlur, example);
  const text = cn(
    field.layout === "title" ? "titre-page px-2 py-1" : "corps px-2 py-[0.5625rem]",
    "wrap-anywhere whitespace-pre-wrap",
    uppercase && "uppercase placeholder:normal-case",
  );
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
            // In a line of values the text sizes the field, not the default of twenty columns.
            {...(field.layout === "stacked" && { cols: 1 })}
            value={value}
            {...empty}
            autoComplete="off"
            inputMode={inputMode}
            spellCheck={spellCheck}
            maxLength={maxLength}
            className={cn(
              "col-start-1 row-start-1 w-full resize-none overflow-hidden rounded-(--rayon-petit) text-foreground outline-none placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
              className,
              text,
            )}
            // A pasted line break becomes a space.
            onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
              onChange(multiline ? event.target.value : event.target.value.replace(/[\r\n]+/g, " "))
            }
            onKeyDown={(event) => {
              if (!multiline || event.key !== "Enter" || event.metaKey) onKeyDown(event);
            }}
          />
        </div>
      )}
    </RecordField>
  );
}

/** A choice in a list, saved at once. */
export function RecordSelect({
  options,
  clearable = false,
  onChoose,
  ...field
}: Omit<RecordFieldProps, "children"> & {
  options: readonly { value: string; content: ReactNode }[];
  /** « Non renseigné » comes first, to take a choice back. */
  clearable?: boolean;
  /** Answers a choice in place of the save when it returns `true`. */
  onChoose?: (value: string) => boolean;
}) {
  const { value, onChange, commit, onKeyDown } = field.binding;
  return (
    <RecordField {...field}>
      {({ className, ...control }) => (
        <Select
          value={value || NO_VALUE}
          onValueChange={(next) => {
            const chosen = next === NO_VALUE ? "" : next;
            if (onChoose?.(chosen)) return;
            onChange(chosen);
            commit();
          }}
        >
          <SelectTrigger
            {...control}
            className={cn(
              className,
              "pr-2",
              // In a line of values nothing else says that it opens: the chevron stays, beside the value.
              field.layout === "stacked"
                ? "w-fit max-w-full"
                : "not-focus-visible:not-hover:not-data-[state=open]:[&>svg]:opacity-0",
              value === "" && "text-muted-foreground",
            )}
            // `↩` opens the list; only `Échap` is the field's.
            onKeyDown={(event) => event.key === "Escape" && onKeyDown(event)}
          >
            <SelectValue />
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
      )}
    </RecordField>
  );
}

/** A value among the fields that is only read. */
export function RecordValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="corps grid min-h-9 gap-x-2 @lg:grid-cols-[10.5rem_minmax(0,1fr)]">
      <span className="px-2 pt-1 text-muted-foreground @lg:px-0 @lg:pt-[0.5625rem]">{label}</span>
      <span className="px-2 pb-1 @lg:pt-[0.5625rem]">{children}</span>
    </div>
  );
}

/** The rows of an identity card. Its padding depends on the width of the card, like that of the rows. */
export function RecordFields({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-1 p-2 @lg:px-4">{children}</div>;
}

interface RecordFieldsOptions<R extends { id: string }, F extends string> {
  entity: RecordEntity;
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
