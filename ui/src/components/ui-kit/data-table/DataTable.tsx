import { CircleAlert } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useShortcutHandler } from "@/app/shortcuts";
import { Button } from "@/components/ui/button";
import { type MessageKey, t, tn } from "@/i18n";
import { SECONDARY_BUTTON } from "../buttons";
import { BulkActionBar } from "./BulkActionBar";
import { FilterChips, FilterPopover } from "./filters";
import { isFilterActive, nextSort, sameSort } from "./model";
import { type GridApi, TableGrid } from "./TableGrid";
import { TableToolbar } from "./TableToolbar";
import type { ColumnDef, DataTableProps, FilterValue } from "./types";
import { useDataTableModel } from "./useDataTableModel";

/** Quick search reports after this pause: the client filters at once, the server is queried a little later. */
export const SEARCH_DEBOUNCE_MS = { client: 150, server: 250 } as const;
/** The result count is announced once the user stops changing the query (kit-ux.md §1.1). */
export const COUNT_ANNOUNCE_MS = 400;

const NO_FILTERS: readonly never[] = [];
const plural = new Intl.PluralRules("fr-FR");

function CompactBlock({
  icon,
  title,
  text,
  action,
  alert = false,
}: {
  icon?: ReactNode;
  title: string;
  text?: string | undefined;
  action?: { label: string; onClick: () => void } | undefined;
  alert?: boolean;
}) {
  return (
    <div
      role={alert ? "alert" : undefined}
      className="flex flex-1 flex-col items-center justify-center gap-1 px-6 py-10 text-center"
    >
      {icon}
      <p className="titre-carte">{title}</p>
      {text && <p className="corps max-w-112 text-muted-foreground">{text}</p>}
      {action && (
        <Button variant="outline" size="sm" className={`mt-3 ${SECONDARY_BUTTON}`} onClick={action.onClick}>
          {action.label}
        </Button>
      )}
    </div>
  );
}

/**
 * The list of every Harvey screen (spec decisions 3, 4, 6, 14; kit-ux.md §1): toolbar (search, filters, archived
 * switch, count) or bulk bar, filter chips, then a virtual `role="grid"`. Client mode sorts, filters and searches
 * itself; server mode reports each change through `onQueryChange`.
 */
export function DataTable<T>(props: DataTableProps<T>) {
  const {
    rows,
    getRowId,
    columns,
    filters = NO_FILTERS,
    mode = "client",
    defaultSort = null,
    isArchived,
    onOpenRow,
    selectable = false,
    bulkActions,
    status = "ready",
    onRetry,
    empty,
    label,
    searchPlaceholder = "table.search.placeholder",
    itemNoun,
    totalCount,
    errorDetail,
  } = props;
  const model = useDataTableModel(props);
  const { query, patch, sortReady, visibleRows, selection } = model;

  const searchRef = useRef<HTMLInputElement>(null);
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const gridApi = useRef<GridApi | null>(null);
  const [announcement, setAnnouncement] = useState("");

  // ---- Announcements ------------------------------------------------------------------------------------------

  const [countTick, setCountTick] = useState(0);
  const userChanged = useCallback(() => setCountTick((tick) => tick + 1), []);

  // ---- Quick search (debounced) -------------------------------------------------------------------------------

  const [searchText, setSearchText] = useState(query.search);
  const sentSearch = useRef(query.search);
  useEffect(() => {
    if (query.search === sentSearch.current) return;
    sentSearch.current = query.search;
    setSearchText(query.search);
  }, [query.search]);
  const commitSearch = (text: string) => {
    sentSearch.current = text;
    userChanged();
    patch({ search: text });
  };
  const commitSearchRef = useRef(commitSearch);
  commitSearchRef.current = commitSearch;
  useEffect(() => {
    if (searchText === sentSearch.current) return;
    const handle = setTimeout(() => commitSearchRef.current(searchText), SEARCH_DEBOUNCE_MS[mode]);
    return () => clearTimeout(handle);
  }, [searchText, mode]);
  const onSearch = (text: string) => {
    setSearchText(text);
    if (text === "") commitSearch("");
  };

  // ---- Derived state ------------------------------------------------------------------------------------------

  const searchActive = query.search.trim() !== "";
  const filtersActive = filters.some((def) => isFilterActive(query.filters[def.id]));
  const ready = status === "ready";
  const nounFor = (n: number) => {
    const form = plural.select(n) === "one" ? "one" : "other";
    return t(itemNoun ? itemNoun[form] : (`table.count.noun.${form}` as MessageKey));
  };
  const shown = visibleRows.length;
  const total = mode === "client" ? rows.filter((row) => query.showArchived || !isArchived?.(row)).length : totalCount;
  const count = !ready
    ? ""
    : (searchActive || filtersActive) && total !== undefined
      ? t("table.count.filtered", { count: shown, total, noun: nounFor(total) })
      : t("table.count", { count: shown, noun: nounFor(shown) });

  useEffect(() => {
    if (countTick === 0) return;
    const handle = setTimeout(() => setAnnouncement(count), COUNT_ANNOUNCE_MS);
    return () => clearTimeout(handle);
  }, [countTick, count]);

  useEffect(() => {
    if (status === "loading") setAnnouncement(t("table.loading"));
  }, [status]);

  // ---- Actions ------------------------------------------------------------------------------------------------

  const changeSelection = (ids: ReadonlySet<string>) => {
    model.setSelection(ids);
    setAnnouncement(ids.size > 0 ? tn("table.selected", ids.size) : t("table.selected.cleared"));
  };

  const onSort = (columnId: string) => {
    const next = nextSort(query.sort, columnId, defaultSort);
    model.setSort(next);
    const column = columns.find((c) => c.id === next?.column);
    setAnnouncement(
      next === null || column === undefined || sameSort(next, defaultSort)
        ? t("table.sort.default")
        : t(next.direction === "asc" ? "table.sort.asc" : "table.sort.desc", { column: t(column.header) }),
    );
  };

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [focusSection, setFocusSection] = useState<string | null>(null);
  const setFilter = (id: string, value: FilterValue | undefined) => {
    const { [id]: _old, ...others } = query.filters;
    userChanged();
    patch({ filters: value === undefined ? others : { ...others, [id]: value } });
  };
  const clearFilters = () => {
    userChanged();
    patch({ filters: {} });
  };

  const focusSearch = () => {
    searchRef.current?.focus();
    searchRef.current?.select();
  };

  // ⌘F (usePageFilter's chord): the bulk bar hides the field, so a selection is cleared first (kit-ux.md §1.5).
  const pendingSearchFocus = useRef(false);
  useShortcutHandler(
    "filter",
    () => {
      if (selection.size > 0) {
        pendingSearchFocus.current = true;
        changeSelection(new Set());
      } else focusSearch();
    },
    "page",
  );
  const bulk = selectable && selection.size > 0;
  useEffect(() => {
    if (bulk || !pendingSearchFocus.current) return;
    pendingSearchFocus.current = false;
    focusSearch();
  });
  // The bar leaves while it holds focus (a bulk action removed the rows): focus goes back to the grid, not the body.
  const wasBulk = useRef(bulk);
  useEffect(() => {
    const left = wasBulk.current && !bulk;
    wasBulk.current = bulk;
    if (left && document.activeElement === document.body) gridApi.current?.focusRow();
  }, [bulk]);

  // ---- Body ---------------------------------------------------------------------------------------------------

  const isSortable = (column: ColumnDef<T>) =>
    mode === "client" ? column.sortValue !== undefined : column.sortable === true || column.sortValue !== undefined;

  // Server mode with archived rows hidden: an empty page may still have archived records, so the switch stays.
  const archivedMayHide = mode === "server" && isArchived !== undefined && !query.showArchived;
  if (
    ready &&
    sortReady &&
    rows.length === 0 &&
    !searchActive &&
    !filtersActive &&
    !archivedMayHide &&
    empty !== undefined
  ) {
    return <div className="flex min-h-0 flex-1 flex-col">{empty}</div>;
  }

  let body: ReactNode;
  if (status === "error") {
    body = (
      <CompactBlock
        alert
        icon={<CircleAlert className="mb-2 size-6 text-destructive" aria-hidden="true" />}
        title={t("table.error.title")}
        text={errorDetail}
        action={onRetry && { label: t("table.error.retry"), onClick: onRetry }}
      />
    );
  } else if (ready && !sortReady) {
    // The stored sort is being read: no flash of the default order (kit-ux.md §1.2).
    body = <div className="flex-1" />;
  } else if (ready && shown === 0) {
    if (searchActive || filtersActive) {
      body = (
        <CompactBlock
          title={t("table.empty.filtered.title")}
          text={t("table.empty.filtered.text")}
          action={{
            label: t(filtersActive ? "table.empty.filtered.clear_filters" : "table.empty.filtered.clear_search"),
            onClick: () => {
              setSearchText("");
              sentSearch.current = "";
              userChanged();
              patch(filtersActive ? { filters: {}, search: "" } : { search: "" });
              focusSearch();
            },
          }}
        />
      );
    } else if (mode === "client" && isArchived && !query.showArchived && rows.length > 0) {
      body = (
        <CompactBlock
          title={t("table.empty.archived.title")}
          text={t("table.empty.archived.text")}
          action={{
            label: t("table.archived.show"),
            onClick: () => {
              userChanged();
              patch({ showArchived: true });
            },
          }}
        />
      );
    } else {
      body = (
        <p className="corps flex flex-1 items-center justify-center py-10 text-muted-foreground">
          {t("table.empty.none")}
        </p>
      );
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {bulk ? (
        <BulkActionBar
          selection={selection}
          actions={bulkActions}
          onClear={() => {
            changeSelection(new Set());
            gridApi.current?.focusRow();
          }}
        />
      ) : (
        <TableToolbar
          searchRef={searchRef}
          search={searchText}
          placeholder={t(searchPlaceholder)}
          onSearch={onSearch}
          onLeaveDown={() => gridApi.current?.focusRow()}
          onLeaveEscape={() => gridApi.current?.focusRow()}
          disabled={!ready}
          count={count}
          archived={
            isArchived && {
              checked: query.showArchived,
              onChange: (checked) => {
                userChanged();
                patch({ showArchived: checked });
              },
            }
          }
          filter={
            filters.length > 0 && (
              <FilterPopover
                filters={filters}
                values={query.filters}
                onChange={setFilter}
                onClearAll={clearFilters}
                open={filtersOpen}
                onOpenChange={(open) => {
                  setFiltersOpen(open);
                  if (!open) setFocusSection(null);
                }}
                focusSection={focusSection}
                disabled={!ready}
                triggerRef={filterButtonRef}
              />
            )
          }
        />
      )}
      {!bulk && (
        <FilterChips
          filters={filters}
          values={query.filters}
          onEdit={(id) => {
            setFocusSection(id);
            setFiltersOpen(true);
          }}
          onRemove={(id) => {
            setFilter(id, undefined);
            filterButtonRef.current?.focus();
          }}
          onClearAll={() => {
            clearFilters();
            filterButtonRef.current?.focus();
          }}
        />
      )}
      <TableGrid
        label={t(label)}
        columns={columns}
        rows={visibleRows}
        getRowId={getRowId}
        isArchived={isArchived}
        onOpenRow={onOpenRow}
        selectable={selectable}
        selection={selection}
        onSelectionChange={changeSelection}
        sort={query.sort}
        isSortable={isSortable}
        onSort={onSort}
        loading={status === "loading"}
        body={body}
        apiRef={gridApi}
      />
      <div role="status" className="sr-only">
        {announcement}
      </div>
    </div>
  );
}
