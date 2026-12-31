import { CircleAlert } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePageFilter } from "@/app/shortcuts";
import { Button } from "@/components/ui/button";
import { type MessageKey, t, tn } from "@/i18n";
import { formatInteger } from "@/lib/format";
import { SECONDARY_BUTTON } from "../buttons";
import { BulkActionBar } from "./BulkActionBar";
import { FilterChips, FilterPopover } from "./filters";
import { isFilterActive, sameSort } from "./model";
import { type GridApi, TableGrid } from "./TableGrid";
import { TableToolbar } from "./TableToolbar";
import type { ColumnDef, DataTableProps, FilterValue, TableQuery } from "./types";
import { useDataTableModel } from "./useDataTableModel";

/** Quick search reports after this pause: the client filters at once, the server is queried a little later. */
const SEARCH_DEBOUNCE_MS = { client: 150, server: 250 } as const;
/** The result count is announced once the user stops changing the query (kit-ux.md §1.1). */
const COUNT_ANNOUNCE_MS = 400;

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
        <Button variant="outline" className={`mt-3 ${SECONDARY_BUTTON}`} onClick={action.onClick}>
          {action.label}
        </Button>
      )}
    </div>
  );
}

/**
 * The list of every Harvey screen (spec decisions 3, 4, 6, 14; kit-ux.md §1): toolbar (search, filters, archived
 * switch, count) or bulk bar, filter chips, then a virtual `role="grid"`. Client mode sorts, filters and searches
 * itself; server mode reports each change through `onQueryChange` and only sorts, the columns that have a `sortValue`.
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
    archivedCount,
    errorDetail,
  } = props;
  const model = useDataTableModel(props);
  const { query, patch, sortReady, visibleRows, selection } = model;

  const searchRef = useRef<HTMLInputElement>(null);
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const gridApi = useRef<GridApi | null>(null);
  const [announcement, setAnnouncement] = useState("");

  // ---- Announcements ------------------------------------------------------------------------------------------

  // A change the user made (search, filter, archived switch): the result count is announced once it settles.
  const [countTick, setCountTick] = useState(0);
  const userPatch = (change: Partial<TableQuery>) => {
    setCountTick((tick) => tick + 1);
    patch(change);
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
  const filtered = searchActive || filtersActive;
  // Rows before search and filters, after the archived rule; only shown in the filtered form.
  const clientTotal = useMemo(
    () => (mode === "client" && filtered ? rows.filter((row) => query.showArchived || !isArchived?.(row)).length : 0),
    [mode, filtered, rows, query.showArchived, isArchived],
  );
  const total = mode === "client" ? clientTotal : totalCount;
  const count = !ready
    ? ""
    : filtered && total !== undefined
      ? t("table.count.filtered", { count: formatInteger(shown), total: formatInteger(total), noun: nounFor(total) })
      : t("table.count", { count: formatInteger(shown), noun: nounFor(shown) });
  const noneShown = shown === 0 && !filtered && (totalCount ?? 0) === 0;
  // Only asked when nothing shows. Unknown (server mode, not read yet) is not « none »: the list is then neither empty
  // nor only archived.
  const hasArchived = () => {
    if (!isArchived) return false;
    if (archivedCount !== undefined) return archivedCount > 0;
    return mode === "client" ? rows.some(isArchived) : undefined;
  };
  const archived = noneShown ? hasArchived() : undefined;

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
    const next = model.toggleSort(columnId);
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
    userPatch({ filters: value === undefined ? others : { ...others, [id]: value } });
  };
  const clearFilters = () => userPatch({ filters: {} });

  const focusSearch = useCallback(() => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);

  // ⌘F: the bulk bar hides the field, so a selection is cleared first (kit-ux.md §1.5).
  const pendingSearchFocus = useRef(false);
  usePageFilter(() => {
    if (selection.size > 0) {
      pendingSearchFocus.current = true;
      changeSelection(new Set());
    } else focusSearch();
  });
  // When the bulk bar leaves: ⌘F's search focus, else, if it held focus (a bulk action removed the rows), the grid.
  const bulk = selectable && selection.size > 0;
  const wasBulk = useRef(bulk);
  useEffect(() => {
    const left = wasBulk.current && !bulk;
    wasBulk.current = bulk;
    if (!left) return;
    if (pendingSearchFocus.current) {
      pendingSearchFocus.current = false;
      focusSearch();
    } else if (document.activeElement === document.body) gridApi.current?.focusRow();
  }, [bulk, focusSearch]);

  // ---- Body ---------------------------------------------------------------------------------------------------

  const isSortable = (column: ColumnDef<T>) =>
    column.sortValue !== undefined || (mode === "server" && column.sortable === true);

  if (ready && sortReady && noneShown && archived === false && empty !== undefined) {
    return <div className="flex min-h-0 flex-1 flex-col">{empty}</div>;
  }

  let body: ReactNode;
  if (status === "error") {
    body = (
      <CompactBlock
        alert
        icon={<CircleAlert className="mb-2 size-[1.5rem] text-destructive" aria-hidden="true" />}
        title={t("table.error.title")}
        text={errorDetail}
        action={onRetry && { label: t("table.error.retry"), onClick: onRetry }}
      />
    );
  } else if (ready && !sortReady) {
    // The stored sort is being read: no flash of the default order (kit-ux.md §1.2).
    body = <div className="flex-1" />;
  } else if (ready && shown === 0) {
    if (filtered) {
      body = (
        <CompactBlock
          title={t("table.empty.filtered.title")}
          text={t("table.empty.filtered.text")}
          action={{
            label: t(filtersActive ? "table.empty.filtered.clear_filters" : "table.empty.filtered.clear_search"),
            onClick: () => {
              userPatch(filtersActive ? { filters: {}, search: "" } : { search: "" });
              focusSearch();
            },
          }}
        />
      );
    } else if (!query.showArchived && archived) {
      body = (
        <CompactBlock
          title={t("table.empty.archived.title")}
          text={t("table.empty.archived.text")}
          action={{
            label: t("table.archived.show"),
            onClick: () => userPatch({ showArchived: true }),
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
          search={query.search}
          debounceMs={SEARCH_DEBOUNCE_MS[mode]}
          placeholder={t(searchPlaceholder)}
          onSearch={(search) => userPatch({ search })}
          onLeave={() => gridApi.current?.focusRow()}
          disabled={!ready}
          count={count}
          archived={
            isArchived && {
              checked: query.showArchived,
              onChange: (showArchived) => userPatch({ showArchived }),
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
        feminine={itemNoun?.gender === "feminine"}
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
