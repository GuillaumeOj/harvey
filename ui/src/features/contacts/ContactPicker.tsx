/**
 * The search of a record and the row of the chosen one (clients-ux.md §11.1), shared by « Nouveau client », « Nouveau
 * dossier » and the party dialog (#73): searched, chosen, or created with what is being made.
 */
import { type ReactNode, type Ref, useId, useRef, useState } from "react";
import {
  type FieldValues,
  type Path,
  type PathValue,
  type UseFormReturn,
  useController,
  useFormContext,
} from "react-hook-form";
import { ENTITY_ICONS } from "@/components/editor/mentions/entity-icons";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  type ComboboxOption,
  type ComboboxSearchResult,
  Field,
  type FieldBase,
  SEARCH_MAX_LENGTH,
} from "@/components/ui-kit";
import { SECONDARY_BUTTON, TEXT_BUTTON } from "@/components/ui-kit/buttons";
import { ErrorLine, useFieldControl, useFieldError } from "@/components/ui-kit/form/Field";
import { t } from "@/i18n";
import { ARCHIVED_PILL, ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import type { ContactEntity } from "./keys";
import { SEARCH } from "./search";

/** A contact as the search or the page that opens a modal gives it. */
export type ContactChoice = { kind: ContactEntity; id: string; name: string };

/** The most propositions of each kind; a last line then asks to refine the text. */
export const PICKER_LIMIT = 10;

interface SearchControlProps {
  /** The form field the choice goes in: it takes the focus of its errors. */
  name: string;
  placeholder: string;
  /** The typed text: kept while a record is chosen. */
  text: string;
  onTextChange: (text: string) => void;
  search: (query: string) => Promise<ComboboxSearchResult>;
  onChoose: (option: ComboboxOption) => void;
  /** `false`: the field appears without a move of the focus (the party dialog, on a switch of kind). */
  autoFocus?: boolean | undefined;
  /** The text that matched nothing (`""` in an empty database), `null` once something is found or a search fails. */
  onEmpty: (query: string | null) => void;
}

function SearchControl({ name, search, onChoose, onEmpty, autoFocus = true, ...props }: SearchControlProps) {
  const { control } = useFormContext<FieldValues>();
  const { field } = useController({ control, name });
  /** The last text searched: an answer to an earlier one that arrives after it says nothing. */
  const latest = useRef("");
  const { text, onTextChange, placeholder } = props;
  return (
    <Combobox
      {...useFieldControl()}
      ref={field.ref}
      mode="choice"
      autoFocus={autoFocus}
      maxLength={SEARCH_MAX_LENGTH}
      placeholder={placeholder}
      value={null}
      draft={text}
      onDraftChange={onTextChange}
      onChange={onChoose}
      onBlur={field.onBlur}
      search={async (query) => {
        latest.current = query;
        const result = await search(query).catch((error) => {
          // The list says that the search failed: an earlier « no match » must not stay beside it.
          if (latest.current === query) onEmpty(null);
          throw error;
        });
        if (latest.current === query) onEmpty(result.options.length === 0 ? query : null);
        return result;
      }}
      // Said under the field: an open list would cover what follows it.
      emptyText={null}
    />
  );
}

interface RecordSearchProps extends Omit<SearchControlProps, "onEmpty"> {
  label: string;
  help?: string;
  /** Lines under the help, as `Field` takes them. */
  notes?: FieldBase["notes"];
  /** What is said under the field when nothing matches. */
  noMatch: string;
  /** Says it of a blank field too, in an empty database. Before anything is typed, that is no failed search. */
  sayBlank?: boolean;
  /** What follows, told whether that is said. */
  children: (unmatched: boolean) => ReactNode;
}

/** The field of a search, what it says when nothing matches, then what is offered instead. */
export function RecordSearch({
  label,
  help,
  notes,
  noMatch,
  sayBlank = false,
  children,
  ...control
}: RecordSearchProps) {
  /** The text that matched nothing. It outlives the open list, so that the buttons do not move under a click. */
  const [emptyFor, setEmptyFor] = useState<string | null>(null);
  const unmatched = emptyFor === control.text && (sayBlank || control.text.trim() !== "");
  return (
    <div className="flex flex-col gap-3">
      <Field name={control.name} label={label} required notes={notes} {...(help !== undefined && { help })}>
        <SearchControl {...control} onEmpty={setEmptyFor} />
      </Field>
      {/* Always there, so that the text is announced when it appears. */}
      <p role="status" className="corps -my-1 text-muted-foreground empty:sr-only">
        {unmatched ? noMatch : null}
      </p>
      {children(unmatched)}
    </div>
  );
}

const CONTACT_KINDS = {
  person: { heading: "nav.personnes", noun: "contacts.persons.noun.one", create: "empty.personnes.action" },
  company: { heading: "nav.societes", noun: "contacts.companies.noun.one", create: "empty.societes.action" },
} as const;

async function searchContacts(kinds: readonly ContactEntity[], query: string): Promise<ComboboxSearchResult> {
  const groups = await Promise.all(
    kinds.map(async (kind) => {
      const { heading, noun } = CONTACT_KINDS[kind];
      const { options, more = false } = await SEARCH[kind](query, PICKER_LIMIT);
      return {
        more,
        options: options.map((option) => ({
          ...option,
          value: `${kind}:${option.value}`,
          icon: ENTITY_ICONS[kind],
          kind: t(noun),
          group: t(heading),
        })),
      };
    }),
  );
  return { options: groups.flatMap((group) => group.options), more: groups.some((group) => group.more) };
}

interface ContactSearchProps {
  name: string;
  label: string;
  placeholder: string;
  /** What is said when nothing matches. */
  noMatch: string;
  /** Those searched and offered for creation. */
  kinds?: readonly ContactEntity[];
  autoFocus?: boolean;
  text: string;
  onTextChange: (text: string) => void;
  onChoose: (contact: ContactChoice) => void;
  onCreate: (kind: ContactEntity) => void;
}

const BOTH: readonly ContactEntity[] = ["person", "company"];

/** A person or a company, with the buttons that create one. */
export function ContactSearch({ kinds = BOTH, onChoose, onCreate, ...props }: ContactSearchProps) {
  return (
    <RecordSearch
      {...props}
      search={(query) => searchContacts(kinds, query)}
      onChoose={({ value, label }) => {
        const [kind, id] = value.split(":") as [ContactEntity, string];
        onChoose({ kind, id, name: label });
      }}
    >
      {() => (
        <div className="flex flex-wrap gap-2">
          {kinds.map((kind) => (
            <Button
              key={kind}
              type="button"
              variant="outline"
              className={SECONDARY_BUTTON}
              onClick={() => onCreate(kind)}
            >
              {t(CONTACT_KINDS[kind].create)}
            </Button>
          ))}
        </div>
      )}
    </RecordSearch>
  );
}

interface ChosenContactProps {
  label: string;
  kind: ContactEntity;
  name: string;
  /** The muted word after the name (« Personne », « Prospect »). */
  detail: string;
  archived: boolean;
  /** The pill: « Archivée » for a person or a company, « Archivé » for a client. */
  feminine?: boolean;
  onChange: () => void;
  /** A line under the row. */
  help?: string;
  /** The form field whose error shows under the row. */
  field?: string;
  /** « Changer »: where the focus goes for an error of the field. */
  buttonRef?: Ref<HTMLButtonElement>;
}

function ChosenError({ id, name }: { id: string; name: string }) {
  const error = useFieldError(name);
  return error && <ErrorLine id={id} error={error} />;
}

export function ChosenContact(props: ChosenContactProps) {
  const { label, kind, name, detail, archived, feminine = true, onChange, help, field, buttonRef } = props;
  const id = useId();
  const Icon = ENTITY_ICONS[kind];
  return (
    // biome-ignore lint/a11y/useSemanticElements: a text and its button, not a form fieldset.
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      {...((help !== undefined || field !== undefined) && { "aria-describedby": `${id}-help ${id}-error` })}
      className="flex flex-col gap-1"
    >
      <span id={`${id}-label`} className="libelle text-foreground">
        {label}
      </span>
      <div className="flex min-h-12 items-center gap-2 rounded-(--rayon-petit) border border-border bg-background pr-1 pl-3">
        <Icon className={cn(ICON, "text-muted-foreground")} aria-hidden="true" />
        <span className="corps-fort truncate">{name}</span>
        {archived && (
          <span className={ARCHIVED_PILL}>
            {t(feminine ? "table.archived.badge.feminine" : "table.archived.badge")}
          </span>
        )}
        <span className="corps shrink-0 text-muted-foreground">{detail}</span>
        <button
          ref={buttonRef}
          type="button"
          className={cn(TEXT_BUTTON, "ml-auto shrink-0")}
          // The focus goes here for an error of the field: it is read with the button, not only with the group.
          {...(field !== undefined && { "aria-describedby": `${id}-error` })}
          onClick={onChange}
        >
          {t("clients.create.change")}
        </button>
      </div>
      {help !== undefined && (
        <p id={`${id}-help`} className="corps text-muted-foreground">
          {help}
        </p>
      )}
      {field !== undefined && <ChosenError id={`${id}-error`} name={field} />}
    </div>
  );
}

/**
 * Puts the search text in « Nom » of a contact about to be created (`new_person`, `new_company`): a new search text
 * replaces what was last put there, unless the user changed it. `forget`: once the form has been emptied.
 */
export function useNamePrefill<V extends FieldValues>(form: UseFormReturn<V>) {
  const prefilled = useRef({ person: "", company: "" });
  return {
    prefill(kind: ContactEntity, searchText: string) {
      const name = (kind === "person" ? "new_person.last_name" : "new_company.name") as Path<V>;
      const text = searchText.trim();
      const current: string = form.getValues(name);
      if (current === "" || current === prefilled.current[kind]) {
        form.setValue(name, text as PathValue<V, Path<V>>, { shouldDirty: true });
        prefilled.current[kind] = text;
      }
    },
    forget(kind: ContactEntity) {
      prefilled.current[kind] = "";
    },
  };
}

/** The heading of a contact created with the record, and the way back to the search. */
export function NewContactHeading({
  children,
  searchLabel,
  onSearch,
}: {
  children: ReactNode;
  searchLabel: string;
  onSearch: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="titre-carte">{children}</h3>
      <button type="button" className={TEXT_BUTTON} onClick={onSearch}>
        {searchLabel}
      </button>
    </div>
  );
}
