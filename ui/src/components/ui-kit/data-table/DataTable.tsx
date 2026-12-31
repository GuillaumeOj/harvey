import { useMemo, useRef } from "react";
import { t, tn } from "@/i18n";
import { BulkActionBar } from "./BulkActionBar";
import { ListFrame, type ListFrameApi } from "./ListFrame";
import { isQueryFiltered, sameSort } from "./model";
import { type GridApi, TableGrid } from "./TableGrid";
import type { ColumnDef, DataTableProps } from "./types";
import { useDataTableModel } from "./useDataTableModel";

/** Quick search reports after this pause: the client filters at once, the server is queried a little later. */
const SEARCH_DEBOUNCE_MS = { client: 150, server: 250 } as const;

const NO_FILTERS: readonly never[] = [];

/**
 * The list of every Harvey screen (spec decisions 3, 4, 6, 14; kit-ux.md §1): the list frame (or its bulk bar) around
 * a virtual `role="grid"`. Client mode sorts, filters and searches itself; server mode reports each change through
 * `onQueryChange` and only sorts, the columns that have a `sortValue`.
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
    searchPlaceholder,
    itemNoun,
    totalCount,
    archivedCount,
    errorDetail,
  } = props;
  const model = useDataTableModel(props);
  const { query, patch, sortReady, visibleRows, selection } = model;

  const frame = useRef<ListFrameApi | null>(null);
  const gridApi = useRef<GridApi | null>(null);
  const announce = (text: string) => frame.current?.announce(text);
  const focusRow = () => gridApi.current?.focusRow();

  const { filtered } = isQueryFiltered(query, filters);
  // Rows before search and filters, after the archived rule; only shown in the filtered form.
  const clientTotal = useMemo(
    () => (mode === "client" && filtered ? rows.filter((row) => query.showArchived || !isArchived?.(row)).length : 0),
    [mode, filtered, rows, query.showArchived, isArchived],
  );
  const hasArchived = () => {
    if (!isArchived) return false;
    if (archivedCount !== undefined) return archivedCount > 0;
    return mode === "client" ? rows.some(isArchived) : undefined;
  };

  const changeSelection = (ids: ReadonlySet<string>) => {
    model.setSelection(ids);
    announce(ids.size > 0 ? tn("table.selected", ids.size) : t("table.selected.cleared"));
  };
  const clearSelection = () => changeSelection(new Set());

  const onSort = (columnId: string) => {
    const next = model.toggleSort(columnId);
    const column = columns.find((c) => c.id === next?.column);
    announce(
      next === null || column === undefined || sameSort(next, defaultSort)
        ? t("table.sort.default")
        : t(next.direction === "asc" ? "table.sort.asc" : "table.sort.desc", { column: t(column.header) }),
    );
  };

  const isSortable = (column: ColumnDef<T>) =>
    column.sortValue !== undefined || (mode === "server" && column.sortable === true);

  return (
    <ListFrame<T>
      query={query}
      onPatch={patch}
      filters={filters}
      archivable={isArchived !== undefined}
      debounceMs={SEARCH_DEBOUNCE_MS[mode]}
      shown={visibleRows.length}
      total={mode === "client" ? clientTotal : totalCount}
      hasArchived={hasArchived}
      bodyReady={sortReady}
      status={status}
      empty={empty}
      onFocusBody={focusRow}
      apiRef={frame}
      {...(onRetry && { onRetry })}
      {...(errorDetail !== undefined && { errorDetail })}
      {...(searchPlaceholder && { searchPlaceholder })}
      {...(itemNoun && { itemNoun })}
      bulk={
        selectable && selection.size > 0
          ? {
              clear: clearSelection,
              bar: (
                <BulkActionBar
                  selection={selection}
                  actions={bulkActions}
                  onClear={() => {
                    clearSelection();
                    focusRow();
                  }}
                />
              ),
            }
          : undefined
      }
    >
      {(block) => (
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
          body={block}
          apiRef={gridApi}
        />
      )}
    </ListFrame>
  );
}
