/** What the Clients and the Prospects lists share: the reads, the filters and the columns (clients-ux.md §1). */
import { useMemo } from "react";
import type { ClientStage, RefValue_Serialize } from "@/bindings";
import type { FilterDef } from "@/components/ui-kit";
import { t } from "@/i18n";
import { useRefList } from "@/lib/reference/useRefList";
import { listStatus } from "../../contacts/lists/ContactList";
import { useSearchedRows } from "../../contacts/lists/useSearchedRows";
import type { ListViewState } from "../../contacts/listViewState";
import { type ClientRow, useClientList } from "../queries";
import { clientColumns } from "./columns";

type RefValue = RefValue_Serialize;

const NO_ROWS: readonly ClientRow[] = [];
const NO_VALUES: readonly RefValue[] = [];
const NO_IDS: string[] = [];

/** Active, or deactivated but still in use. No prospect can have a `converted` status. */
export const isOffered = (value: RefValue, stage: ClientStage): boolean =>
  (value.active || value.in_use) && !(stage === "prospect" && value.semantic === "converted");

/**
 * The options of a filter, in list order; a chosen value stays even when it is not offered any more. One deleted from
 * the list comes last, so that its chip never shows an id. `values` is `undefined` until the list is read.
 */
function options(values: readonly RefValue[] | undefined, chosen: readonly string[], stage: ClientStage) {
  const known = (values ?? [])
    .filter((value) => isOffered(value, stage) || chosen.includes(value.id))
    .map(({ id, label, active }) => ({ value: id, label: active ? label : `${label} · ${t("form.inactive")}` }));
  const unknown = chosen
    .filter((id) => !known.some((option) => option.value === id))
    .map((id) => ({ value: id, label: t(values ? "contacts.gone.title" : "table.loading") }));
  return [...known, ...unknown];
}

const chosenIds = (view: ListViewState, filter: string): string[] => {
  const value = view.filters[filter];
  return Array.isArray(value) ? value : NO_IDS;
};

export function useClientListPage(
  stage: ClientStage,
  view: ListViewState,
  {
    waiting = false,
    board = false,
  }: {
    /** The view is about to change (a link with a status): the list shows as loading until it has. */
    waiting?: boolean;
    /** For the kanban: the status filter and the archived switch are the table's, and do not reach it (§2). */
    board?: boolean;
  } = {},
) {
  const statusList = useRefList(stage === "prospect" ? "prospect_status" : "client_status");
  const areaList = useRefList("practice_area");
  const statuses = statusList.data ?? NO_VALUES;
  const statusIds = board ? NO_IDS : chosenIds(view, "status");
  const showArchived = !board && view.showArchived;
  const areaIds = chosenIds(view, "area");
  const searched = view.search.trim() !== "" || statusIds.length > 0 || areaIds.length > 0;

  const all = useClientList({ stage, archived: true });
  const found = useClientList(
    { stage, query: view.search, statusIds, areaIds, archived: showArchived },
    { enabled: searched && !waiting },
  );
  const { rows, inScope, archivedCount, reads } = useSearchedRows({
    all,
    found,
    searched,
    showArchived,
    waiting,
    view: board ? "board" : "table",
  });

  const columns = useMemo(() => clientColumns(statuses), [statuses]);
  const filters = useMemo<FilterDef<ClientRow>[]>(() => {
    const area: FilterDef<ClientRow> = {
      id: "area",
      label: "clients.column.area",
      kind: "multi_select",
      options: options(areaList.data, areaIds, stage),
    };
    if (board) return [area];
    return [
      {
        id: "status",
        label: "clients.field.status",
        kind: "multi_select",
        options: options(statusList.data, statusIds, stage),
      },
      area,
    ];
  }, [statusList.data, areaList.data, statusIds, areaIds, stage, board]);
  const { status, ...read } = listStatus([...reads, statusList, areaList]);

  return {
    columns,
    statuses,
    list: {
      rows: rows ?? NO_ROWS,
      filters,
      view,
      searchPlaceholder: "clients.search",
      itemNoun: { one: `clients.noun.${stage}.one`, other: `clients.noun.${stage}.other` },
      ...read,
      // The answer kept for another search is not one to show.
      status: (waiting || rows === undefined) && status === "ready" ? "loading" : status,
      totalCount: inScope?.length,
      archivedCount,
    },
  } as const;
}
