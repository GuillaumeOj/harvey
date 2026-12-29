import { openLink } from "@/lib/open-link";
import type { MentionTarget } from "./provider";

/** Opens the entity a mention points at: `harvey://{entity}/{id}`, which #48 routes inside the app. */
export function openMention(target: MentionTarget): Promise<void> {
  return openLink(`harvey://${target.entity}/${target.id}`);
}
