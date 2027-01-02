import { useMemo, useRef } from "react";

interface Read<Row> {
  data: readonly Row[] | undefined;
  isError: boolean;
  isPlaceholderData: boolean;
  error: unknown;
  refetch: () => unknown;
}

/** The answer kept for another search is not one to show: with no rows yet, « ready » is still loading. */
export const searchStatus = <S extends string>(rows: readonly unknown[] | undefined, status: S) =>
  rows === undefined && status === "ready" ? "loading" : status;

/**
 * The rows of a list read twice (contacts-ux.md §1.4): `all` has every record, archived ones included, for the counts
 * and for the table while nothing is searched; `found` has the server's answer to the search and the filters.
 */
export function useSearchedRows<Row extends { archived_at: string | null }>({
  all,
  found,
  searched,
  showArchived,
  waiting = false,
  scope = "",
}: {
  all: Read<Row>;
  found: Read<Row>;
  searched: boolean;
  showArchived: boolean;
  /** The search is about to be replaced: the rows on screen are not those to keep meanwhile. */
  waiting?: boolean;
  /** What the rows belong to: another scope does not start on those of the one before. */
  scope?: string;
}) {
  const [inScope, archivedCount] = useMemo(() => {
    const live = all.data?.filter((row) => row.archived_at === null);
    return [showArchived ? all.data : live, all.data && live && all.data.length - live.length];
  }, [all.data, showArchived]);

  // The rows shown last stay while a new search runs; a page reopened on a search has none and waits for its answer.
  const shown = useRef<readonly Row[]>(undefined);
  const shownIn = useRef(scope);
  if (shownIn.current !== scope) shown.current = undefined;
  shownIn.current = scope;
  const answer = !searched ? inScope : found.isPlaceholderData ? undefined : found.data;
  shown.current = waiting ? undefined : (answer ?? shown.current);

  return {
    /** The rows to show, `undefined` until there are some. */
    rows: shown.current,
    /** Every record under the archived switch. */
    inScope,
    archivedCount,
    // Over earlier rows, only a search's failure counts.
    reads: searched && (shown.current === undefined || found.isError) ? [all, found] : [all],
  };
}
