/**
 * The `/` menu's items (spec §3.5, ux-notes §3): exactly 13 items, in this order and in three groups, French labels
 * and aliases from `locale/fr.ts`. Pure functions over BlockNote's default items: emoji, media, headings 4–6 and
 * toggle headings are left out (the schema has most of them removed anyway), the callout is added. Icons and the row
 * rendering belong to the component.
 */
import { getDefaultSlashMenuItems, insertOrUpdateBlockForSlashMenu } from "@blocknote/core";
import type { DefaultSuggestionItem } from "@blocknote/core/extensions";
import { harveyFr } from "./locale/fr";
import type { HarveyEditor } from "./schema";

/** Item keys, in menu order. All but `callout` are BlockNote's own keys. */
export const SLASH_MENU_KEYS = [
  "paragraph",
  "heading",
  "heading_2",
  "heading_3",
  "bullet_list",
  "numbered_list",
  "check_list",
  "toggle_list",
  "quote",
  "callout",
  "code_block",
  "table",
  "divider",
] as const;

export type SlashMenuKey = (typeof SLASH_MENU_KEYS)[number];

/**
 * Markdown shortcut shown on the right of a row (ux-notes §3), only where BlockNote 0.57 has the input rule (checked in
 * its block specs: `#`…`###`, `-`/`*`/`+`, `1.`, `[]`, `>`, ```` ``` ````, `---`). None for Texte, Liste dépliable,
 * Encadré, Tableau.
 */
export const MARKDOWN_HINTS: Partial<Record<SlashMenuKey, string>> = {
  heading: "#",
  heading_2: "##",
  heading_3: "###",
  bullet_list: "-",
  numbered_list: "1.",
  check_list: "[]",
  quote: ">",
  code_block: "```",
  divider: "---",
};

export type HarveySlashMenuItem = Omit<DefaultSuggestionItem, "key"> & {
  key: SlashMenuKey;
  group: string;
  /** Markdown shortcut that creates the same block, when there is one. */
  hint?: string;
};

function isMenuKey(key: string): key is SlashMenuKey {
  return (SLASH_MENU_KEYS as readonly string[]).includes(key);
}

/**
 * Harvey's items from BlockNote's default ones (as `getDefaultSlashMenuItems` returns them) plus the callout, whose
 * click runs `insertCallout`. Keys BlockNote does not provide (a block missing from the schema) are skipped.
 */
export function buildSlashMenuItems(
  defaults: readonly DefaultSuggestionItem[],
  insertCallout: () => void,
): HarveySlashMenuItem[] {
  const byKey = new Map<SlashMenuKey, Omit<DefaultSuggestionItem, "key">>();
  for (const item of defaults) if (isMenuKey(item.key)) byKey.set(item.key, item);
  const { callout } = harveyFr.slashMenu;
  byKey.set("callout", { ...callout, aliases: [...callout.aliases], onItemClick: insertCallout });
  const items: HarveySlashMenuItem[] = [];
  for (const key of SLASH_MENU_KEYS) {
    const item = byKey.get(key);
    if (!item) continue;
    const hint = MARKDOWN_HINTS[key];
    // BlockNote's keyboard-shortcut badge is replaced by the Markdown hint.
    const { badge: _badge, ...rest } = item;
    items.push({ ...rest, key, group: item.group ?? "", ...(hint ? { hint } : {}) });
  }
  return items;
}

/** The `/` menu items of `editor`; `defaults` are BlockNote's (the React ones carry the icons). */
export function getSlashMenuItems(
  editor: HarveyEditor,
  defaults: readonly DefaultSuggestionItem[] = getDefaultSlashMenuItems(editor),
): HarveySlashMenuItem[] {
  return buildSlashMenuItems(defaults, () => {
    insertOrUpdateBlockForSlashMenu(editor, { type: "callout", props: { variant: "info" } });
  });
}

/** Lower case, without accents or extra spaces: « Liste À  puces » → « liste a puces ». */
export function normaliseSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Items whose label or an alias contains `query`, ignoring accents and case (`liste a puce` finds « Liste à puces »).
 * Order is kept, so groups stay together and a group with no hit disappears.
 */
export function filterSlashMenuItems<T extends { title: string; aliases?: readonly string[] }>(
  items: readonly T[],
  query: string,
): T[] {
  const wanted = normaliseSearch(query);
  if (!wanted) return [...items];
  return items.filter((item) => searchTexts(item).some((text) => text.includes(wanted)));
}

/** Normalised label and aliases, computed once per item (the filter runs on every keystroke). */
const searchTextCache = new WeakMap<object, string[]>();
function searchTexts(item: { title: string; aliases?: readonly string[] }): string[] {
  let texts = searchTextCache.get(item);
  if (!texts) {
    texts = [item.title, ...(item.aliases ?? [])].map(normaliseSearch);
    searchTextCache.set(item, texts);
  }
  return texts;
}
