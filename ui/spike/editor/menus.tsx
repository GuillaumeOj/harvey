import { filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from "@blocknote/core";
import { type DefaultReactSuggestionItem, getDefaultReactSlashMenuItems } from "@blocknote/react";
import { Building2, CalendarDays, Folder, MessageSquareWarning, User } from "lucide-react";
import { addDays, isoDate } from "./dates";
import { ENTITY_LABELS, FAKE_ENTITIES, type MentionEntity } from "./fake-entities";
import type { HarveyEditor } from "./schema";

const ENTITY_ICONS: Record<MentionEntity, typeof User> = { person: User, company: Building2, matter: Folder };

/** BlockNote's built-in item keys (the type omits `key`, the items carry it). The callout goes after the last one. */
const CALLOUT_AFTER_KEYS = ["divider", "code_block", "paragraph"];

/** `/` menu: BlockNote's French items for the schema's blocks (no media), plus the custom callout. */
export function slashMenuItems(editor: HarveyEditor, query: string): DefaultReactSuggestionItem[] {
  const items = getDefaultReactSlashMenuItems(editor);
  // Found by key, not by the group label (it comes from the dictionary and changes with it). Group and position are
  // those of the last basic block found; when none is, the callout ends the menu.
  const keyOf = (item: DefaultReactSuggestionItem) => (item as { key?: string }).key;
  const anchorKey = CALLOUT_AFTER_KEYS.find((key) => items.some((item) => keyOf(item) === key));
  // No anchor key found: -1, not `findIndex(... === undefined)` (which would match an item that has no key).
  const anchor = anchorKey === undefined ? -1 : items.findIndex((item) => keyOf(item) === anchorKey);
  const callout: DefaultReactSuggestionItem = {
    title: "Encadré",
    subtext: "Information, attention, succès ou erreur",
    aliases: ["encadre", "callout", "info", "alerte", "note"],
    group: items[anchor]?.group ?? "Blocs de base",
    icon: <MessageSquareWarning size={18} />,
    onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "callout", props: { variant: "info" } }),
  };
  items.splice(anchor < 0 ? items.length : anchor + 1, 0, callout);
  return filterSuggestionItems(items, query);
}

function insertDate(editor: HarveyEditor, date: Date) {
  editor.insertInlineContent([{ type: "date", props: { date: isoDate(date) } }, " "]);
}

/** `@` menu: fictional people, companies and matters, then `@date`, `@aujourd'hui`, `@demain`. */
export function mentionMenuItems(editor: HarveyEditor, query: string): DefaultReactSuggestionItem[] {
  const today = new Date();
  const dates: DefaultReactSuggestionItem[] = [
    {
      title: "Aujourd'hui",
      subtext: isoDate(today).split("-").reverse().join("/"),
      aliases: ["aujourd'hui", "aujourdhui", "today"],
      group: "Dates",
      icon: <CalendarDays size={18} />,
      onItemClick: () => insertDate(editor, today),
    },
    {
      title: "Demain",
      subtext: isoDate(addDays(today, 1)).split("-").reverse().join("/"),
      aliases: ["demain", "tomorrow"],
      group: "Dates",
      icon: <CalendarDays size={18} />,
      onItemClick: () => insertDate(editor, addDays(today, 1)),
    },
    {
      title: "Date…",
      subtext: "Insère aujourd'hui ; cliquer sur la date pour la changer",
      aliases: ["date"],
      group: "Dates",
      icon: <CalendarDays size={18} />,
      onItemClick: () => insertDate(editor, today),
    },
  ];
  const entities = FAKE_ENTITIES.map((entity): DefaultReactSuggestionItem => {
    const Icon = ENTITY_ICONS[entity.entity];
    return {
      title: entity.label,
      group: ENTITY_LABELS[entity.entity],
      icon: <Icon size={18} />,
      onItemClick: () => editor.insertInlineContent([{ type: "mention", props: { ...entity } }, " "]),
    };
  });
  return filterSuggestionItems([...entities, ...dates], query);
}
