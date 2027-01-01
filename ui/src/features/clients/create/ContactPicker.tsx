/** The contact of a new client or prospect (clients-ux.md §11.1): searched, chosen, or created with it. */
import { type ReactNode, useId, useRef, useState } from "react";
import { useController, useFormContext } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxSearchResult, Field, SEARCH_MAX_LENGTH } from "@/components/ui-kit";
import { SECONDARY_BUTTON, TEXT_BUTTON } from "@/components/ui-kit/buttons";
import { useFieldControl } from "@/components/ui-kit/form/Field";
import { t } from "@/i18n";
import { ARCHIVED_PILL, ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import type { ContactEntity } from "../../contacts/keys";
import { SEARCH } from "../../contacts/search";
import { KIND } from "../kind";
import type { ClientValues, ContactChoice } from "./clientForm";

/** The most propositions of each kind; a last line then asks to refine the text. */
const SEARCH_LIMIT = 10;

const GROUPS = [
  { kind: "person", heading: "nav.personnes", noun: "contacts.persons.noun.one" },
  { kind: "company", heading: "nav.societes", noun: "contacts.companies.noun.one" },
] as const;

async function searchContacts(query: string): Promise<ComboboxSearchResult> {
  const groups = await Promise.all(
    GROUPS.map(async ({ kind, heading, noun }) => {
      const { options, more = false } = await SEARCH[kind](query, SEARCH_LIMIT);
      return {
        more,
        options: options.map((option) => ({
          ...option,
          value: `${kind}:${option.value}`,
          icon: KIND[kind].icon,
          kind: t(noun),
          group: t(heading),
        })),
      };
    }),
  );
  return { options: groups.flatMap((group) => group.options), more: groups.some((group) => group.more) };
}

interface ContactSearchProps {
  /** The typed text: kept while a contact is chosen or created. */
  text: string;
  onTextChange: (text: string) => void;
  onChoose: (contact: ContactChoice) => void;
  onCreate: (kind: ContactEntity) => void;
}

function SearchControl({
  text,
  onTextChange,
  onChoose,
  onEmpty,
}: Omit<ContactSearchProps, "onCreate"> & { onEmpty: (query: string | null) => void }) {
  const { control } = useFormContext<ClientValues>();
  const { field } = useController({ control, name: "person_id" });
  /** The last text searched: an answer to an earlier one that arrives after it says nothing. */
  const latest = useRef("");
  return (
    <Combobox
      {...useFieldControl()}
      ref={field.ref}
      mode="choice"
      autoFocus
      maxLength={SEARCH_MAX_LENGTH}
      placeholder={t("clients.create.contact_placeholder")}
      value={null}
      draft={text}
      onDraftChange={onTextChange}
      onChange={({ value, label }) => {
        const [kind, id] = value.split(":") as [ContactEntity, string];
        onChoose({ kind, id, name: label });
      }}
      onBlur={field.onBlur}
      search={async (query) => {
        latest.current = query;
        const result = await searchContacts(query).catch((error) => {
          // The list says that the search failed: an earlier « no contact » must not stay beside it.
          if (latest.current === query) onEmpty(null);
          throw error;
        });
        // Before anything is typed, an empty database is no failed search.
        if (latest.current === query) onEmpty(query.trim() && result.options.length === 0 ? query : null);
        return result;
      }}
      emptyText={null}
    />
  );
}

export function ContactSearch({ onCreate, ...search }: ContactSearchProps) {
  /** The text that matched nothing. It outlives the open list, so that the buttons do not move under a click. */
  const [emptyFor, setEmptyFor] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3">
      <Field name="person_id" label={t("clients.create.contact")} required>
        <SearchControl {...search} onEmpty={setEmptyFor} />
      </Field>
      {/* Always there, so that the text is announced when it appears. */}
      <p role="status" className="corps -my-1 text-muted-foreground empty:sr-only">
        {emptyFor === search.text ? t("clients.create.no_contact") : null}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className={SECONDARY_BUTTON} onClick={() => onCreate("person")}>
          {t("empty.personnes.action")}
        </Button>
        <Button type="button" variant="outline" className={SECONDARY_BUTTON} onClick={() => onCreate("company")}>
          {t("empty.societes.action")}
        </Button>
      </div>
    </div>
  );
}

export function ChosenContact({
  contact,
  archived,
  onChange,
}: {
  contact: ContactChoice;
  archived: boolean;
  onChange: () => void;
}) {
  const labelId = useId();
  const { icon: Icon, label } = KIND[contact.kind];
  return (
    // biome-ignore lint/a11y/useSemanticElements: a text and its button, not a form fieldset.
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-1">
      <span id={labelId} className="libelle text-foreground">
        {t("clients.create.contact")}
      </span>
      <div className="flex min-h-12 items-center gap-2 rounded-(--rayon-petit) border border-border bg-background pr-1 pl-3">
        <Icon className={cn(ICON, "text-muted-foreground")} aria-hidden="true" />
        <span className="corps-fort truncate">{contact.name}</span>
        {archived && <span className={ARCHIVED_PILL}>{t("table.archived.badge.feminine")}</span>}
        <span className="corps shrink-0 text-muted-foreground">{t(label)}</span>
        <button type="button" className={cn(TEXT_BUTTON, "ml-auto shrink-0")} onClick={onChange}>
          {t("clients.create.change")}
        </button>
      </div>
    </div>
  );
}

/** The heading of a contact created with the record, and the way back to the search. */
export function NewContactHeading({ children, onSearch }: { children: ReactNode; onSearch: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="titre-carte">{children}</h3>
      <button type="button" className={TEXT_BUTTON} onClick={onSearch}>
        {t("clients.create.search_instead")}
      </button>
    </div>
  );
}
