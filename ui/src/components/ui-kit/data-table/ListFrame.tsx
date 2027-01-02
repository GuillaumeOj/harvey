import { CircleAlert } from "lucide-react";
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { usePageFilter } from "@/app/shortcuts";
import { Button } from "@/components/ui/button";
import { type MessageKey, t } from "@/i18n";
import { formatInteger } from "@/lib/format";
import { SECONDARY_BUTTON } from "../buttons";
import { SegmentedControl } from "../SegmentedControl";
import { FilterChips, FilterPopover } from "./filters";
import { isQueryFiltered } from "./model";
import { TableToolbar } from "./TableToolbar";
import type { DataTableProps, FilterDef, FilterValue, TableQuery } from "./types";

/** Quick search reports after this pause: the client filters at once, the server is queried a little later. */
export const SEARCH_DEBOUNCE_MS = { client: 150, server: 250 } as const;

/** The result count is announced once the user stops changing the query (kit-ux.md §1.1). */
const COUNT_ANNOUNCE_MS = 400;

const plural = new Intl.PluralRules("fr-FR");

/** A state in place of a list: nothing to show, or nothing that could be read. */
export function CompactBlock({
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

const isInToolbar = <T,>(def: FilterDef<T>): def is Extract<FilterDef<T>, { kind: "select" | "multi_select" }> =>
  def.kind === "select" && def.placement === "toolbar";

/** Imperative access for the body: what it did is read in the frame's live region. */
export interface ListFrameApi {
  announce: (text: string) => void;
}

export interface ListFrameProps<T>
  extends Pick<DataTableProps<T>, "status" | "onRetry" | "errorDetail" | "empty" | "searchPlaceholder" | "itemNoun"> {
  query: Omit<TableQuery, "sort">;
  /** A change the user made to the search, a filter or the archived switch. */
  onPatch: (change: Partial<Omit<TableQuery, "sort">>) => void;
  /** The filters offered here; the value of any other is kept and does not count. */
  filters: readonly FilterDef<T>[];
  /** Whether the archived switch shows. */
  archivable: boolean;
  /** Quick search reports after this pause. */
  debounceMs: number;
  /** The records in the body. */
  shown: number;
  /** The records before search and filters, under the archived switch; `undefined` while unknown. */
  total: number | undefined;
  /** Only asked when nothing shows. `undefined`: not known yet, which is not « none ». */
  hasArchived: () => boolean | undefined;
  /** `false`: the body waits for something else than the records (a stored sort), so nothing is drawn yet. */
  bodyReady?: boolean;
  errorTitle?: MessageKey;
  /** While set, `bar` takes the place of the toolbar and the chips. `⌘F` calls `clear` to bring them back. */
  bulk?: { bar: ReactNode; clear: () => void } | undefined;
  /** Moves the focus into the body: `↓` or `Échap` in the search field, or the bulk bar gone with the focus. */
  onFocusBody: () => void;
  apiRef?: RefObject<ListFrameApi | null>;
  /** The body has its own look without a record (the empty columns of a board): only « no result » and errors replace it. */
  drawsNone?: boolean;
  /** The table or the board. `block` takes the place of its records: an error, no result, only archived ones. */
  children: (block: ReactNode | undefined) => ReactNode;
}

/**
 * What surrounds the records of a list, whatever draws them (kit-ux.md §1, clients-ux.md §16): the toolbar (search,
 * filters, archived switch, count), the filter chips, the empty and error states, `⌘F` and the live region.
 */
export function ListFrame<T>({
  query,
  onPatch,
  filters,
  archivable,
  debounceMs,
  shown,
  total,
  hasArchived,
  bodyReady = true,
  status = "ready",
  onRetry,
  errorTitle = "table.error.title",
  errorDetail,
  empty,
  searchPlaceholder = "table.search.placeholder",
  itemNoun,
  bulk,
  onFocusBody,
  apiRef,
  drawsNone = false,
  children,
}: ListFrameProps<T>) {
  const searchRef = useRef<HTMLInputElement>(null);
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const [announcement, setAnnouncement] = useState("");
  if (apiRef) apiRef.current = { announce: setAnnouncement };

  // ---- Announcements ------------------------------------------------------------------------------------------

  // A change the user made (search, filter, archived switch): the result count is announced once it settles.
  const [countTick, setCountTick] = useState(0);
  const userPatch: typeof onPatch = (change) => {
    setCountTick((tick) => tick + 1);
    onPatch(change);
  };

  // ---- Derived state ------------------------------------------------------------------------------------------

  const { filtered, byFilters } = isQueryFiltered(query, filters);
  const ready = status === "ready";
  const nounFor = (n: number) => {
    const form = plural.select(n) === "one" ? "one" : "other";
    return t(itemNoun ? itemNoun[form] : (`table.count.noun.${form}` as MessageKey));
  };
  const count = !ready
    ? ""
    : filtered && total !== undefined
      ? t("table.count.filtered", { count: formatInteger(shown), total: formatInteger(total), noun: nounFor(total) })
      : t("table.count", { count: formatInteger(shown), noun: nounFor(shown) });
  const noneShown = shown === 0 && !filtered && (total ?? 0) === 0;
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

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [focusSection, setFocusSection] = useState<string | null>(null);
  const setFilter = (id: string, value: FilterValue | undefined) => {
    const { [id]: _old, ...others } = query.filters;
    userPatch({ filters: value === undefined ? others : { ...others, [id]: value } });
  };
  /** The filters in the toolbar; the others are the popover's and the chips'. */
  const segmented = filters.filter(isInToolbar);
  const listed = filters.filter((def) => !isInToolbar(def));
  /** The filter values without those of `cleared`: the value of a filter that is not offered here stays. */
  const without = (cleared: readonly FilterDef<T>[]) => {
    const ids = new Set(cleared.map((def) => def.id));
    return Object.fromEntries(Object.entries(query.filters).filter(([id]) => !ids.has(id)));
  };
  const clearListed = () => userPatch({ filters: without(listed) });

  const focusSearch = useCallback(() => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);

  // ⌘F: the bulk bar hides the field, so a selection is cleared first (kit-ux.md §1.5).
  const pendingSearchFocus = useRef(false);
  usePageFilter(() => {
    if (bulk) {
      pendingSearchFocus.current = true;
      bulk.clear();
    } else focusSearch();
  });
  // When the bulk bar leaves: ⌘F's search focus, else, if it held focus (a bulk action removed the rows), the body.
  const isBulk = bulk !== undefined;
  const wasBulk = useRef(isBulk);
  const latestFocusBody = useRef(onFocusBody);
  latestFocusBody.current = onFocusBody;
  useEffect(() => {
    const left = wasBulk.current && !isBulk;
    wasBulk.current = isBulk;
    if (!left) return;
    if (pendingSearchFocus.current) {
      pendingSearchFocus.current = false;
      focusSearch();
    } else if (document.activeElement === document.body) latestFocusBody.current();
  }, [isBulk, focusSearch]);

  // ---- Body ---------------------------------------------------------------------------------------------------

  if (ready && bodyReady && noneShown && archived === false && empty !== undefined) {
    // Centred in the room there is.
    return <div className="flex min-h-0 flex-1 flex-col justify-center">{empty}</div>;
  }

  let block: ReactNode;
  if (status === "error") {
    block = (
      <CompactBlock
        alert
        icon={<CircleAlert className="mb-2 size-[1.5rem] text-destructive" aria-hidden="true" />}
        title={t(errorTitle)}
        text={errorDetail}
        action={onRetry && { label: t("table.error.retry"), onClick: onRetry }}
      />
    );
  } else if (ready && !bodyReady) {
    // The stored sort is being read: no flash of the default order (kit-ux.md §1.2).
    block = <div className="flex-1" />;
  } else if (ready && shown === 0 && (filtered || !drawsNone)) {
    if (filtered) {
      block = (
        <CompactBlock
          title={t("table.empty.filtered.title")}
          text={t("table.empty.filtered.text")}
          action={{
            label: t(byFilters ? "table.empty.filtered.clear_filters" : "table.empty.filtered.clear_search"),
            onClick: () => {
              userPatch(byFilters ? { filters: without(filters), search: "" } : { search: "" });
              focusSearch();
            },
          }}
        />
      );
    } else if (!query.showArchived && archived) {
      block = (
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
      block = (
        <p className="corps flex flex-1 items-center justify-center py-10 text-muted-foreground">
          {t("table.empty.none")}
        </p>
      );
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {bulk ? (
        bulk.bar
      ) : (
        <TableToolbar
          searchRef={searchRef}
          search={query.search}
          debounceMs={debounceMs}
          placeholder={t(searchPlaceholder)}
          onSearch={(search) => userPatch({ search })}
          onLeave={onFocusBody}
          disabled={!ready}
          count={count}
          archived={
            archivable
              ? { checked: query.showArchived, onChange: (showArchived) => userPatch({ showArchived }) }
              : undefined
          }
          segmented={
            segmented.length > 0 &&
            segmented.map((def) => {
              const value = query.filters[def.id];
              return (
                <SegmentedControl
                  key={def.id}
                  label={t(def.label)}
                  disabled={!ready}
                  value={(Array.isArray(value) && value[0]) || ""}
                  segments={[{ value: "", label: t("table.filter.all") }, ...def.options]}
                  onChange={(next) => setFilter(def.id, next === "" ? undefined : [next])}
                />
              );
            })
          }
          filter={
            listed.length > 0 && (
              <FilterPopover
                filters={listed}
                values={query.filters}
                onChange={setFilter}
                onClearAll={clearListed}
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
          filters={listed}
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
            clearListed();
            filterButtonRef.current?.focus();
          }}
        />
      )}
      {children(block)}
      <div role="status" className="sr-only">
        {announcement}
      </div>
    </div>
  );
}
