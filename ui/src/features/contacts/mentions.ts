/** `@` search sources (#51): live records first, archived ones only when asked, after them. */
import type { MentionCandidate, MentionSource, SearchOptions } from "@/components/editor/mentions/provider";
import { commands, unwrap } from "@/lib/ipc";
import { personName } from "./keys";

type Archived = "exclude" | "only";
export type Find = (query: string, archived: Archived, limit: number) => Promise<MentionCandidate[]>;

export async function searchLiveFirst(find: Find, query: string, { includeArchived, limit, signal }: SearchOptions) {
  const live = await find(query, "exclude", limit);
  if (!includeArchived || live.length >= limit || signal.aborted) return live;
  return [...live, ...(await find(query, "only", limit - live.length))];
}

const people: Find = async (query, archived, limit) => {
  const { rows } = await unwrap(commands.personList({ query, archived, limit }));
  return rows.map((row) => ({
    entity: "person",
    id: row.id,
    label: personName(row),
    ...(row.profession && { subtitle: row.profession }),
    archived: row.archived_at !== null,
  }));
};

const companies: Find = async (query, archived, limit) => {
  const { rows } = await unwrap(commands.companyList({ query, archived, limit }));
  return rows.map((row) => ({
    entity: "company",
    id: row.id,
    label: row.name,
    ...(row.legal_form && { subtitle: row.legal_form }),
    archived: row.archived_at !== null,
  }));
};

export const personMentionSource: MentionSource = {
  entity: "person",
  search: (query, options) => searchLiveFirst(people, query, options),
};

export const companyMentionSource: MentionSource = {
  entity: "company",
  search: (query, options) => searchLiveFirst(companies, query, options),
};
