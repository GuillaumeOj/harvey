import { keepPreviousData, type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { CompanyRow_Serialize, PersonRow_Serialize } from "@/bindings";
import { commands, type IpcError, unwrap } from "@/lib/ipc";
import { API } from "./api";
import { isNotFound } from "./errors";
import { forget, isGone } from "./gone";
import { detailKey, listKey, type RecordEntity, type RecordRef, type Records } from "./keys";

/** The most rows one `*_list` call returns. */
export const PAGE_SIZE = 500;

export type PersonRow = PersonRow_Serialize;
export type CompanyRow = CompanyRow_Serialize;

/** Every match: the first page, then the others in parallel up to `total`. One failed page fails the whole read. */
export async function loadAll<Row extends { id: string }>(
  page: (offset: number) => Promise<{ rows: Row[]; total: number }>,
  signal: AbortSignal,
): Promise<Row[]> {
  const first = await page(0);
  // A newer search or an invalidation superseded this read: the other pages are not worth asking for.
  signal.throwIfAborted();
  const offsets: number[] = [];
  for (let offset = PAGE_SIZE; offset < first.total; offset += PAGE_SIZE) offsets.push(offset);
  const rest = await Promise.all(offsets.map(page));
  // A write between two pages can move a row from one to the next.
  const rows = new Map<string, Row>();
  for (const { rows: chunk } of [first, ...rest]) for (const row of chunk) rows.set(row.id, row);
  return [...rows.values()];
}

export type PersonListParams = { query?: string; archived?: boolean };
export type CompanyListParams = PersonListParams & { legal_forms?: string[] };

export const listParams = ({ query = "", archived = false }: PersonListParams) => ({
  query: query.trim(),
  archived: archived ? ("include" as const) : ("exclude" as const),
});

/** Every person matching the search, in the server's order (the page sorts). The previous rows stay meanwhile. */
export function usePersonList(params: PersonListParams = {}) {
  const filter = listParams(params);
  return useQuery<PersonRow[], IpcError>({
    queryKey: listKey("person", filter),
    queryFn: ({ signal }) =>
      loadAll((offset) => unwrap(commands.personList({ ...filter, offset, limit: PAGE_SIZE })), signal),
    placeholderData: keepPreviousData,
  });
}

/** How many persons there are, without the rows (ux §1.4). Companies count the rows of their one full list. */
export function usePersonCount(archived: boolean) {
  const filter = { ...listParams({ archived }), limit: 1 };
  return useQuery<number, IpcError>({
    queryKey: listKey("person", filter),
    queryFn: async () => (await unwrap(commands.personList(filter))).total,
  });
}

export function useCompanyList(params: CompanyListParams = {}, { enabled = true }: { enabled?: boolean } = {}) {
  const filter = { ...listParams(params), legal_forms: params.legal_forms ?? [] };
  return useQuery<CompanyRow[], IpcError>({
    queryKey: listKey("company", filter),
    queryFn: ({ signal }) =>
      loadAll((offset) => unwrap(commands.companyList({ ...filter, offset, limit: PAGE_SIZE })), signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

async function fetchRecord<E extends RecordEntity>(ref: RecordRef<E>): Promise<Records[E]> {
  try {
    return await API[ref.entity].get(ref.id);
  } catch (error) {
    if (isNotFound(error)) forget(ref);
    throw error;
  }
}

/** Drops the cached record of a deleted one once nothing shows it, so a return to its page reads `not_found`. */
function dropIfGone(client: QueryClient, ref: RecordRef<RecordEntity>): void {
  if (isGone(ref) && client.getQueryData(detailKey(ref)) !== undefined) {
    client.removeQueries({ queryKey: detailKey(ref), exact: true });
  }
}

export function useRecord<E extends RecordEntity>(
  entity: E,
  id: string,
  { enabled = true }: { enabled?: boolean } = {},
) {
  const client = useQueryClient();
  useEffect(() => () => dropIfGone(client, { entity, id }), [client, entity, id]);
  return useQuery<Records[E], IpcError>({
    queryKey: detailKey({ entity, id }),
    queryFn: () => fetchRecord({ entity, id }),
    // While this window deletes the record shown, no refetch: the page must not turn into « élément supprimé ».
    enabled: (query) => enabled && !(isGone({ entity, id }) && query.state.data !== undefined),
  });
}

export const usePerson = (id: string) => useRecord("person", id);
export const useCompany = (id: string) => useRecord("company", id);
