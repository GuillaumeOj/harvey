/** « Personnes » (contacts-ux.md §1). */
import type { ColumnDef } from "@/components/ui-kit";
import { useListViewState } from "../listViewState";
import { type PersonRow, usePersonCount, usePersonList } from "../queries";
import { ContactList, listStatus } from "./ContactList";
import { allNames, Names, Value } from "./cells";

const fullName = (row: PersonRow) => (row.first_name ? `${row.last_name} ${row.first_name}` : row.last_name);

const COLUMNS: readonly ColumnDef<PersonRow>[] = [
  {
    id: "name",
    header: "contacts.field.name",
    width: "minmax(12rem, 2fr)",
    cell: fullName,
    sortValue: fullName,
  },
  {
    id: "profession",
    header: "contacts.field.profession",
    width: "minmax(8rem, 1fr)",
    hideBelow: 52,
    cell: (row) => <Value text={row.profession} />,
    sortValue: (row) => row.profession || null,
  },
  {
    id: "email",
    header: "contacts.point.kind.email",
    width: "minmax(12rem, 1.5fr)",
    hideBelow: 44,
    cell: (row) => <Value text={row.email} />,
    sortValue: (row) => row.email,
  },
  {
    id: "phone",
    header: "contacts.point.kind.phone",
    width: "9.5rem",
    tabular: true,
    hideBelow: 32,
    cell: (row) => <Value text={row.phone} />,
    sortValue: (row) => row.phone,
  },
  {
    id: "companies",
    header: "contacts.group.companies",
    width: "minmax(10rem, 1.5fr)",
    cell: (row) => <Names names={row.companies} />,
    fullText: (row) => allNames(row.companies),
    sortValue: (row) => row.companies[0] ?? null,
  },
];

const NO_ROWS: readonly PersonRow[] = [];

export function PersonsPage() {
  const [view, setView] = useListViewState("contacts.persons");
  const list = usePersonList({ query: view.search, archived: view.showArchived });
  // Counts, not rows: they tell an empty list from one whose records are all archived (ux §1.4).
  const live = usePersonCount(false);
  const all = usePersonCount(true);
  // A search without result left by a search not yet answered: nothing to show, which is not « no record ».
  const waiting = view.search.trim() === "" && list.isPlaceholderData && list.data?.length === 0;
  return (
    <ContactList
      entity="person"
      columns={COLUMNS}
      rows={list.data ?? NO_ROWS}
      view={view}
      onViewChange={setView}
      searchPlaceholder="contacts.persons.search"
      itemNoun={{ one: "contacts.persons.noun.one", other: "contacts.persons.noun.other" }}
      {...listStatus([list, live, all])}
      {...(waiting && !list.isError && { status: "loading" as const })}
      totalCount={(view.showArchived ? all : live).data}
      archivedCount={all.data === undefined || live.data === undefined ? undefined : all.data - live.data}
    />
  );
}
