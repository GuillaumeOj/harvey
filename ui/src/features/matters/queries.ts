/** The reads of matters and of their parties (#73). `entity_changed` refetches them (lib/query/entityEvents.ts). */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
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
};

const listFilter = ({ clientId, semantics = [], statusIds = [], areaIds = [], ...search }: MatterListParams) =>
  ({
    ...listParams(search),
    client_id: clientId ?? null,
    semantics,
    status_ids: statusIds,
    practice_area_ids: areaIds,
  }) satisfies MatterListFilter_Deserialize;

export const previewKey = (clientId: string | null, areaId: string | null) =>
  ["matter", "preview", { client_id: clientId, practice_area_id: areaId }] as const;
export const partiesKey = (matterId: string) => ["matter_party", "list", matterId] as const;

export const useMatter = (id: string) => useRecord("matter", id);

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

/** How many matters match, without the rows. */
export function useMatterCount(params: MatterListParams = {}, { enabled = true }: { enabled?: boolean } = {}) {
  const filter = { ...listFilter(params), limit: 1 };
  return useQuery<number, IpcError>({
    queryKey: listKey("matter", filter),
    queryFn: async () => (await unwrap(commands.matterList(filter))).total,
    enabled,
  });
}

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
