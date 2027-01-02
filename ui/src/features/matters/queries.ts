/** The reads of matters and of their parties (#73). `entity_changed` refetches them (lib/query/entityEvents.ts). */
import { keepPreviousData, type QueryClient, useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type {
  MatterListFilter_Deserialize,
  MatterParty_Serialize,
  MatterRow_Serialize,
  NumberingPreview_Serialize,
  RefSemantic,
} from "@/bindings";
import { commands, type IpcError, unwrap } from "@/lib/ipc";
import { listKey } from "../contacts/keys";
import { listParams, loadAll, PAGE_SIZE, useRecord } from "../contacts/queries";

export type MatterRow = MatterRow_Serialize;
export type MatterParty = MatterParty_Serialize;

export type MatterListParams = {
  query?: string;
  clientId?: string | undefined;
  /** « Ouverts / Clos »; `[]` for both. */
  semantics?: RefSemantic[];
  statusIds?: string[];
  areaIds?: string[];
  archived?: boolean;
  /** The server's order, by reference and ascending by default. */
  sort?: MatterListFilter_Deserialize["sort"];
  direction?: MatterListFilter_Deserialize["direction"];
};

const listFilter = ({
  clientId,
  semantics = [],
  statusIds = [],
  areaIds = [],
  sort,
  direction,
  ...search
}: MatterListParams) =>
  ({
    ...listParams(search),
    ...(sort && { sort }),
    ...(direction && { direction }),
    client_id: clientId ?? null,
    semantics,
    status_ids: statusIds,
    practice_area_ids: areaIds,
  }) satisfies MatterListFilter_Deserialize;

export const previewKey = (clientId: string | null, areaId: string | null) =>
  ["matter", "preview", { client_id: clientId, practice_area_id: areaId }] as const;
export const partiesKey = (matterId: string) => ["matter_party", "list", matterId] as const;

export const useMatter = (id: string) => useRecord("matter", id);

/**
 * Records that the matter was opened (#74), once for the life of the caller. A read of its own, whose answer is
 * dropped: the page waits for it neither with the matter in the cache nor without, and a failure changes nothing.
 */
export function useRecordOpening(id: string): void {
  const recorded = useRef<string>(undefined);
  useEffect(() => {
    if (recorded.current === id) return;
    recorded.current = id;
    void unwrap(commands.matterGet(id, { record_recent: true })).catch(() => {});
  }, [id]);
}

/** Every match, in the server's order (the page sorts). The previous rows of the same client stay meanwhile. */
export function useMatterList(params: MatterListParams = {}, { enabled = true }: { enabled?: boolean } = {}) {
  const filter = listFilter(params);
  return useQuery<MatterRow[], IpcError>({
    queryKey: listKey("matter", filter),
    queryFn: ({ signal }) =>
      loadAll((offset) => unwrap(commands.matterList({ ...filter, offset, limit: PAGE_SIZE })), signal),
    placeholderData: (previous, query) =>
      (query?.queryKey[2] as { client_id?: string | null } | undefined)?.client_id === filter.client_id
        ? previous
        : undefined,
    enabled,
  });
}

const countQuery = (params: MatterListParams) => {
  const filter = { ...listFilter(params), limit: 1 };
  return {
    queryKey: listKey("matter", filter),
    queryFn: async () => (await unwrap(commands.matterList(filter))).total,
  };
};

/** How many matters match, without the rows. */
export function useMatterCount(params: MatterListParams = {}, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery<number, IpcError>({ ...countQuery(params), enabled });
}

/** The count as it is now, for what is about to be done with it. */
export const fetchMatterCount = (client: QueryClient, params: MatterListParams): Promise<number> =>
  client.fetchQuery({ ...countQuery(params), staleTime: 0, retry: false });

/**
 * The reference a new matter would get. Not asked before a client is chosen. Each choice has its own key, so a late
 * answer never shows for another one; the answer of the previous choice stays meanwhile, as placeholder data.
 */
export function useReferencePreview(clientId: string | null, areaId: string | null) {
  return useQuery<NumberingPreview_Serialize, IpcError>({
    queryKey: previewKey(clientId, areaId),
    queryFn: () => unwrap(commands.matterReferencePreview(clientId, areaId)),
    placeholderData: keepPreviousData,
    enabled: clientId !== null,
  });
}

/** The parties of a matter, in the server's order. */
export function useMatterParties(matterId: string) {
  return useQuery<MatterParty[], IpcError>({
    queryKey: partiesKey(matterId),
    queryFn: () => unwrap(commands.matterPartyList(matterId)),
  });
}
