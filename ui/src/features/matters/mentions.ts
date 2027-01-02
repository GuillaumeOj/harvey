/** The `@` search of matters (#73 decision 31): « référence · titre », live ones first. */
import type { MentionSource } from "@/components/editor/mentions/provider";
import { commands, unwrap } from "@/lib/ipc";
import { type Find, searchLiveFirst } from "../contacts/mentions";

/** The longest label a mention stores, in characters as the server counts them (code points). */
const MAX_LABEL = 200;

export function mentionLabel({ reference, title }: { reference: string; title: string }): string {
  const characters = [...`${reference} · ${title}`];
  if (characters.length <= MAX_LABEL) return characters.join("");
  return `${characters.slice(0, MAX_LABEL - 1).join("")}…`;
}

const matters: Find = async (query, archived, limit) => {
  const { rows } = await unwrap(commands.matterList({ query, archived, limit }));
  return rows.map((row) => ({
    entity: "matter",
    id: row.id,
    label: mentionLabel(row),
    subtitle: row.client.display_name,
    archived: row.archived_at !== null,
  }));
};

export const matterMentionSource: MentionSource = {
  entity: "matter",
  search: (query, options) => searchLiveFirst(matters, query, options),
};
