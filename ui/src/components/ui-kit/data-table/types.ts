import type { ReactNode } from "react";
import type { RefColor } from "@/bindings";
import type { MessageKey } from "@/i18n";
import type { LocalDate } from "@/lib/format";

export type SortDirection = "asc" | "desc";
export type TableSortState = { column: string; direction: SortDirection } | null;

export interface ColumnDef<T> {
  /** Stable, `[a-z0-9_.-]`; used for sort persistence. */
  id: string;
  header: MessageKey;
  cell: (row: T) => ReactNode;
  /** Makes the column sortable in client mode; strings are compared with `Intl.Collator("fr")`. */
  sortValue?: (row: T) => string | number | null;
  /** Server mode: sortable without `sortValue`. */
  sortable?: boolean;
  /** Included in the client quick search. */
  searchValue?: (row: T) => string;
  /** CSS grid track, e.g. `minmax(12rem, 2fr)`; default `minmax(8rem, 1fr)`. */
  width?: string;
  align?: "start" | "end";
  /** Digits line up (dates, amounts, counts). Always on for `align: "end"`. */
  tabular?: boolean;
}

export type FilterOption = { value: string; label: string; color?: RefColor };

export type FilterDef<T> =
  | {
      id: string;
      label: MessageKey;
      kind: "select" | "multi_select";
      options: FilterOption[];
      match?: (row: T, values: string[]) => boolean;
    }
  | {
      id: string;
      label: MessageKey;
      kind: "date_range";
      match?: (row: T, from: LocalDate | null, to: LocalDate | null) => boolean;
    }
  | { id: string; label: MessageKey; kind: "boolean"; match?: (row: T, value: boolean) => boolean };

export type DateRangeValue = { from: LocalDate | null; to: LocalDate | null };
export type FilterValue = string[] | DateRangeValue | boolean;

export interface TableQuery {
  sort: TableSortState;
  filters: Record<string, FilterValue>;
  search: string;
  showArchived: boolean;
}

export const EMPTY_QUERY: TableQuery = { sort: null, filters: {}, search: "", showArchived: false };

export interface DataTableProps<T> {
  rows: readonly T[];
  getRowId: (row: T) => string;
  columns: readonly ColumnDef<T>[];
  filters?: readonly FilterDef<T>[];
  mode?: "client" | "server";
  query?: TableQuery;
  onQueryChange?: (q: TableQuery) => void;
  defaultSort?: TableSortState;
  /** Persists the sort in `ui.table_sorts`. */
  viewId?: string;
  isArchived?: (row: T) => boolean;
  onOpenRow?: (row: T) => void;
  selectable?: boolean;
  selection?: ReadonlySet<string>;
  onSelectionChange?: (ids: ReadonlySet<string>) => void;
  bulkActions?: (selectedIds: ReadonlySet<string>) => ReactNode;
  status?: "loading" | "error" | "ready";
  onRetry?: () => void;
  /** No data at all: an `<EmptyState />`. */
  empty?: ReactNode;
  label: MessageKey;
  searchPlaceholder?: MessageKey;
  itemNoun?: { one: MessageKey; other: MessageKey };
  totalCount?: number;
  errorDetail?: string;
}
