/** The reads, filters and columns of the list of matters (matters-ux.md §1). */
import { useMemo } from "react";
import type { RefSemantic, RefValue_Serialize } from "@/bindings";
import type { FilterDef } from "@/components/ui-kit";
import { t } from "@/i18n";
import { filterOptions } from "@/lib/reference/filterOptions";
import { useRefList } from "@/lib/reference/useRefList";
import { searchAllClients } from "../../clients/search";
import { isNotFound } from "../../contacts/errors";
import { listStatus } from "../../contacts/lists/ContactList";
import { searchStatus, useSearchedRows } from "../../contacts/lists/useSearchedRows";
import { chosenIds, type ListViewState } from "../../contacts/listViewState";
import { useRecord } from "../../contacts/queries";
import { type MatterRow, useMatterList } from "../queries";
import { matterColumns } from "./columns";

const NO_ROWS: readonly MatterRow[] = [];
const NO_VALUES: readonly RefValue_Serialize[] = [];

export function useMatterListPage(view: ListViewState) {
  const statusList = useRefList("matter_status");
  const areaList = useRefList("practice_area");
  const statuses = statusList.data ?? NO_VALUES;
  const semantics = chosenIds(view, "state") as RefSemantic[];
  const statusIds = chosenIds(view, "status");
  const areaIds = chosenIds(view, "area");
  const clientId = chosenIds(view, "client")[0];
  const searched =
    view.search.trim() !== "" ||
    semantics.length > 0 ||
    statusIds.length > 0 ||
    areaIds.length > 0 ||
    clientId !== undefined;

  const all = useMatterList({ archived: true });
  const found = useMatterList(
    { query: view.search, clientId, semantics, statusIds, areaIds, archived: view.showArchived },
    { enabled: searched },
  );
  const { rows, inScope, archivedCount, reads } = useSearchedRows({
    all,
    found,
    searched,
    showArchived: view.showArchived,
  });

  // The filter holds the id: the name is read, so that it follows a rename and outlives the page.
  const client = useRecord("client", clientId ?? "", { enabled: clientId !== undefined });
  const unread = isNotFound(client.error) ? "contacts.gone.title" : "contacts.read_error.title";
  const clientName = client.data?.contact.display_name ?? t(client.isError ? unread : "table.loading");

  const columns = useMemo(() => matterColumns(statuses), [statuses]);
  const filters = useMemo<FilterDef<MatterRow>[]>(
    () => [
      {
        id: "state",
        label: "matters.filter.state",
        kind: "select",
        placement: "toolbar",
        options: [
          { value: "open", label: t("matters.filter.open") },
          { value: "closed", label: t("ref.semantic.closed") },
        ],
      },
      {
        id: "status",
        label: "clients.field.status",
        kind: "multi_select",
        options: filterOptions(statusList.data, statusIds),
      },
      {
        id: "area",
        label: "clients.column.area",
        kind: "multi_select",
        options: filterOptions(areaList.data, areaIds),
      },
      {
        id: "client",
        label: "clients.stage.client",
        kind: "record",
        placeholder: "matters.new.client_placeholder",
        selected: clientId === undefined ? null : { value: clientId, label: clientName },
        search: searchAllClients,
      },
    ],
    [statusList.data, areaList.data, statusIds, areaIds, clientId, clientName],
  );
  const { status, ...read } = listStatus([...reads, statusList, areaList]);

  return {
    columns,
    filters,
    rows: rows ?? NO_ROWS,
    searchPlaceholder: "matters.search",
    itemNoun: { one: "matters.noun.one", other: "matters.noun.other" },
    ...read,
    // The answer kept for another search is not one to show.
    status: searchStatus(rows, status),
    totalCount: inScope?.length,
    archivedCount,
  } as const;
}
