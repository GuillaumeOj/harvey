import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchShortcut } from "@/app/shortcuts";
import type { TableSort } from "@/bindings";
import { asLocalDate, type LocalDate } from "@/lib/format";
import { MAIN_SETTINGS_COMMANDS, SettingsCommandsProvider } from "@/lib/settings";
import { DataTable } from "./DataTable";
import type { ColumnDef, DataTableProps, FilterDef, TableQuery } from "./types";

interface Client {
  id: string;
  name: string;
  status: "actif" | "inactif" | "attente";
  domain: string;
  created: LocalDate;
  priority: boolean;
  archived?: boolean;
}

const CLIENTS: Client[] = [
  {
    id: "1",
    name: "Cabinet Delmas",
    status: "actif",
    domain: "societes",
    created: asLocalDate("2026-12-16"),
    priority: true,
  },
  {
    id: "2",
    name: "Amélie Fournier",
    status: "actif",
    domain: "famille",
    created: asLocalDate("2026-12-15"),
    priority: false,
  },
  {
    id: "3",
    name: "Société Durand",
    status: "attente",
    domain: "commercial",
    created: asLocalDate("2026-12-12"),
    priority: false,
  },
  {
    id: "4",
    name: "Bertrand Lemoine",
    status: "inactif",
    domain: "travail",
    created: asLocalDate("2026-12-03"),
    priority: true,
  },
  {
    id: "5",
    name: "Éloïse Marchetti",
    status: "actif",
    domain: "commercial",
    created: asLocalDate("2026-11-28"),
    priority: false,
  },
  {
    id: "6",
    name: "Zoé Ancienne",
    status: "inactif",
    domain: "famille",
    created: asLocalDate("2025-01-10"),
    priority: false,
    archived: true,
  },
];

const COLUMNS: ColumnDef<Client>[] = [
  {
    id: "name",
    header: "nav.clients",
    cell: (c) => c.name,
    sortValue: (c) => c.name,
    searchValue: (c) => c.name,
    width: "minmax(12rem, 2fr)",
  },
  { id: "domain", header: "nav.dossiers", cell: (c) => c.domain, searchValue: (c) => c.domain },
  { id: "created", header: "nav.agenda", cell: (c) => c.created, sortValue: (c) => c.created, align: "end" },
];

const FILTERS: FilterDef<Client>[] = [
  {
    id: "status",
    label: "nav.prospects",
    kind: "select",
    options: [
      { value: "actif", label: "Actif", color: "pin" },
      { value: "attente", label: "En attente", color: "ocre" },
      { value: "inactif", label: "Inactif" },
    ],
    match: (c, values) => values.includes(c.status),
  },
  {
    id: "domain",
    label: "nav.societes",
    kind: "multi_select",
    options: [
      { value: "societes", label: "Droit des sociétés" },
      { value: "famille", label: "Droit de la famille" },
      { value: "commercial", label: "Droit commercial" },
      { value: "travail", label: "Droit du travail" },
    ],
    match: (c, values) => values.includes(c.domain),
  },
  {
    id: "created",
    label: "nav.temps",
    kind: "date_range",
    match: (c, from, to) => (from === null || c.created >= from) && (to === null || c.created <= to),
  },
  { id: "priority", label: "nav.personnes", kind: "boolean", match: (c, value) => c.priority === value },
];

let sorts: Record<string, TableSort> = {};
let writes: Record<string, TableSort>[] = [];

beforeEach(() => {
  sorts = {};
  writes = [];
  mockIPC((cmd, args) => {
    if (cmd === "main__settings_get") return { "ui.table_sorts": sorts };
    if (cmd === "main__settings_update") {
      sorts = (args as { value: Record<string, TableSort> }).value;
      writes.push(sorts);
      return null;
    }
    return null;
  });
  // jsdom has no layout: the grid is the scroll element TanStack Virtual measures (440 px = header + 9 rows).
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.getAttribute("role") === "grid" ? 440 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.getAttribute("role") === "grid" ? 1000 : 0;
  });
});
afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
});

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <SettingsCommandsProvider commands={MAIN_SETTINGS_COMMANDS}>{ui}</SettingsCommandsProvider>
    </QueryClientProvider>
  );
}

type Props = Partial<DataTableProps<Client>>;

function renderTable(props: Props = {}) {
  const user = userEvent.setup();
  const result = render(
    wrap(<DataTable<Client> rows={CLIENTS} getRowId={(c) => c.id} columns={COLUMNS} label="nav.clients" {...props} />),
  );
  return { user, ...result };
}

const grid = () => screen.getByRole("grid", { name: "Clients" });
const bodyRows = () => within(grid()).getAllByRole("row").slice(1);
const names = () => bodyRows().map((row) => row.querySelector("[data-cell-text]")?.textContent);
const search = () => screen.getByRole("textbox", { name: "Rechercher dans la liste" });
const status = () => screen.getAllByRole("status").at(-1);
/** French typography: a no-break space before « : » (accessible names keep it). */
const nb = (text: string) => text.replaceAll(" :", "\u00a0:");
const bulkBar = () => screen.getByRole("region", { name: "Actions sur la sélection" });

async function waitRows() {
  await waitFor(() => expect(bodyRows().length).toBeGreaterThan(0));
}

function Controlled() {
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set(["2"]));
  return (
    <DataTable<Client>
      rows={CLIENTS}
      getRowId={(c) => c.id}
      columns={COLUMNS}
      label="nav.clients"
      selectable
      selection={selection}
      onSelectionChange={setSelection}
    />
  );
}

function Server({ onQuery, rows = CLIENTS.slice(0, 3) }: { onQuery: (q: TableQuery) => void; rows?: Client[] }) {
  const [query, setQuery] = useState<TableQuery>({ sort: null, filters: {}, search: "", showArchived: false });
  return (
    <DataTable<Client>
      mode="server"
      rows={rows}
      getRowId={(c) => c.id}
      columns={[...COLUMNS, { id: "domain_sort", header: "nav.temps", cell: () => "", sortable: true }]}
      filters={FILTERS.map(({ match: _m, ...def }) => def) as FilterDef<Client>[]}
      label="nav.clients"
      isArchived={(c) => !!c.archived}
      selectable
      totalCount={42}
      query={query}
      onQueryChange={(q) => {
        setQuery(q);
        onQuery(q);
      }}
    />
  );
}

describe("DataTable: structure and roles", () => {
  it("is a named grid with a header row, aria-rowcount and one row per visible record", async () => {
    renderTable({ selectable: true });
    await waitRows();
    expect(grid()).toHaveAttribute("aria-rowcount", String(CLIENTS.length + 1));
    expect(grid()).toHaveAttribute("aria-multiselectable", "true");
    const header = within(grid()).getAllByRole("row")[0] as HTMLElement;
    expect(header).toHaveAttribute("aria-rowindex", "1");
    expect(within(header).getAllByRole("columnheader")).toHaveLength(4);
    expect(bodyRows()[0]).toHaveAttribute("aria-rowindex", "2");
    expect(bodyRows()[0]).toHaveAttribute("aria-selected", "false");
    expect(screen.getByText("6 résultats")).toBeInTheDocument();
  });

  it("has no axe violations at rest, with a selection, and with filters set", async () => {
    const { user, container } = renderTable({ selectable: true, filters: FILTERS, isArchived: (c) => !!c.archived });
    await waitRows();
    expect((await axe.run(container)).violations).toEqual([]);
    await user.click(within(bodyRows()[0] as HTMLElement).getByRole("checkbox"));
    expect((await axe.run(container)).violations).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Désélectionner" }));
    await user.click(screen.getByRole("button", { name: "Filtrer" }));
    await user.click(await screen.findByRole("radio", { name: "Actif" }));
    await user.keyboard("{Escape}");
    // The count is announced a moment after the filter: during a slow audit, that would be outside `act`.
    await waitFor(() => expect(status()).toHaveTextContent("3 sur 5 résultats"));
    expect((await axe.run(container)).violations).toEqual([]);
    // Three full axe runs: about 0.2 s alone, but over 5 s when `lefthook run check-all` runs cargo alongside.
  }, 20_000);

  it("a table that is not selectable has no checkbox column and ignores Espace and ⌘A", async () => {
    const { user } = renderTable();
    await waitRows();
    expect(grid()).not.toHaveAttribute("aria-multiselectable");
    expect(within(grid()).queryAllByRole("checkbox")).toHaveLength(0);
    act(() => (bodyRows()[0] as HTMLElement).focus());
    await user.keyboard(" {Meta>}a{/Meta}");
    expect(bodyRows()[0]).not.toHaveAttribute("aria-selected");
  });

  it("marks archived rows with a hidden prefix and a visible pill", async () => {
    const { user } = renderTable({ isArchived: (c) => !!c.archived });
    await waitRows();
    expect(names()).not.toContain("Zoé Ancienne");
    await user.click(screen.getByRole("switch", { name: "Afficher les archivés" }));
    const row = bodyRows().find((r) => r.textContent?.includes("Zoé")) as HTMLElement;
    expect(within(row).getAllByRole("gridcell")[0]).toHaveTextContent("Archivé : Zoé Ancienne");
    expect(within(row).getByText("Archivé")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("6 résultats")).toBeInTheDocument();
  });
});

describe("DataTable: sort", () => {
  it("cycles unsorted → asc → desc → default on a header button, with aria-sort and announcements", async () => {
    const { user } = renderTable();
    await waitRows();
    const header = () => screen.getAllByRole("columnheader").find((h) => h.textContent === "Clients") as HTMLElement;
    expect(header()).not.toHaveAttribute("aria-sort");
    await user.click(screen.getByRole("button", { name: "Clients" }));
    expect(header()).toHaveAttribute("aria-sort", "ascending");
    expect(names()[0]).toBe("Amélie Fournier");
    expect(status()).toHaveTextContent("Trié par Clients, ordre croissant");
    await user.click(screen.getByRole("button", { name: "Clients" }));
    expect(header()).toHaveAttribute("aria-sort", "descending");
    expect(names()[0]).toBe("Zoé Ancienne");
    expect(status()).toHaveTextContent("Trié par Clients, ordre décroissant");
    await user.click(screen.getByRole("button", { name: "Clients" }));
    expect(header()).not.toHaveAttribute("aria-sort");
    expect(names()[0]).toBe("Cabinet Delmas");
    expect(status()).toHaveTextContent("Tri par défaut rétabli");
  });

  it("a column without sortValue is plain text; `↩` on a header button sorts", async () => {
    const { user } = renderTable();
    await waitRows();
    expect(screen.queryByRole("button", { name: "Dossiers" })).toBeNull();
    screen.getByRole("button", { name: "Agenda" }).focus();
    await user.keyboard("{Enter}");
    expect(names()[0]).toBe("Zoé Ancienne");
  });

  it("persists the sort under its viewId and restores it on the next mount", async () => {
    const { user, unmount } = renderTable({ viewId: "clients" });
    await waitRows();
    await user.click(screen.getByRole("button", { name: "Agenda" }));
    await waitFor(() => expect(writes.at(-1)).toEqual({ clients: { column: "created", direction: "asc" } }));
    unmount();
    renderTable({ viewId: "clients" });
    await waitRows();
    expect(names()[0]).toBe("Zoé Ancienne");
    expect(screen.getAllByRole("columnheader").find((h) => h.textContent === "Agenda")).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
  });
});

describe("DataTable: quick search", () => {
  it("filters accent- and case-insensitively after a short pause, with the filtered count", async () => {
    const { user } = renderTable();
    await waitRows();
    await user.type(search(), "eloise");
    await waitFor(() => expect(names()).toEqual(["Éloïse Marchetti"]));
    expect(screen.getByText("1 sur 6 résultats")).toBeInTheDocument();
    await waitFor(() => expect(status()).toHaveTextContent("1 sur 6 résultats"));
  });

  it("the clear button empties the field; Échap clears, then a second Échap moves to the grid", async () => {
    const { user } = renderTable();
    await waitRows();
    await user.type(search(), "del");
    await user.click(screen.getByRole("button", { name: "Effacer la recherche" }));
    expect(search()).toHaveValue("");
    expect(search()).toHaveFocus();
    await user.type(search(), "del");
    await user.keyboard("{Escape}");
    expect(search()).toHaveValue("");
    expect(search()).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(bodyRows()[0]).toHaveFocus();
  });

  it("`↓` from the field moves to the first row; ⌘F comes back to the field", async () => {
    const { user } = renderTable();
    await waitRows();
    act(() => search().focus());
    await user.keyboard("{ArrowDown}");
    expect(bodyRows()[0]).toHaveFocus();
    act(() => void dispatchShortcut("filter", "keyboard"));
    expect(search()).toHaveFocus();
  });

  it("no result: « Effacer la recherche » clears it and focuses the field", async () => {
    const { user } = renderTable();
    await waitRows();
    await user.type(search(), "zzz");
    await screen.findByText("Aucun résultat");
    await user.click(screen.getAllByRole("button", { name: "Effacer la recherche" }).at(-1) as HTMLElement);
    await waitRows();
    expect(search()).toHaveValue("");
    expect(search()).toHaveFocus();
  });

  it("drops rows the search hides from the selection", async () => {
    const onSelectionChange = vi.fn();
    const { user } = renderTable({ selectable: true, onSelectionChange });
    await waitRows();
    await user.click(within(bodyRows()[0] as HTMLElement).getByRole("checkbox"));
    await user.click(within(bodyRows()[1] as HTMLElement).getByRole("checkbox"));
    expect(bulkBar()).toHaveTextContent("2 sélectionnés");
    // The bulk bar hides the search field: ⌘F clears the selection first, then focuses it.
    act(() => void dispatchShortcut("filter", "keyboard"));
    await waitFor(() => expect(search()).toHaveFocus());
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set());
  });
});

describe("DataTable: keyboard", () => {
  it("is one tab stop; arrows, Début/Fin and pages move the focused row without wrapping", async () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({
      ...(CLIENTS[0] as Client),
      id: `r${i}`,
      name: `Client ${i}`,
    }));
    const { user } = renderTable({ rows });
    await waitRows();
    const focused = () => (document.activeElement as HTMLElement).getAttribute("data-row-id");
    await user.tab(); // search
    await user.tab(); // sortable header: Clients
    await user.tab(); // sortable header: Agenda
    await user.tab();
    expect(focused()).toBe("r0");
    await user.keyboard("{ArrowUp}");
    expect(focused()).toBe("r0");
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(focused()).toBe("r2");
    await user.keyboard("{PageDown}");
    // 440 px − 36 px header = 9 rows of 44 px, minus one.
    expect(focused()).toBe("r10");
    await user.keyboard("{PageUp}");
    expect(focused()).toBe("r2");
    await user.keyboard("{End}");
    expect(focused()).toBe("r39");
    expect(document.activeElement).toHaveAttribute("aria-rowindex", "41");
    await user.keyboard("{ArrowDown}");
    expect(focused()).toBe("r39");
    await user.keyboard("{Home}");
    expect(focused()).toBe("r0");
    await user.tab();
    expect(focused()).toBeNull();
  });

  it("↩ opens the focused row; a click opens it once; a click on a control inside a cell does not", async () => {
    const onOpenRow = vi.fn();
    const onAction = vi.fn();
    const columns: ColumnDef<Client>[] = [
      ...COLUMNS,
      {
        id: "actions",
        header: "confirm.cancel",
        cell: (c) => (
          <button type="button" onClick={() => onAction(c.id)}>
            {c.name}
          </button>
        ),
      },
    ];
    const { user } = renderTable({ onOpenRow, columns });
    await waitRows();
    act(() => (bodyRows()[1] as HTMLElement).focus());
    await user.keyboard("{Enter}");
    expect(onOpenRow).toHaveBeenLastCalledWith(CLIENTS[1]);
    await user.click(within(bodyRows()[2] as HTMLElement).getByText("Société Durand", { selector: "span" }));
    expect(onOpenRow).toHaveBeenCalledTimes(2);
    expect(onOpenRow).toHaveBeenLastCalledWith(CLIENTS[2]);
    await user.click(within(bodyRows()[0] as HTMLElement).getByRole("button", { name: "Cabinet Delmas" }));
    expect(onAction).toHaveBeenCalledWith("1");
    expect(onOpenRow).toHaveBeenCalledTimes(2);
  });

  it("`→` enters a row's controls, `←` and `Échap` come back; controls of other rows are not tabbable", async () => {
    const columns: ColumnDef<Client>[] = [
      ...COLUMNS,
      { id: "actions", header: "confirm.cancel", cell: (c) => <button type="button">{`Ouvrir ${c.id}`}</button> },
    ];
    const { user } = renderTable({ columns });
    await waitRows();
    const row = bodyRows()[0] as HTMLElement;
    act(() => row.focus());
    expect(screen.getByRole("button", { name: "Ouvrir 1" })).not.toHaveAttribute("tabindex");
    expect(screen.getByRole("button", { name: "Ouvrir 2" })).toHaveAttribute("tabindex", "-1");
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "Ouvrir 1" })).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(row).toHaveFocus();
    await user.keyboard("{ArrowRight}{Escape}");
    expect(row).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: "Ouvrir 1" })).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("button", { name: "Ouvrir 2" })).not.toHaveAttribute("tabindex");
  });

  it("a custom control with its own `tabindex=0` gets it back when its row is the focused one again", async () => {
    const columns: ColumnDef<Client>[] = [
      ...COLUMNS,
      {
        id: "actions",
        header: "confirm.cancel",
        // biome-ignore lint/a11y/useSemanticElements: the point is a non-native control carrying its own tabindex.
        cell: (c) => <span role="button" tabIndex={0}>{`Ouvrir ${c.id}`}</span>,
      },
    ];
    const { user } = renderTable({ columns });
    await waitRows();
    const row = bodyRows()[0] as HTMLElement;
    act(() => row.focus());
    const first = screen.getByRole("button", { name: "Ouvrir 1" });
    expect(first).toHaveAttribute("tabindex", "0");
    await user.keyboard("{ArrowDown}");
    expect(first).toHaveAttribute("tabindex", "-1");
    await user.keyboard("{ArrowUp}");
    expect(first).toHaveAttribute("tabindex", "0");
  });

  it("Espace toggles, ⇧↓/⇧↑ extend from the anchor, ⌘A selects all visible, Échap clears", async () => {
    const onSelectionChange = vi.fn();
    const { user } = renderTable({ selectable: true, onSelectionChange });
    await waitRows();
    act(() => (bodyRows()[1] as HTMLElement).focus());
    await user.keyboard(" ");
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set(["2"]));
    expect(bodyRows()[1]).toHaveAttribute("aria-selected", "true");
    expect(status()).toHaveTextContent("1 sélectionné");
    await user.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}");
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set(["2", "3", "4"]));
    await user.keyboard("{Shift>}{ArrowUp}{/Shift}");
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set(["2", "3"]));
    await user.keyboard("{Meta>}a{/Meta}");
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set(["1", "2", "3", "4", "5", "6"]));
    expect(screen.getByRole("region", { name: "Actions sur la sélection" })).toHaveTextContent("6 sélectionnés");
    await user.keyboard("{Escape}");
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set());
    expect(status()).toHaveTextContent("Sélection effacée");
    expect(screen.queryByRole("region", { name: "Actions sur la sélection" })).toBeNull();
  });
});

describe("DataTable: selection by pointer and the bulk bar", () => {
  it("checkbox click toggles, ⇧-click selects a range, ⌘-click on a row toggles without opening", async () => {
    const onOpenRow = vi.fn();
    const { user } = renderTable({ selectable: true, onOpenRow });
    await waitRows();
    const check = (i: number) => within(bodyRows()[i] as HTMLElement).getByRole("checkbox");
    expect(check(0)).toHaveAccessibleName("Sélectionner Cabinet Delmas");
    await user.click(check(0));
    await user.keyboard("{Shift>}");
    await user.click(check(2));
    await user.keyboard("{/Shift}");
    expect(bodyRows().map((r) => r.getAttribute("aria-selected"))).toEqual([
      "true",
      "true",
      "true",
      "false",
      "false",
      "false",
    ]);
    await user.keyboard("{Meta>}");
    await user.click(bodyRows()[4] as HTMLElement);
    await user.keyboard("{/Meta}");
    expect(bodyRows()[4]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Shift>}");
    await user.click(bodyRows()[5] as HTMLElement);
    await user.keyboard("{/Shift}");
    expect(bodyRows()[5]).toHaveAttribute("aria-selected", "true");
    expect(onOpenRow).not.toHaveBeenCalled();
  });

  it("the header checkbox is tri-state: some → all, all → none", async () => {
    const { user } = renderTable({ selectable: true });
    await waitRows();
    const header = () => screen.getByRole("checkbox", { name: /Tout (dé)?sélectionner/ });
    expect(header()).toHaveAttribute("aria-checked", "false");
    await user.click(within(bodyRows()[0] as HTMLElement).getByRole("checkbox"));
    expect(header()).toHaveAttribute("aria-checked", "mixed");
    await user.click(header());
    expect(header()).toHaveAttribute("aria-checked", "true");
    expect(header()).toHaveAccessibleName("Tout désélectionner");
    await user.click(header());
    expect(header()).toHaveAttribute("aria-checked", "false");
  });

  it("the bulk bar replaces the toolbar, gives the page the ids, and « Désélectionner » returns to the row", async () => {
    const bulkActions = vi.fn((ids: ReadonlySet<string>) => <button type="button">{`Archiver ${ids.size}`}</button>);
    const { user } = renderTable({ selectable: true, bulkActions });
    await waitRows();
    await user.click(within(bodyRows()[3] as HTMLElement).getByRole("checkbox"));
    expect(screen.queryByRole("textbox", { name: "Rechercher dans la liste" })).toBeNull();
    expect(screen.getByRole("button", { name: "Archiver 1" })).toBeInTheDocument();
    expect(bulkActions).toHaveBeenLastCalledWith(new Set(["4"]));
    await user.click(screen.getByRole("button", { name: "Désélectionner" }));
    expect(search()).toBeInTheDocument();
    expect(bodyRows()[3]).toHaveFocus();
  });

  it("uses a controlled selection", async () => {
    const user = userEvent.setup();
    render(wrap(<Controlled />));
    await waitRows();
    expect(bodyRows()[1]).toHaveAttribute("aria-selected", "true");
    await user.click(within(bodyRows()[1] as HTMLElement).getByRole("checkbox"));
    expect(bodyRows()[1]).toHaveAttribute("aria-selected", "false");
  });
});

describe("DataTable: filters", () => {
  it("select, multi-select, date range and boolean apply at once, with chips and the count pill", async () => {
    const { user } = renderTable({ filters: FILTERS });
    await waitRows();
    await user.click(screen.getByRole("button", { name: "Filtrer" }));
    const popover = await screen.findByRole("dialog", { name: "Filtres" });
    expect(within(popover).getByRole("button", { name: "Tout effacer" })).toBeDisabled();
    await user.click(within(popover).getByRole("radio", { name: "Actif" }));
    expect(names()).toEqual(["Cabinet Delmas", "Amélie Fournier", "Éloïse Marchetti"]);
    await user.click(within(popover).getByRole("checkbox", { name: "Droit de la famille" }));
    await user.click(within(popover).getByRole("checkbox", { name: "Droit commercial" }));
    expect(names()).toEqual(["Amélie Fournier", "Éloïse Marchetti"]);
    await user.click(within(popover).getByRole("radio", { name: "Non" }));
    expect(names()).toEqual(["Amélie Fournier", "Éloïse Marchetti"]);
    await user.type(within(popover).getByRole("textbox", { name: "Du" }), "01/12/2026");
    await user.tab();
    expect(names()).toEqual(["Amélie Fournier"]);
    expect(screen.getByRole("button", { name: "Filtrer, 4 filtres actifs" })).toBeInTheDocument();
    expect(screen.getByText("1 sur 6 résultats")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Filtres" })).toBeNull();
    expect(screen.getByRole("group", { name: nb("Prospects : Actif") })).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: nb("Sociétés : Droit de la famille, Droit commercial") }),
    ).toBeInTheDocument();
    expect(screen.getByRole("group", { name: nb("Temps : depuis le 01/12/2026") })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: nb("Personnes : Non") })).toBeInTheDocument();
  });

  it("a removed chip returns focus to « Filtrer »; « Tout effacer » clears every filter but not the search", async () => {
    const { user } = renderTable({ filters: FILTERS });
    await waitRows();
    await user.click(screen.getByRole("button", { name: "Filtrer" }));
    const popover = await screen.findByRole("dialog", { name: "Filtres" });
    await user.click(within(popover).getByRole("radio", { name: "Oui" }));
    await user.click(within(popover).getByRole("radio", { name: "Actif" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Retirer le filtre Personnes" }));
    expect(screen.getByRole("button", { name: /^Filtrer/ })).toHaveFocus();
    expect(screen.queryByRole("group", { name: /Personnes/ })).toBeNull();
    await user.type(search(), "del");
    await user.click(screen.getByRole("button", { name: /^Filtrer/ }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("radio", { name: "Oui" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Tout effacer" }));
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.getByRole("button", { name: "Filtrer" })).toHaveFocus();
    expect(search()).toHaveValue("del");
  });

  it("more than two values read « +n » on the chip, all of them in its name", async () => {
    const { user } = renderTable({ filters: FILTERS });
    await waitRows();
    await user.click(screen.getByRole("button", { name: "Filtrer" }));
    const popover = await screen.findByRole("dialog");
    for (const name of ["Droit des sociétés", "Droit de la famille", "Droit commercial", "Droit du travail"])
      await user.click(within(popover).getByRole("checkbox", { name }));
    await user.click(within(popover).getByRole("checkbox", { name: "Droit du travail" }));
    await user.keyboard("{Escape}");
    const chip = screen.getByRole("group", {
      name: nb("Sociétés : Droit des sociétés, Droit de la famille, Droit commercial"),
    });
    expect(within(chip).getAllByRole("button")[0]).toHaveTextContent(
      "Sociétés : Droit des sociétés, Droit de la famille +1",
    );
  });

  it("a chip's body reopens the popover on its section; « Effacer » clears one section", async () => {
    const { user } = renderTable({ filters: FILTERS });
    await waitRows();
    await user.click(screen.getByRole("button", { name: "Filtrer" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("radio", { name: "Oui" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /^Personnes\u00a0: Oui/ }));
    const popover = await screen.findByRole("dialog");
    await waitFor(() => expect(within(popover).getByRole("radio", { name: "Oui" })).toHaveFocus());
    await user.click(within(popover).getByRole("button", { name: "Effacer" }));
    expect(screen.queryByRole("group", { name: /Personnes/ })).toBeNull();
  });

  it("date range: quick ranges, open end, parse errors and inverted ranges", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 18, 10));
    const { user } = renderTable({ filters: FILTERS });
    await waitRows();
    await user.click(screen.getByRole("button", { name: "Filtrer" }));
    const popover = await screen.findByRole("dialog");
    await user.click(within(popover).getByRole("button", { name: "7 derniers jours" }));
    expect(within(popover).getByRole("textbox", { name: "Du" })).toHaveValue("12/12/2026");
    expect(within(popover).getByRole("textbox", { name: "Au" })).toHaveValue("18/12/2026");
    expect(names()).toEqual(["Cabinet Delmas", "Amélie Fournier", "Société Durand"]);
    await user.click(within(popover).getByRole("button", { name: "Ce mois-ci" }));
    expect(within(popover).getByRole("textbox", { name: "Au" })).toHaveValue("31/12/2026");
    const to = within(popover).getByRole("textbox", { name: "Au" });
    await user.clear(to);
    await user.type(to, "31/02/2026");
    await user.tab();
    expect(to).toHaveAccessibleDescription("Cette date n’existe pas.");
    await user.clear(to);
    await user.type(to, "01/11/2026");
    await user.tab();
    expect(within(popover).getByRole("alert")).toHaveTextContent("La date de début doit précéder la date de fin.");
    // Not applied while inverted.
    expect(names()).toHaveLength(6);
    await user.clear(within(popover).getByRole("textbox", { name: "Du" }));
    await user.tab();
    expect(screen.getByRole("group", { name: nb("Temps : jusqu’au 01/11/2026") })).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("no result with filters: « Effacer les filtres » clears filters and search", async () => {
    const { user } = renderTable({ filters: FILTERS });
    await waitRows();
    await user.type(search(), "cabinet");
    await user.click(screen.getByRole("button", { name: "Filtrer" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("radio", { name: "Inactif" }));
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "Effacer les filtres" }));
    await waitRows();
    expect(names()).toHaveLength(6);
    expect(search()).toHaveValue("");
  });
});

describe("DataTable: body states", () => {
  it("loading: skeleton rows, busy grid, dimmed toolbar, header not sortable, announced", async () => {
    renderTable({ status: "loading", filters: FILTERS });
    expect(grid()).toHaveAttribute("aria-busy", "true");
    expect(grid().querySelectorAll("[data-skeleton]")).toHaveLength(10);
    expect(screen.getByRole("button", { name: "Clients" })).toHaveAttribute("aria-disabled", "true");
    expect(search()).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Filtrer" })).toHaveAttribute("aria-disabled", "true");
    expect(status()).toHaveTextContent("Chargement…");
  });

  it("a filter popover open when the table starts loading still closes on Échap", async () => {
    const { user, rerender } = renderTable({ filters: FILTERS });
    await user.click(screen.getByRole("button", { name: "Filtrer" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    rerender(
      wrap(
        <DataTable<Client>
          rows={CLIENTS}
          getRowId={(c) => c.id}
          columns={COLUMNS}
          label="nav.clients"
          filters={FILTERS}
          status="loading"
        />,
      ),
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("error: alert with detail and « Réessayer »", async () => {
    const onRetry = vi.fn();
    const { user } = renderTable({ status: "error", onRetry, errorDetail: "Le service ne répond pas." });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Impossible de charger la liste");
    expect(alert).toHaveTextContent("Le service ne répond pas.");
    await user.click(within(alert).getByRole("button", { name: "Réessayer" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("no data at all: only the page's empty node; without one, « Aucun élément » under the header", async () => {
    const { unmount } = renderTable({ rows: [], empty: <p>Aucun client</p> });
    await screen.findByText("Aucun client");
    expect(screen.queryByRole("grid")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    unmount();
    renderTable({ rows: [] });
    await screen.findByText("Aucun élément");
    expect(grid()).toBeInTheDocument();
  });

  it("everything archived: « Aucun élément actif » and a button that shows them", async () => {
    const rows = CLIENTS.map((c) => ({ ...c, archived: true }));
    const { user } = renderTable({ rows, isArchived: (c) => !!c.archived });
    await screen.findByText("Aucun élément actif");
    await user.click(screen.getByRole("button", { name: "Afficher les archivés" }));
    await waitRows();
    expect(screen.getByRole("switch", { name: "Afficher les archivés" })).toBeChecked();
  });
});

describe("DataTable: server mode", () => {
  it("reports search (debounced), sort, filters and the archived switch; shows rows as given", async () => {
    const onQuery = vi.fn();
    const user = userEvent.setup();
    render(wrap(<Server onQuery={onQuery} />));
    await waitRows();
    expect(screen.getByText("3 résultats")).toBeInTheDocument();
    await user.type(search(), "abc");
    await waitFor(() => expect(onQuery).toHaveBeenLastCalledWith(expect.objectContaining({ search: "abc" })));
    expect(onQuery.mock.calls.filter(([q]) => q.search !== "")).toHaveLength(1);
    expect(screen.getByText("3 sur 42 résultats")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Temps" }));
    expect(onQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: { column: "domain_sort", direction: "asc" } }),
    );
    expect(names()).toEqual(["Cabinet Delmas", "Amélie Fournier", "Société Durand"]);
    await user.click(screen.getByRole("switch", { name: "Afficher les archivés" }));
    expect(onQuery).toHaveBeenLastCalledWith(expect.objectContaining({ showArchived: true }));
    await user.click(screen.getByRole("button", { name: "Filtrer" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("radio", { name: "Oui" }));
    expect(onQuery).toHaveBeenLastCalledWith(expect.objectContaining({ filters: { priority: true } }));
  });

  it("drops selected ids the new rows no longer contain", async () => {
    const user = userEvent.setup();
    const { rerender } = render(wrap(<Server onQuery={() => {}} />));
    await waitRows();
    await user.click(within(bodyRows()[0] as HTMLElement).getByRole("checkbox"));
    await user.click(within(bodyRows()[1] as HTMLElement).getByRole("checkbox"));
    expect(bulkBar()).toHaveTextContent("2 sélectionnés");
    rerender(wrap(<Server onQuery={() => {}} rows={CLIENTS.slice(1, 3)} />));
    await waitFor(() => expect(bulkBar()).toHaveTextContent("1 sélectionné"));
  });
});

describe("DataTable: truncated cells", () => {
  function overflow(text: string) {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-cell-text") && (this.textContent ?? "").includes(text) ? 500 : 0;
    });
  }

  it("hovering an overflowing cell shows its full text after a pause; a fitting one shows nothing", async () => {
    overflow("Cabinet");
    const { user } = renderTable();
    await waitRows();
    await user.hover(within(bodyRows()[1] as HTMLElement).getByText("Amélie Fournier"));
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(screen.queryByRole("tooltip")).toBeNull();
    await user.hover(within(bodyRows()[0] as HTMLElement).getByText("Cabinet Delmas"));
    expect(await screen.findByRole("tooltip", {}, { timeout: 1500 })).toHaveTextContent("Cabinet Delmas");
    await user.unhover(grid());
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("a focused row with several truncated cells lists « Colonne : texte »; an arrow key closes it", async () => {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-cell-text") ? 500 : 0;
    });
    const { user } = renderTable();
    await waitRows();
    act(() => (bodyRows()[0] as HTMLElement).focus());
    const tooltip = await screen.findByRole("tooltip", {}, { timeout: 1500 });
    expect(tooltip).toHaveTextContent("Clients : Cabinet Delmas");
    expect(tooltip).toHaveTextContent("Dossiers : societes");
    await user.keyboard("{ArrowDown}");
    expect(screen.queryByRole("tooltip", { name: /Cabinet/ })).toBeNull();
  });
});

function Removing() {
  const [rows, setRows] = useState(CLIENTS);
  return (
    <DataTable<Client>
      rows={rows}
      getRowId={(c) => c.id}
      columns={COLUMNS}
      label="nav.clients"
      selectable
      bulkActions={(ids) => (
        <button type="button" onClick={() => setRows((all) => all.filter((c) => !ids.has(c.id)))}>
          Supprimer
        </button>
      )}
    />
  );
}

describe("DataTable: focus is never dropped (review fixes)", () => {
  it("`↓` from the search reaches the row that is already active; a no-op arrow does not steal focus later", async () => {
    const { user } = renderTable();
    await waitRows();
    act(() => (bodyRows()[0] as HTMLElement).focus());
    await user.keyboard("{ArrowUp}{Home}");
    act(() => search().focus());
    await user.keyboard("{ArrowDown}");
    expect(bodyRows()[0]).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    act(() => search().focus());
    await user.type(search(), "del");
    await waitFor(() => expect(names()).toEqual(["Cabinet Delmas"]));
    expect(search()).toHaveFocus();
  });

  it("a reload keeps a focused header button and gives a focused row its focus back", async () => {
    const props = { rows: CLIENTS, getRowId: (c: Client) => c.id, columns: COLUMNS, label: "nav.clients" as const };
    const user = userEvent.setup();
    const { rerender } = render(wrap(<DataTable<Client> {...props} />));
    await waitRows();
    const sortButton = screen.getByRole("button", { name: "Clients" });
    sortButton.focus();
    rerender(wrap(<DataTable<Client> {...props} status="loading" />));
    expect(sortButton).toHaveFocus();
    await user.click(sortButton);
    expect(sortButton.closest("[role=columnheader]")).not.toHaveAttribute("aria-sort");
    rerender(wrap(<DataTable<Client> {...props} />));
    act(() => (bodyRows()[2] as HTMLElement).focus());
    rerender(wrap(<DataTable<Client> {...props} status="loading" />));
    expect(document.activeElement).toBe(document.body);
    rerender(wrap(<DataTable<Client> {...props} />));
    await waitFor(() => expect(bodyRows()[2]).toHaveFocus());
  });

  it("the search field being typed in stays editable while the table reloads", async () => {
    const props = { rows: CLIENTS, getRowId: (c: Client) => c.id, columns: COLUMNS, label: "nav.clients" as const };
    const user = userEvent.setup();
    const { rerender } = render(wrap(<DataTable<Client> {...props} />));
    await waitRows();
    await user.click(search());
    rerender(wrap(<DataTable<Client> {...props} status="loading" />));
    await user.keyboard("dur");
    expect(search()).toHaveValue("dur");
    expect(search()).not.toHaveAttribute("readonly");
  });

  it("after a bulk action removes the selected rows, focus goes to the grid", async () => {
    const user = userEvent.setup();
    render(wrap(<Removing />));
    await waitRows();
    await user.click(within(bodyRows()[1] as HTMLElement).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(document.activeElement).toHaveAttribute("role", "row"));
    expect(names()).toHaveLength(5);
  });

  it("server mode with archived rows hidden: an empty page keeps the archived switch instead of the empty state", async () => {
    renderTable({
      mode: "server",
      rows: [],
      isArchived: (c) => !!c.archived,
      query: { sort: null, filters: {}, search: "", showArchived: false },
      onQueryChange: () => {},
      empty: <p>Aucun client</p>,
    });
    await screen.findByText("Aucun élément");
    expect(screen.queryByText("Aucun client")).toBeNull();
    expect(screen.getByRole("switch", { name: "Afficher les archivés" })).toBeInTheDocument();
  });

  it("a date typed in the filter applies when the popover closes with Échap", async () => {
    const { user } = renderTable({ filters: FILTERS });
    await waitRows();
    await user.click(screen.getByRole("button", { name: "Filtrer" }));
    const popover = await screen.findByRole("dialog");
    await user.type(within(popover).getByRole("textbox", { name: "Du" }), "01/12/2026");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("group", { name: nb("Temps : depuis le 01/12/2026") })).toBeInTheDocument();
  });
});

const ARCHIVED = (c: Client) => !!c.archived;
const FEMININE = { one: "nav.personnes", other: "nav.personnes", gender: "feminine" } as const;

describe("DataTable: noun gender, summaries, narrow tables and counts", () => {
  it("agrees the archived badge and its hidden prefix with a feminine noun", async () => {
    const { user } = renderTable({ isArchived: ARCHIVED, itemNoun: FEMININE });
    await waitRows();
    await user.click(screen.getByRole("switch", { name: "Afficher les archivés" }));
    const row = bodyRows().find((r) => r.textContent?.includes("Zoé")) as HTMLElement;
    expect(within(row).getAllByRole("gridcell")[0]).toHaveTextContent("Archivée : Zoé Ancienne");
    expect(within(row).getByText("Archivée")).toHaveAttribute("aria-hidden", "true");
  });

  const summary: ColumnDef<Client> = {
    id: "companies",
    header: "nav.societes",
    cell: (c) => `${c.name} SA, +1`,
    fullText: (c) => (c.id === "2" ? null : [`${c.name} SA`, `${c.name} SCI`]),
  };

  it("reads every name of a summary cell and lists them one per line on hover, truncated or not", async () => {
    const { user } = renderTable({ columns: [...COLUMNS, summary] });
    await waitRows();
    const first = bodyRows()[0] as HTMLElement;
    const cell = within(first).getAllByRole("gridcell")[3] as HTMLElement;
    const shown = within(cell).getByText("Cabinet Delmas SA, +1");
    expect(shown).toHaveAttribute("aria-hidden", "true");
    expect(within(cell).getByText("Cabinet Delmas SA, Cabinet Delmas SCI")).toHaveClass("sr-only");
    await user.hover(shown);
    const tooltip = await screen.findByRole("tooltip", {}, { timeout: 1500 });
    expect([...tooltip.children].map((line) => line.textContent)).toEqual(["Cabinet Delmas SA", "Cabinet Delmas SCI"]);
    // A cell that says it all stays readable and has no tooltip of its own.
    const second = within(bodyRows()[1] as HTMLElement).getByText("Amélie Fournier SA, +1");
    expect(second).not.toHaveAttribute("aria-hidden");
  });

  it("puts a tooltip that does not fit under its cell above it", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(60);
    const rect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute("role") === "tooltip") return { ...rect.call(this), bottom: window.innerHeight + 40 };
      return this.hasAttribute("data-cell-text") ? { ...rect.call(this), top: 700, bottom: 720 } : rect.call(this);
    });
    const { user } = renderTable({ columns: [...COLUMNS, summary] });
    await waitRows();
    await user.hover(within(bodyRows()[0] as HTMLElement).getByText("Cabinet Delmas SA, +1"));
    const tooltip = await screen.findByRole("tooltip", {}, { timeout: 1500 });
    expect(tooltip.style.top).toBe("636px");
  });

  it("lists them on row focus too, and in one line beside another truncated cell", async () => {
    renderTable({ columns: [...COLUMNS, summary] });
    await waitRows();
    act(() => (bodyRows()[0] as HTMLElement).focus());
    let tooltip = await screen.findByRole("tooltip", {}, { timeout: 1500 });
    expect(tooltip.children).toHaveLength(2);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.textContent === "societes" ? 500 : 0;
    });
    act(() => (bodyRows()[1] as HTMLElement).focus());
    act(() => (bodyRows()[0] as HTMLElement).focus());
    tooltip = await screen.findByText("Sociétés : Cabinet Delmas SA, Cabinet Delmas SCI", {}, { timeout: 1500 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("Dossiers : societes");
  });

  it.each([
    [799, false],
    [800, true],
  ])("at %i px wide, a column that needs 50 rem shows: %s", async (width, visible) => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("role") === "grid" ? width : 0;
    });
    const columns = COLUMNS.map((c) => (c.id === "created" ? { ...c, hideBelow: 50 } : c));
    renderTable({ columns, defaultSort: { column: "created", direction: "asc" } });
    await waitRows();
    expect(screen.queryByRole("columnheader", { name: "Agenda" }) !== null).toBe(visible);
    expect(grid()).toHaveAttribute("aria-colcount", visible ? "3" : "2");
    // Sorted by the dropped column all the same.
    expect(names()[0]).toBe("Zoé Ancienne");
  });

  it("groups the digits of the count and limits the search to 200 characters", async () => {
    const rows = Array.from({ length: 3000 }, (_, i) => ({ ...(CLIENTS[0] as Client), id: String(i) }));
    renderTable({ rows });
    await waitRows();
    expect(screen.getByText(/^3\s000 résultats$/)).toBeInTheDocument();
    expect(search()).toHaveAttribute("maxlength", "200");
  });
});

describe("DataTable: empty and only archived, from the counts", () => {
  const server = (counts: { totalCount?: number; archivedCount?: number }, showArchived = false) =>
    renderTable({
      mode: "server",
      rows: [],
      isArchived: ARCHIVED,
      query: { sort: null, filters: {}, search: "", showArchived },
      onQueryChange: () => {},
      empty: <p>Aucun client</p>,
      ...counts,
    });

  it("no record at all: the empty state", async () => {
    server({ totalCount: 0, archivedCount: 0 });
    expect(await screen.findByText("Aucun client")).toBeInTheDocument();
    expect(screen.queryByRole("grid")).toBeNull();
  });

  it("only archived records, switch off: says so and offers to show them", async () => {
    server({ totalCount: 0, archivedCount: 4 });
    expect(await screen.findByText("Aucun élément actif")).toBeInTheDocument();
    expect(screen.queryByText("Aucun client")).toBeNull();
    expect(screen.getByRole("button", { name: "Afficher les archivés" })).toBeInTheDocument();
  });

  it("counts not read yet: neither", async () => {
    server({ totalCount: 0 });
    expect(await screen.findByText("Aucun élément")).toBeInTheDocument();
    expect(screen.queryByText("Aucun client")).toBeNull();
  });
});
