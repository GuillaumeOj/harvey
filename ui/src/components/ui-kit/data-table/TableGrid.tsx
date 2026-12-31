// biome-ignore-all lint/a11y/useSemanticElements: an ARIA grid of divs, not a <table>: virtual rows are absolutely positioned (spec decision 3).
// biome-ignore-all lint/a11y/useFocusableInteractive: rows are the focus unit (roving tabIndex); header and cells hold the controls.
import { defaultRangeExtractor, type Range, useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Checkbox } from "@/components/ui/checkbox";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { selectRange } from "./model";
import type { ColumnDef, TableSortState } from "./types";

/** Row and header heights in rem (`--kit-tableau-ligne`, `--kit-tableau-entete`): virtual rows need them in px. */
const ROW_REM = 2.75;
const HEADER_REM = 2.25;
const OVERSCAN = 8;
const SKELETON_ROWS = 10;
/** Hover delay of a truncated cell's tooltip (kit-ux.md §1.8), and the keyboard one. */
const CELL_TOOLTIP_HOVER_MS = 600;
const CELL_TOOLTIP_FOCUS_MS = 400;
const TOOLTIP_MAX_LINES = 3;

const INTERACTIVE = "a[href], button, input, select, textarea, label, [contenteditable], [tabindex]";
const TABBABLE = 'a[href], button, input, select, textarea, [contenteditable], [tabindex]:not([tabindex="-1"])';
/** Tabbable cell content not yet taken out of the tab order. */
const ROVING_HIDE = `[data-cell] :is(${TABBABLE}):not([data-roving-hidden])`;

function rootFontPx(): number {
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) && size > 0 ? size : 16;
}

/** Imperative access for the toolbar: `↓` / `Échap` from the search field land on the grid. */
export interface GridApi {
  focusRow: () => void;
}

interface Tooltip {
  lines: string[];
  left: number;
  top: number;
  /** Where its bottom goes when it does not fit under the cell. */
  above: number;
}

interface TableGridProps<T> {
  label: string;
  columns: readonly ColumnDef<T>[];
  rows: readonly T[];
  getRowId: (row: T) => string;
  isArchived?: ((row: T) => boolean) | undefined;
  /** The archived badge and prefix agree with a feminine noun. */
  feminine?: boolean;
  onOpenRow?: ((row: T) => void) | undefined;
  selectable: boolean;
  selection: ReadonlySet<string>;
  onSelectionChange: (ids: ReadonlySet<string>) => void;
  sort: TableSortState;
  isSortable: (column: ColumnDef<T>) => boolean;
  onSort: (columnId: string) => void;
  loading: boolean;
  /** Replaces the rows: an empty, no-result or error block. Rendered after the grid, inside the frame. */
  body?: ReactNode;
  apiRef: RefObject<GridApi | null>;
}

/**
 * The `role="grid"` of `DataTable` (spec decision 3): sticky header, virtual rows (TanStack Virtual, fixed height),
 * rows as the focus unit (roving `tabIndex`), selection by checkbox, `Espace`, `⇧`-arrows, `⌘A`, `⌘`/`⇧`-click.
 */
export function TableGrid<T>({
  label,
  columns: declared,
  rows,
  getRowId,
  isArchived,
  feminine = false,
  onOpenRow,
  selectable,
  selection,
  onSelectionChange,
  sort,
  isSortable,
  onSort,
  loading,
  body,
  apiRef,
}: TableGridProps<T>) {
  const uid = useId();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [fontPx] = useState(rootFontPx);
  const rowPx = ROW_REM * fontPx;
  const headerPx = HEADER_REM * fontPx;

  // Columns drop by the width of the table, not of the window, so that a larger text behaves the same.
  const thresholds = declared.flatMap((column) => column.hideBelow ?? []).join(" ");
  /** The largest `hideBelow` the table is wide enough for: a resize re-renders only when it changes. */
  const [reach, setReach] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || thresholds === "") return;
    const measure = () => {
      const rem = el.clientWidth / fontPx;
      const reached = thresholds
        .split(" ")
        .map(Number)
        .filter((n) => n <= rem);
      // A width of 0 is not laid out yet: every column shows.
      setReach(rem === 0 ? Number.POSITIVE_INFINITY : Math.max(0, ...reached));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [thresholds, fontPx]);
  const columns = useMemo(() => declared.filter((c) => (c.hideBelow ?? 0) <= reach), [declared, reach]);

  const ids = useMemo(() => rows.map(getRowId), [rows, getRowId]);
  const indexOf = useMemo(() => new Map(ids.map((id, index) => [id, index])), [ids]);

  // The roving row, by id so it survives a re-sort; the first row when unset, the row at the same position when gone.
  const [activeId, setActiveId] = useState<string | null>(null);
  const lastIndex = useRef(0);
  const activeIndex =
    activeId === null ? 0 : (indexOf.get(activeId) ?? Math.max(0, Math.min(lastIndex.current, ids.length - 1)));
  if (ids.length > 0) lastIndex.current = activeIndex;
  const anchorId = useRef<string | null>(null);
  const pendingFocus = useRef(false);
  // Re-renders even when the target row is already the active one, so the focus effect runs.
  const [, setFocusRequest] = useState(0);
  // Whether focus was last inside the grid: rows unmounted by a reload drop it to the body without a blur.
  const focusInGrid = useRef(false);

  // The focused row stays mounted even when scrolled away, so focus is never dropped to the body.
  // Depends on the active row so the virtualizer recomputes its range when focus jumps (`Fin`).
  const activeForRange = rows.length > 0 ? activeIndex : -1;
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      const active = activeForRange;
      if (active >= 0 && active < range.count && !indexes.includes(active)) {
        indexes.push(active);
        indexes.sort((a, b) => a - b);
      }
      return indexes;
    },
    [activeForRange],
  );

  const headerLabels = useMemo(() => columns.map((column) => t(column.header)), [columns]);
  const showRows = body === undefined && !loading;
  const virtualizer = useVirtualizer({
    count: showRows ? rows.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowPx,
    overscan: OVERSCAN,
    rangeExtractor,
    scrollMargin: headerPx,
    scrollPaddingStart: headerPx,
  });

  const focusIndex = useCallback(
    (index: number) => {
      const id = ids[index];
      if (id === undefined) return;
      setActiveId(id);
      pendingFocus.current = true;
      setFocusRequest((n) => n + 1);
      virtualizer.scrollToIndex(index, { align: "auto" });
    },
    [ids, virtualizer],
  );

  apiRef.current = { focusRow: () => focusIndex(activeIndex) };

  // Focus once the target row is rendered.
  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    // One attempt per request: a request that cannot apply must not steal focus on a later render.
    pendingFocus.current = false;
    scrollRef.current?.querySelector<HTMLElement>(`[data-row-index="${activeIndex}"]`)?.focus({ preventScroll: true });
  });

  // A click elsewhere leaves the grid for good, even onto nothing focusable (its blur then has no `relatedTarget`).
  useEffect(() => {
    const leave = (event: PointerEvent) => {
      if (!scrollRef.current?.contains(event.target as Node)) focusInGrid.current = false;
    };
    document.addEventListener("pointerdown", leave, true);
    return () => document.removeEventListener("pointerdown", leave, true);
  }, []);

  // Rows changed under the focus (a record removed or moved elsewhere): a row that left the DOM dropped it to the body.
  const previousIds = useRef(ids);
  useLayoutEffect(() => {
    if (previousIds.current === ids) return;
    previousIds.current = ids;
    if (showRows && focusInGrid.current && document.activeElement === document.body) focusIndex(activeIndex);
  });

  // A reload (server mode: sort, search) unmounts the rows; give focus back to the active row once they return.
  const wasLoading = useRef(loading);
  useEffect(() => {
    const reloaded = wasLoading.current && !loading;
    wasLoading.current = loading;
    if (reloaded && focusInGrid.current && document.activeElement === document.body) focusIndex(activeIndex);
  }, [loading, activeIndex, focusIndex]);

  // Interactive content of a cell is tabbable only inside the focused row (kit-ux.md §1.9, precision 2). Runs after
  // every render (cells are the page's and may change any time) but writes only what changed.
  useLayoutEffect(() => {
    for (const row of scrollRef.current?.querySelectorAll<HTMLElement>("[data-row-index]") ?? []) {
      if (Number(row.dataset.rowIndex) === activeIndex) {
        for (const el of row.querySelectorAll<HTMLElement>("[data-cell] [data-roving-hidden]")) {
          // Back to what the cell had: its own `tabindex` (« 0 » on a custom control), else none (a button).
          const own = el.getAttribute("data-roving-hidden");
          el.removeAttribute("data-roving-hidden");
          if (own) el.setAttribute("tabindex", own);
          else el.removeAttribute("tabindex");
        }
      } else {
        for (const el of row.querySelectorAll<HTMLElement>(ROVING_HIDE)) {
          el.setAttribute("data-roving-hidden", el.getAttribute("tabindex") ?? "");
          el.tabIndex = -1;
        }
      }
    }
  });

  // ---- Tooltip of truncated cells -----------------------------------------------------------------------------

  const [tooltip, setTooltip] = useState<Tooltip | null>(null);
  const tooltipTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hoveredCell = useRef<HTMLElement | null>(null);
  const hideTooltip = useCallback(() => {
    clearTimeout(tooltipTimer.current);
    hoveredCell.current = null;
    setTooltip(null);
  }, []);
  useEffect(() => () => clearTimeout(tooltipTimer.current), []);

  /** The cell, or the badge in it, shows less than its text. */
  const overflowing = (cell: HTMLElement) =>
    [cell, ...cell.querySelectorAll<HTMLElement>(".truncate")].some((el) => el.scrollWidth > el.clientWidth);
  /** What the cell stands for when it shows a summary of it. */
  const fullText = (cell: HTMLElement) => {
    const row = rows[Number(cell.closest<HTMLElement>("[data-row-index]")?.dataset.rowIndex)];
    const column = columns.find((c) => c.id === cell.dataset.columnId);
    return row === undefined ? null : (column?.fullText?.(row) ?? null);
  };
  const showUnder = (el: HTMLElement, lines: string[]) => {
    const rect = el.getBoundingClientRect();
    setTooltip({ lines, left: rect.left, top: rect.bottom + 4, above: rect.top - 4 });
  };
  // A list of names is tall: under the last rows it would leave the window.
  const tooltipElement = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = tooltipElement.current;
    if (!el || !tooltip || el.getBoundingClientRect().bottom <= window.innerHeight) return;
    el.style.top = `${tooltip.above - el.offsetHeight}px`;
  }, [tooltip]);

  const onCellPointerOver = (event: MouseEvent<HTMLElement>) => {
    const cell = (event.target as HTMLElement).closest<HTMLElement>("[data-cell-text]");
    if (cell === hoveredCell.current) return;
    hideTooltip();
    hoveredCell.current = cell;
    if (!cell) return;
    tooltipTimer.current = setTimeout(() => {
      const lines = fullText(cell) ?? (overflowing(cell) ? [cell.textContent ?? ""] : null);
      if (lines) showUnder(cell, [...lines]);
    }, CELL_TOOLTIP_HOVER_MS);
  };

  const onRowFocus = (row: HTMLElement) => {
    hideTooltip();
    tooltipTimer.current = setTimeout(() => {
      const cut = [...row.querySelectorAll<HTMLElement>("[data-cell-text]")]
        .map((cell) => ({ cell, full: fullText(cell) }))
        .filter(({ cell, full }) => full !== null || overflowing(cell));
      const first = cut[0];
      if (!first || document.activeElement !== row) return;
      const lines =
        cut.length === 1
          ? [...(first.full ?? [first.cell.textContent ?? ""])]
          : cut.slice(0, TOOLTIP_MAX_LINES).map(({ cell, full }) =>
              t("table.tooltip.column_line", {
                column: cell.dataset.columnLabel ?? "",
                text: full?.join(", ") ?? cell.textContent ?? "",
              }),
            );
      showUnder(first.cell, lines);
    }, CELL_TOOLTIP_FOCUS_MS);
  };

  // ---- Selection ----------------------------------------------------------------------------------------------

  const toggle = (id: string) => {
    const next = new Set(selection);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    anchorId.current = id;
    onSelectionChange(next);
  };
  /** Selects from the anchor (or `fallbackAnchor` when it is unset or gone) to `id`. */
  const selectTo = (id: string, fallbackAnchor = id) => {
    if (anchorId.current === null || !indexOf.has(anchorId.current)) anchorId.current = fallbackAnchor;
    onSelectionChange(new Set(selectRange(ids, anchorId.current, id)));
  };
  // O(1) for the common empty selection; the header re-renders on every scroll step.
  const [allSelected, someSelected] = useMemo(() => {
    if (selection.size === 0) return [false, false];
    const all = ids.length > 0 && ids.every((id) => selection.has(id));
    return [all, !all && ids.some((id) => selection.has(id))];
  }, [ids, selection]);

  // ---- Keyboard -----------------------------------------------------------------------------------------------

  const pageSize = () => {
    const height = (virtualizer.scrollRect?.height ?? 0) - headerPx;
    return Math.max(1, Math.floor(height / rowPx) - 1);
  };

  const onBodyKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-row-index]");
    if (!row) return;
    const index = Number(row.dataset.rowIndex);
    if (event.target !== row) {
      // Inside a cell: `←` and `Échap` return to the row (precision 1).
      if (event.key === "ArrowLeft" || event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        row.focus();
      }
      return;
    }
    hideTooltip();
    const id = ids[index];
    const record = rows[index];
    if (id === undefined || record === undefined) return;
    const move = (target: number, extend = false) => {
      const clamped = Math.min(Math.max(target, 0), rows.length - 1);
      const targetId = ids[clamped];
      if (targetId === undefined) return;
      if (extend && selectable) selectTo(targetId, id);
      else anchorId.current = targetId;
      focusIndex(clamped);
    };
    const mod = event.metaKey || event.ctrlKey;
    switch (event.key) {
      case "ArrowDown":
        move(index + 1, event.shiftKey);
        break;
      case "ArrowUp":
        move(index - 1, event.shiftKey);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(rows.length - 1);
        break;
      case "PageDown":
        move(index + pageSize());
        break;
      case "PageUp":
        move(index - pageSize());
        break;
      case "Enter":
        onOpenRow?.(record);
        break;
      case " ":
        if (selectable) toggle(id);
        break;
      case "ArrowRight": {
        const inner = row.querySelector<HTMLElement>(`[data-cell] :is(${TABBABLE})`);
        if (!inner) return;
        inner.focus();
        break;
      }
      case "a":
      case "A":
        if (!mod || !selectable) return;
        onSelectionChange(new Set(ids));
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const onGridKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || selection.size === 0) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectionChange(new Set());
  };

  const onRowClick = (event: MouseEvent<HTMLElement>, index: number) => {
    const row = event.currentTarget;
    const hit = (event.target as HTMLElement).closest(INTERACTIVE);
    if (hit && hit !== row && row.contains(hit)) return;
    const id = ids[index];
    const record = rows[index];
    if (id === undefined || record === undefined) return;
    setActiveId(id);
    if (selectable && (event.metaKey || event.ctrlKey)) {
      toggle(id);
      return;
    }
    if (selectable && event.shiftKey) {
      selectTo(id);
      return;
    }
    anchorId.current = id;
    onOpenRow?.(record);
  };

  // ---- Layout -------------------------------------------------------------------------------------------------

  const template = [
    ...(selectable ? ["var(--kit-tableau-colonne-case)"] : []),
    ...columns.map((c) => c.width ?? "minmax(8rem, 1fr)"),
  ].join(" ");
  const [scrolled, setScrolled] = useState(false);
  const showChecks = selection.size > 0;

  const header = (
    <div role="row" aria-rowindex={1} className="grid h-full" style={{ gridTemplateColumns: template }}>
      {selectable && (
        <div role="columnheader" className="flex items-center justify-center">
          <Checkbox
            aria-label={allSelected ? t("table.select.none") : t("table.select.all")}
            checked={allSelected ? true : someSelected ? "indeterminate" : false}
            disabled={!showRows || ids.length === 0}
            onCheckedChange={() => onSelectionChange(allSelected ? new Set() : new Set(ids))}
            className={cn(
              "opacity-0 focus-visible:opacity-100 group-hover/header:opacity-100",
              showChecks && "opacity-100",
            )}
          />
        </div>
      )}
      {columns.map((column, col) => {
        const sorted = sort?.column === column.id ? sort.direction : null;
        const name = headerLabels[col];
        const canSort = isSortable(column);
        return (
          <div
            key={column.id}
            role="columnheader"
            aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
            className={cn("flex min-w-0 items-center px-3", column.align === "end" && "justify-end")}
          >
            {canSort ? (
              <button
                type="button"
                // Stays mounted while loading, so a focused header keeps its focus; it just does nothing.
                aria-disabled={loading || undefined}
                onClick={() => !loading && onSort(column.id)}
                className={cn(
                  "group/sort corps-fort inline-flex min-w-0 items-center gap-1 rounded-(--rayon-petit)",
                  sorted ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                  column.align === "end" && "flex-row-reverse",
                  FOCUS_RING,
                )}
              >
                <span className="truncate">{name}</span>
                {sorted === "desc" ? (
                  <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronUp
                    className={cn(
                      "size-3.5 shrink-0",
                      !sorted && "opacity-0 group-hover/sort:opacity-50 group-focus-visible/sort:opacity-50",
                    )}
                    aria-hidden="true"
                  />
                )}
              </button>
            ) : (
              <span className="corps-fort truncate text-muted-foreground">{name}</span>
            )}
          </div>
        );
      })}
    </div>
  );

  const items = virtualizer.getVirtualItems();

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-(--rayon-moyen) border border-border bg-card">
      <div
        ref={scrollRef}
        role="grid"
        aria-label={label}
        aria-rowcount={showRows ? rows.length + 1 : 1}
        aria-colcount={columns.length + (selectable ? 1 : 0)}
        aria-multiselectable={selectable || undefined}
        aria-busy={loading || undefined}
        onKeyDown={onGridKeyDown}
        onFocus={() => {
          focusInGrid.current = true;
        }}
        onBlur={(event) => {
          if (event.relatedTarget !== null && !event.currentTarget.contains(event.relatedTarget as Node))
            focusInGrid.current = false;
        }}
        onScroll={(event) => {
          setScrolled(event.currentTarget.scrollTop > 0);
          hideTooltip();
        }}
        className={cn("relative min-h-0 overflow-auto", body === undefined && "flex-1")}
      >
        {/* As wide as the frame, and wider only when the columns' minimum widths do not fit: then it scrolls. */}
        <div className="min-w-full" style={{ width: "min-content" }}>
          <div
            role="rowgroup"
            className={cn(
              "group/header sticky top-0 z-10 h-(--kit-tableau-entete) border-border border-b bg-card",
              scrolled && "shadow-[0_2px_4px_rgb(0_0_0/0.08)]",
            )}
          >
            {header}
          </div>
          {/* biome-ignore lint/a11y/useKeyWithMouseEvents: keyboard focus has its own tooltip path (onRowFocus). */}
          <div
            role="rowgroup"
            className="relative"
            style={{ height: showRows ? virtualizer.getTotalSize() : undefined }}
            onKeyDown={onBodyKeyDown}
            onMouseOver={onCellPointerOver}
            onMouseLeave={hideTooltip}
            onBlur={hideTooltip}
          >
            {loading &&
              Array.from({ length: SKELETON_ROWS }, (_, index) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders.
                  key={index}
                  aria-hidden="true"
                  data-skeleton
                  className="grid h-(--kit-tableau-ligne) items-center border-surface-separateur border-b"
                  style={{ gridTemplateColumns: template }}
                >
                  {selectable && <span />}
                  {columns.map((column, col) => (
                    <span key={column.id} className="px-3">
                      <span
                        className="block h-2.5 animate-pulse rounded-full bg-surface-separateur [animation-duration:1.2s]"
                        style={{ width: `${40 + ((index * 7 + col * 13) % 50)}%` }}
                      />
                    </span>
                  ))}
                </div>
              ))}
            {items.map((item) => {
              const index = item.index;
              const record = rows[index] as T;
              const id = ids[index] as string;
              const selected = selection.has(id);
              const archived = isArchived?.(record) ?? false;
              const firstCellId = `${uid}-r${index}-c0`;
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: the rowgroup's onKeyDown handles the keyboard for every row.
                <div
                  key={id}
                  role="row"
                  aria-rowindex={index + 2}
                  aria-selected={selectable ? selected : undefined}
                  data-row-index={index}
                  data-row-id={id}
                  tabIndex={index === activeIndex ? 0 : -1}
                  onClick={(event) => onRowClick(event, index)}
                  onFocus={(event) => {
                    if (event.target !== event.currentTarget) return;
                    setActiveId(id);
                    onRowFocus(event.currentTarget);
                  }}
                  className={cn(
                    "group absolute left-0 grid h-(--kit-tableau-ligne) w-full items-center border-surface-separateur border-b outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid",
                    selected ? "bg-accent" : "bg-card hover:bg-surface-separateur",
                    archived && "text-muted-foreground",
                    onOpenRow && "cursor-pointer",
                  )}
                  style={{
                    gridTemplateColumns: template,
                    transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)`,
                  }}
                >
                  {selectable && (
                    <div role="gridcell" className="flex items-center justify-center">
                      <span id={`${firstCellId}-select`} className="sr-only">
                        {t("table.select.row")}
                      </span>
                      <Checkbox
                        tabIndex={-1}
                        checked={selected}
                        aria-labelledby={`${firstCellId}-select ${firstCellId}`}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setActiveId(id);
                          if (event.shiftKey) selectTo(id);
                          else toggle(id);
                        }}
                        className={cn(
                          "opacity-0 group-hover:opacity-100 group-focus:opacity-100",
                          showChecks && "opacity-100",
                        )}
                      />
                    </div>
                  )}
                  {columns.map((column, col) => {
                    const full = column.fullText?.(record);
                    return (
                      <div
                        key={column.id}
                        role="gridcell"
                        data-cell
                        className={cn(
                          "flex min-w-0 items-center gap-2 px-3",
                          col === 0 ? "corps-fort" : "corps",
                          column.align === "end" && "justify-end text-right",
                          (column.align === "end" || column.tabular) && "tabular-nums",
                        )}
                      >
                        {col === 0 && archived && (
                          <span className="sr-only">
                            {`${t(feminine ? "table.archived.sr_prefix.feminine" : "table.archived.sr_prefix")} `}
                          </span>
                        )}
                        <span
                          id={col === 0 ? firstCellId : undefined}
                          data-cell-text
                          data-column-id={column.id}
                          data-column-label={headerLabels[col]}
                          aria-hidden={full ? true : undefined}
                          className="min-w-0 truncate"
                        >
                          {column.cell(record)}
                        </span>
                        {full && <span className="sr-only">{full.join(", ")}</span>}
                        {col === 0 && archived && (
                          <span
                            aria-hidden="true"
                            className="inline-flex h-5 shrink-0 items-center rounded-full border border-input etiquette px-1.5 text-muted-foreground"
                          >
                            {t(feminine ? "table.archived.badge.feminine" : "table.archived.badge")}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {body}
      {tooltip &&
        createPortal(
          <div
            ref={tooltipElement}
            role="tooltip"
            className="corps-fort pointer-events-none fixed z-50 flex min-h-7 max-w-120 flex-col justify-center rounded-(--rayon-petit) bg-foreground px-2 py-1 text-background shadow-flottant"
            style={{ left: tooltip.left, top: tooltip.top }}
          >
            {tooltip.lines.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two homonyms are two lines, in a fixed list.
              <span key={index}>{line}</span>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
