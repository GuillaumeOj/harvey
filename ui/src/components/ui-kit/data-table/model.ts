import type {
  ColumnDef,
  DateRangeValue,
  FilterDef,
  FilterValue,
  SortDirection,
  TableQuery,
  TableSortState,
} from "./types";

/** Lower-case (`fr`), no combining marks: « Éloïse » and « eloise » match. */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("fr").normalize("NFC");
}

/** Every word of `search` (any order) is contained in the folded `haystack`. Empty search matches all. */
export function matchesSearch(haystack: string, search: string): boolean {
  const words = fold(search).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const folded = fold(haystack);
  return words.every((word) => folded.includes(word));
}

export const collator = new Intl.Collator("fr");

/** Ascending compare of two sort values; `null` is handled by the caller (always last). */
function compareValues(a: string | number, b: string | number): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return collator.compare(String(a), String(b));
}

export function isFilterActive(value: FilterValue | undefined): boolean {
  if (value === undefined) return false;
  if (typeof value === "boolean") return true;
  if (Array.isArray(value)) return value.length > 0;
  return value.from !== null || value.to !== null;
}

/** Whether a search or one of `filters` is set; `byFilters`: a filter is. */
export function isQueryFiltered(
  query: Pick<TableQuery, "search" | "filters">,
  filters: readonly { id: string }[],
): { filtered: boolean; byFilters: boolean } {
  const byFilters = filters.some((def) => isFilterActive(query.filters[def.id]));
  return { filtered: byFilters || query.search.trim() !== "", byFilters };
}

/** A range whose start follows its end is not applied (the popover shows `range_inverted`). */
export function isRangeInverted(range: DateRangeValue): boolean {
  return range.from !== null && range.to !== null && range.from > range.to;
}

function rowMatchesFilter<T>(row: T, def: FilterDef<T>, value: FilterValue): boolean {
  if (!def.match) throw new Error(`DataTable filter "${def.id}" needs a match function in client mode`);
  switch (def.kind) {
    case "select":
    case "multi_select":
    case "record":
      return !Array.isArray(value) || value.length === 0 || (def.match as (r: T, v: string[]) => boolean)(row, value);
    case "boolean":
      return typeof value !== "boolean" || (def.match as (r: T, v: boolean) => boolean)(row, value);
    case "date_range": {
      if (typeof value === "boolean" || Array.isArray(value) || isRangeInverted(value)) return true;
      if (value.from === null && value.to === null) return true;
      return (def.match as (r: T, f: DateRangeValue["from"], t: DateRangeValue["to"]) => boolean)(
        row,
        value.from,
        value.to,
      );
    }
  }
}

/** Client mode: archived rule, filters, quick search, then sort. Never mutates `rows`. */
export function applyQuery<T>(
  rows: readonly T[],
  columns: readonly ColumnDef<T>[],
  filters: readonly FilterDef<T>[],
  query: TableQuery,
  isArchived?: (row: T) => boolean,
): T[] {
  const searchable = columns.filter((c) => c.searchValue);
  const result = rows.filter((row) => {
    if (isArchived && !query.showArchived && isArchived(row)) return false;
    for (const def of filters) {
      const value = query.filters[def.id];
      if (isFilterActive(value) && value !== undefined && !rowMatchesFilter(row, def, value)) return false;
    }
    if (query.search.trim() === "") return true;
    return matchesSearch(searchable.map((c) => c.searchValue?.(row) ?? "").join(" "), query.search);
  });

  return sortRows(result, columns, query.sort);
}

/**
 * `rows` in the order of `sort` (French collation, `null` last whatever the direction, stable). The same array when
 * there is nothing to sort by. Also used by a page that sorts rows the server searched and filtered.
 */
export function sortRows<T>(rows: T[], columns: readonly ColumnDef<T>[], sort: TableSortState): T[] {
  const column = sort ? columns.find((c) => c.id === sort.column) : undefined;
  if (!sort || !column?.sortValue) return rows;
  const sign = sort.direction === "asc" ? 1 : -1;
  const value = column.sortValue;
  // Decorate once, sort stable (Array.prototype.sort is stable).
  return rows
    .map((row) => ({ row, key: value(row) }))
    .sort((a, b) => {
      if (a.key === null || b.key === null) return a.key === b.key ? 0 : a.key === null ? 1 : -1;
      return sign * compareValues(a.key, b.key);
    })
    .map(({ row }) => row);
}

/**
 * The sort after a click on `columnId` (`kit-ux.md` §1.2): unsorted → asc → desc → default. On the default sort's
 * own column the cycle is asc ↔ desc only.
 */
export function nextSort(current: TableSortState, columnId: string, defaultSort: TableSortState): TableSortState {
  const flip = (d: SortDirection): SortDirection => (d === "asc" ? "desc" : "asc");
  if (defaultSort?.column === columnId) {
    if (current?.column === columnId) return { column: columnId, direction: flip(current.direction) };
    // Default state flips the default direction; another column sorted means this one is unsorted: asc first.
    return { column: columnId, direction: current === null ? flip(defaultSort.direction) : "asc" };
  }
  if (current?.column !== columnId) return { column: columnId, direction: "asc" };
  return current.direction === "asc" ? { column: columnId, direction: "desc" } : defaultSort;
}

/** The selection restricted to the rows still visible, as the same set when nothing changes. */
export function pruneSelection(selection: ReadonlySet<string>, visibleIds: ReadonlySet<string>): ReadonlySet<string> {
  let changed = false;
  const kept = new Set<string>();
  for (const id of selection) {
    if (visibleIds.has(id)) kept.add(id);
    else changed = true;
  }
  return changed ? kept : selection;
}

/** `⇧`-click / `⇧`-arrows: ids from the anchor to the target, in row order, both included. */
export function selectRange(orderedIds: readonly string[], anchorId: string, targetId: string): string[] {
  const a = orderedIds.indexOf(anchorId);
  const b = orderedIds.indexOf(targetId);
  if (a === -1 || b === -1) return targetId ? [targetId] : [];
  return orderedIds.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** Same column and direction (both unsorted counts as the same). */
export function sameSort(a: TableSortState, b: TableSortState): boolean {
  return a?.column === b?.column && a?.direction === b?.direction;
}
