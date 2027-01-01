/** The reads of clients and prospects (#59). `entity_changed` refetches them (lib/query/entityEvents.ts). */
import { useQuery } from "@tanstack/react-query";
import type { ClientListFilter_Deserialize, ClientRow_Serialize, ClientStage } from "@/bindings";
import { commands, type IpcError, unwrap } from "@/lib/ipc";
import { listKey } from "../contacts/keys";
import { listParams, loadAll, PAGE_SIZE, useRecord } from "../contacts/queries";

export type ClientRow = ClientRow_Serialize;

/** The root of every list and count. */
export const CLIENT_LISTS = ["client", "list"] as const;

export type ClientListParams = {
  stage: ClientStage;
  query?: string;
  statusIds?: string[];
  areaIds?: string[];
  archived?: boolean;
};

const listFilter = ({ stage, statusIds = [], areaIds = [], ...search }: ClientListParams) =>
  ({
    ...listParams(search),
    stage,
    status_ids: statusIds,
    expected_area_ids: areaIds,
  }) satisfies ClientListFilter_Deserialize;

export const useClient = (id: string) => useRecord("client", id);

/** Every match, in the server's order (the page sorts). The previous rows of the same stage stay meanwhile. */
export function useClientList(params: ClientListParams, { enabled = true }: { enabled?: boolean } = {}) {
  const filter = listFilter(params);
  return useQuery<ClientRow[], IpcError>({
    queryKey: listKey("client", filter),
    queryFn: ({ signal }) =>
      loadAll((offset) => unwrap(commands.clientList({ ...filter, offset, limit: PAGE_SIZE })), signal),
    placeholderData: (previous, query) =>
      (query?.queryKey[2] as { stage?: ClientStage } | undefined)?.stage === filter.stage ? previous : undefined,
    enabled,
  });
}

/** How many records a stage has, without the rows. */
export function useClientCount(stage: ClientStage, archived = false) {
  const filter = { ...listFilter({ stage, archived }), limit: 1 };
  return useQuery<number, IpcError>({
    queryKey: listKey("client", filter),
    queryFn: async () => (await unwrap(commands.clientList(filter))).total,
  });
}
