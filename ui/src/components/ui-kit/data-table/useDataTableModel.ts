import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyQuery, nextSort, pruneSelection, sameSort, sortRows } from "./model";
import { type DataTableProps, EMPTY_QUERY, type TableQuery, type TableSortState } from "./types";
import { useTableSort } from "./useTableSort";

const NO_FILTERS: readonly never[] = [];

type ModelProps<T> = Pick<
  DataTableProps<T>,
  | "rows"
  | "getRowId"
  | "columns"
  | "filters"
  | "mode"
  | "query"
  | "initialQuery"
  | "onQueryChange"
  | "defaultSort"
  | "viewId"
  | "isArchived"
  | "selection"
  | "onSelectionChange"
>;

/**
 * The state behind `DataTable`: the query (controlled or not; the sort is persisted when there is a `viewId`), the
 * rows after the query in client mode, and a selection that never holds a row the user cannot see.
 */
export function useDataTableModel<T>(props: ModelProps<T>) {
  const {
    rows,
    getRowId,
    columns,
    filters = NO_FILTERS,
    mode = "client",
    defaultSort = null,
    viewId,
    isArchived,
  } = props;
  const columnIds = useMemo(() => columns.map((c) => c.id), [columns]);
  const [storedSort, setStoredSort, sortReady] = useTableSort(viewId, defaultSort, columnIds);

  const [local, setLocal] = useState<Omit<TableQuery, "sort">>(() => ({
    filters: EMPTY_QUERY.filters,
    search: EMPTY_QUERY.search,
    showArchived: EMPTY_QUERY.showArchived,
    ...props.initialQuery,
  }));
  const { query: controlledQuery } = props;
  const query = useMemo<TableQuery>(
    () => controlledQuery ?? { ...local, sort: storedSort },
    [controlledQuery, local, storedSort],
  );

  const { onQueryChange } = props;
  // Two updates in one tick each build on the previous one, not on the render-time query.
  const latestQuery = useRef(query);
  const sortTouched = useRef(false);
  const restored = useRef(false);
  latestQuery.current = query;
  const controlled = props.query !== undefined;
  const setQuery = useCallback(
    (next: TableQuery) => {
      const sortChanged = !sameSort(latestQuery.current.sort, next.sort);
      if (sortChanged) sortTouched.current = true;
      latestQuery.current = next;
      if (!controlled) setLocal({ filters: next.filters, search: next.search, showArchived: next.showArchived });
      if (sortChanged && (!controlled || viewId !== undefined)) setStoredSort(next.sort);
      onQueryChange?.(next);
    },
    [controlled, viewId, onQueryChange, setStoredSort],
  );
  // A controlled table cannot read the saved sort itself: hand it back once, if the user has not sorted yet.
  useEffect(() => {
    if (!controlled || viewId === undefined || !sortReady || restored.current) return;
    restored.current = true;
    const current = latestQuery.current;
    if (sortTouched.current || sameSort(storedSort, defaultSort) || sameSort(storedSort, current.sort)) return;
    onQueryChange?.({ ...current, sort: storedSort });
  }, [controlled, viewId, sortReady, storedSort, defaultSort, onQueryChange]);

  const patch = (change: Partial<TableQuery>) => setQuery({ ...latestQuery.current, ...change });
  const setSort = (sort: TableSortState) => patch({ sort });
  /** Applies the click on a column header and returns the sort it led to. */
  const toggleSort = (columnId: string) => {
    const next = nextSort(latestQuery.current.sort, columnId, defaultSort);
    setSort(next);
    return next;
  };

  const visibleRows = useMemo(
    () =>
      mode === "server"
        ? sortRows([...rows], columns, query.sort)
        : applyQuery(rows, columns, filters, query, isArchived),
    [mode, rows, columns, filters, query, isArchived],
  );
  const visibleIds = useMemo(() => new Set(visibleRows.map(getRowId)), [visibleRows, getRowId]);

  const [ownSelection, setOwnSelection] = useState<ReadonlySet<string>>(new Set());
  const selection = props.selection ?? ownSelection;
  const { onSelectionChange } = props;
  const setSelection = useCallback(
    (ids: ReadonlySet<string>) => {
      if (props.selection === undefined) setOwnSelection(ids);
      onSelectionChange?.(ids);
    },
    [props.selection, onSelectionChange],
  );

  // A search, filter, archived switch or new rows can hide selected rows: drop them at that moment.
  const latest = useRef({ selection, setSelection });
  latest.current = { selection, setSelection };
  useEffect(() => {
    const pruned = pruneSelection(latest.current.selection, visibleIds);
    if (pruned !== latest.current.selection) latest.current.setSelection(pruned);
  }, [visibleIds]);

  return { query, setQuery, patch, setSort, toggleSort, sortReady, visibleRows, selection, setSelection };
}
