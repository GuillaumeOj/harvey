import type { ReactNode } from "react";
import type { RefColor } from "@/bindings";
import type { MessageKey } from "@/i18n";
import type { LocalDate } from "@/lib/format";
import type { ComboboxOption, ComboboxSearchResult } from "../Combobox";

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
  /**
   * For a cell that shows a summary (« Benali Conseil, +2 »): everything it stands for, one entry per line. It is what
   * the cell's tooltip shows (hover and row focus, truncated or not) and what a screen reader reads. `null`: the cell
   * says it all. Such a cell holds text only.
   */
  fullText?: (row: T) => readonly string[] | null;
  /** The column is not shown while the table is narrower than this, in rem. It stays declared, so its sort is kept. */
  hideBelow?: number;
  /** CSS grid track, e.g. `minmax(12rem, 2fr)`; default `minmax(8rem, 1fr)`. */
  width?: string;
  align?: "start" | "end";
  /** Digits line up (dates, amounts, counts). Always on for `align: "end"`. */
  tabular?: boolean;
  /** The column that names the record: emphasized, and followed by the « Archivé » pill. Default: the first one. */
  main?: boolean;
}

export type FilterOption = { value: string; label: string; color?: RefColor };

export type FilterDef<T> =
  | {
      id: string;
      label: MessageKey;
      kind: "select" | "multi_select";
      options: FilterOption[];
      /**
       * `select` only: drawn in the toolbar as a segmented control, « Tous » first, rather than in the popover. It has
       * no chip and the popover's badge does not count it. `label` names the control.
       */
      placement?: "toolbar";
      match?: (row: T, values: string[]) => boolean;
    }
  | {
      /** One record, searched for in the popover. Its value holds the record's id. */
      id: string;
      label: MessageKey;
      kind: "record";
      placeholder: MessageKey;
      /** The chosen record as the field and the chip name it; the caller reads it from the id in the filter's value. */
      selected: ComboboxOption | null;
      search: (query: string) => Promise<ComboboxSearchResult>;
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
  /** Uncontrolled: what the search, filters and archived switch start as. */
  initialQuery?: Omit<TableQuery, "sort">;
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
  /** `gender` agrees the archived badge and its spoken prefix with the noun; default masculine. */
  itemNoun?: { one: MessageKey; other: MessageKey; gender?: "masculine" | "feminine" };
  /**
   * The number of records before search and filters, under the archived switch. Client mode counts them itself. With
   * `archivedCount`, it tells an empty list from one whose records are all archived.
   */
  totalCount?: number;
  /** The number of archived records; client mode counts them itself. */
  archivedCount?: number;
  errorDetail?: string;
}
