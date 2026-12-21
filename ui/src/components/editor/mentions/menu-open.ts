const OPENING = /[\s([{«"'‘“]/;

/**
 * Whether the `@` menu may open after `before`, the text of the block up to the caret (the typed `@` included or not):
 * at the start of a block or after a space or an opening bracket or quote, never inside a word (`a@b.fr`).
 */
export function canOpenMentionMenu(before: string): boolean {
  const text = before.endsWith("@") ? before.slice(0, -1) : before;
  const last = text.slice(-1);
  return last === "" || OPENING.test(last);
}
