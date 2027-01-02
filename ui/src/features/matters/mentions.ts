/** The `@` search of matters (#73 decision 31): « référence · titre », live ones first. */
import type { MentionSource } from "@/components/editor/mentions/provider";
import { MAX_LABEL_CHARS } from "@/components/editor/mentions/sanitise";
import { commands, unwrap } from "@/lib/ipc";
import { type Find, searchLiveFirst } from "../contacts/mentions";

export function mentionLabel({ reference, title }: { reference: string; title: string }): string {
  const characters = [...`${reference} · ${title}`];
  if (characters.length <= MAX_LABEL_CHARS) return characters.join("");
  return `${characters.slice(0, MAX_LABEL_CHARS - 1).join("")}…`;
}

const matters: Find = async (query, archived, limit) => {
  // The latest opened first. The server sorts references as text (`2026-10000` before `2026-9999`): with `limit`, the
  // newest matters would be missing.
  const { rows } = await unwrap(
    commands.matterList({ query, archived, limit, sort: "opened_date", direction: "desc" }),
  );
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
