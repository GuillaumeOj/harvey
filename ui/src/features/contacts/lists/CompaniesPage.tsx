/** « Sociétés » (contacts-ux.md §1). */
import { useMemo, useRef } from "react";
import type { ColumnDef, FilterDef } from "@/components/ui-kit";
import { formatIdentifier } from "@/lib/identifiers";
import { type CompanyRow, useCompanyList } from "../queries";
import { ContactList, listStatus, useListQuery } from "./ContactList";
import { allNames, Names, Value } from "./cells";

const COLUMNS: readonly ColumnDef<CompanyRow>[] = [
  {
    id: "name",
    header: "contacts.field.name",
    width: "minmax(12rem, 2fr)",
    cell: (row) => row.name,
    sortValue: (row) => row.name,
  },
  {
    id: "legal_form",
    header: "contacts.field.legal_form",
    width: "9rem",
    hideBelow: 50,
    cell: (row) => <Value text={row.legal_form} />,
    sortValue: (row) => row.legal_form,
  },
  {
    id: "siren",
    header: "firm.field.siren",
    width: "8.5rem",
    tabular: true,
    hideBelow: 41,
    cell: (row) => <Value text={row.siren && formatIdentifier("siren", row.siren)} />,
    sortValue: (row) => row.siren,
  },
  {
    id: "city",
    header: "firm.field.city",
    width: "minmax(8rem, 1fr)",
    hideBelow: 32,
    cell: (row) => <Value text={row.city} />,
    sortValue: (row) => row.city,
  },
  {
    id: "persons",
    header: "contacts.group.persons",
    width: "minmax(12rem, 1.5fr)",
    cell: (row) => <Names names={row.persons} />,
    fullText: (row) => allNames(row.persons),
    sortValue: (row) => row.persons[0] ?? null,
  },
];

/** The server ignores ASCII case only. */
const formKey = (form: string) => form.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
const collator = new Intl.Collator("fr");
const NO_ROWS: readonly CompanyRow[] = [];
const NO_FORMS: string[] = [];

/** The distinct legal forms of `rows`, A to Z, with the chosen ones even when no row has them any more. */
function legalFormFilter(rows: readonly CompanyRow[], chosen: readonly string[]): FilterDef<CompanyRow>[] {
  const forms = new Map<string, string>();
  for (const form of [...chosen, ...rows.map((row) => row.legal_form?.trim())]) {
    if (form && !forms.has(formKey(form))) forms.set(formKey(form), form);
  }
  if (forms.size === 0) return [];
  const options = [...forms.values()].sort(collator.compare).map((form) => ({ value: form, label: form }));
  return [{ id: "legal_form", label: "contacts.field.legal_form", kind: "multi_select", options }];
}

export function CompaniesPage() {
  const { query, onQueryChange } = useListQuery("contacts.companies");
  const chosen = query.filters.legal_form;
  const legalForms = Array.isArray(chosen) ? chosen : NO_FORMS;
  const searched = query.search.trim() !== "" || legalForms.length > 0;

  // Every company: the legal forms, the counts, and the table while nothing is searched (ux §1.4).
  const all = useCompanyList({ archived: true });
  const found = useCompanyList(
    { query: query.search, archived: query.showArchived, legal_forms: legalForms },
    { enabled: searched },
  );
  const inScope = useMemo(
    () => (query.showArchived ? all.data : all.data?.filter((row) => row.archived_at === null)),
    [all.data, query.showArchived],
  );

  // The rows shown last stay while a new search runs.
  const shown = useRef(NO_ROWS);
  const answer = found.isPlaceholderData ? undefined : found.data;
  // A page reopened on a search has shown nothing yet: it waits for the answer rather than list every company.
  const waiting = searched && answer === undefined && shown.current === NO_ROWS;
  const rows = searched ? (answer ?? shown.current) : inScope;
  shown.current = rows ?? NO_ROWS;

  const filters = useMemo(() => legalFormFilter(inScope ?? NO_ROWS, legalForms), [inScope, legalForms]);
  // While it runs over earlier rows, only a search's failure counts.
  const reads = waiting || (searched && found.isError) ? [all, found] : [all];

  return (
    <ContactList
      entity="company"
      columns={COLUMNS}
      rows={shown.current}
      filters={filters}
      query={query}
      onQueryChange={onQueryChange}
      searchPlaceholder="contacts.companies.search"
      itemNoun={{ one: "contacts.companies.noun.one", other: "contacts.companies.noun.other" }}
      {...listStatus(reads)}
      totalCount={inScope?.length}
      archivedCount={all.data?.filter((row) => row.archived_at !== null).length}
    />
  );
}
