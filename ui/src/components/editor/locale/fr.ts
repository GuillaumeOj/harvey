/**
 * French strings of the editor (spec §3.6). Editor-local on purpose: the app's i18n module belongs to #40.
 *
 * - `blockNoteFr`: BlockNote 0.57's `fr` dictionary with every gap of ADR-006 filled (missing keys, strings left in
 *   English, typos, wrong shortcut hints) and Harvey's wording for the `/` menu (spec §3.5, ux-notes §3). A test fails
 *   when a key of BlockNote's `en` is missing here or still identical to English, outside a commented exception list.
 * - `harveyFr`: see `harvey.ts`.
 */
import type { Dictionary } from "@blocknote/core";
import { fr } from "@blocknote/core/locales";
import { PLACEHOLDER, SLASH_MENU_GROUPS } from "./harvey";

export { harveyFr, pasteNoticeText, SLASH_MENU_GROUPS } from "./harvey";

const { text, lists, blocks } = SLASH_MENU_GROUPS;

/** Entries of removed blocks (media, page break, toggle headings, headings 4–6, emoji) are translated anyway. */
export const blockNoteFr: Dictionary = {
  ...fr,
  slash_menu: {
    ...fr.slash_menu,
    paragraph: {
      title: "Texte",
      subtext: "Paragraphe de texte",
      aliases: ["texte", "paragraphe", "p", "text", "paragraph"],
      group: text,
    },
    heading: {
      title: "Titre 1",
      subtext: "Titre de premier niveau",
      aliases: ["titre 1", "titre1", "h1", "h", "heading"],
      group: text,
    },
    heading_2: {
      title: "Titre 2",
      subtext: "Titre de section",
      aliases: ["titre 2", "titre2", "h2", "sous-titre"],
      group: text,
    },
    heading_3: {
      title: "Titre 3",
      subtext: "Titre de sous-section",
      aliases: ["titre 3", "titre3", "h3", "sous-titre"],
      group: text,
    },
    bullet_list: {
      title: "Liste à puces",
      subtext: "Liste non numérotée",
      aliases: ["liste à puces", "puces", "liste", "ul", "li", "bullet"],
      group: lists,
    },
    numbered_list: {
      title: "Liste numérotée",
      subtext: "Liste numérotée dans l'ordre",
      aliases: ["liste numérotée", "numéros", "liste", "ol", "li"],
      group: lists,
    },
    check_list: {
      title: "Liste de tâches",
      subtext: "Liste avec des cases à cocher",
      aliases: ["liste de tâches", "tâches", "cases à cocher", "todo", "checklist", "liste"],
      group: lists,
    },
    toggle_list: {
      title: "Liste dépliable",
      subtext: "Élément qui se replie pour masquer son contenu",
      aliases: ["liste dépliable", "liste repliable", "repliable", "dépliable", "toggle", "liste"],
      group: lists,
    },
    quote: {
      title: "Citation",
      subtext: "Citation ou extrait",
      aliases: ["citation", "extrait", "quote", "blockquote", "bq"],
      group: blocks,
    },
    code_block: {
      title: "Code",
      subtext: "Bloc de code",
      aliases: ["code", "bloc de code", "pre"],
      group: blocks,
    },
    table: {
      title: "Tableau",
      subtext: "Tableau avec une ligne d'en-tête",
      aliases: ["tableau", "grille", "table"],
      group: blocks,
    },
    divider: {
      title: "Séparateur",
      subtext: "Ligne de séparation entre deux blocs",
      aliases: ["séparateur", "ligne", "trait", "hr", "divider"],
      group: blocks,
    },
    heading_4: { ...fr.slash_menu.heading_4, group: text },
    heading_5: { ...fr.slash_menu.heading_5, group: text },
    heading_6: { ...fr.slash_menu.heading_6, group: text },
    page_break: { ...fr.slash_menu.page_break, aliases: ["saut de page", "saut", "page"] },
    image: { ...fr.slash_menu.image, title: "Image", aliases: ["image", "photo", "img"] },
    video: { ...fr.slash_menu.video, aliases: ["vidéo", "film"] },
    audio: { ...fr.slash_menu.audio, title: "Son", aliases: ["son", "audio"] },
    emoji: { ...fr.slash_menu.emoji, title: "Émoji", aliases: ["émoji", "émoticône", "smiley"] },
  },
  placeholders: {
    ...fr.placeholders,
    default: PLACEHOLDER,
    emptyDocument: PLACEHOLDER,
    heading: "Titre",
    toggleListItem: "Élément dépliable",
  },
  code_block: { ...fr.code_block, ok_button_text: "Valider" },
  color_picker: {
    ...fr.color_picker,
    colors: { ...fr.color_picker.colors, default: "Par défaut" },
  },
  formatting_toolbar: {
    ...fr.formatting_toolbar,
    underline: { ...fr.formatting_toolbar.underline, tooltip: "Souligné" },
    // BlockNote's fr says Mod+Shift+X; the binding (TipTap's strike) is Mod+Shift+S.
    strike: { ...fr.formatting_toolbar.strike, secondary_tooltip: "Mod+Shift+S" },
    // TipTap's code mark binds Mod+E; BlockNote leaves the hint empty.
    code: { tooltip: "Code", secondary_tooltip: "Mod+E" },
    link: { ...fr.formatting_toolbar.link, tooltip: "Lien" },
    unnest: { ...fr.formatting_toolbar.unnest, tooltip: "Diminuer le retrait du bloc" },
  },
  link_toolbar: {
    ...fr.link_toolbar,
    delete: { tooltip: "Supprimer le lien" },
    open: { tooltip: "Ouvrir" },
    form: { ...fr.link_toolbar.form, url_placeholder: "Coller ou saisir un lien…" },
  },
  suggestion_menu: { no_items_title: "Aucun résultat" },
  generic: { ...fr.generic, form_submit: "Valider" },
};

/**
 * Keys of BlockNote's `en` whose French value is legitimately the same as the English one. The completeness test
 * reads this list; every entry says why.
 */
export const SAME_AS_ENGLISH: Record<string, string> = {
  "formatting_toolbar.code.tooltip": "« Code » is French too",
  "slash_menu.image.title": "« Image » is French too (block removed from the schema)",
  "color_picker.colors.orange": "« Orange » is French too",
  "versioning.versions_list": "« Versions » is French too (versioning is not used)",
  "formatting_toolbar.bold.secondary_tooltip": "shortcut notation, BlockNote renders Mod as ⌘",
  "formatting_toolbar.italic.secondary_tooltip": "shortcut notation",
  "formatting_toolbar.underline.secondary_tooltip": "shortcut notation",
  "formatting_toolbar.link.secondary_tooltip": "shortcut notation",
  "formatting_toolbar.strike.secondary_tooltip": "shortcut notation (BlockNote's fr had the wrong one)",
  "formatting_toolbar.nest.secondary_tooltip": "key name, macOS shows ⇥",
  "formatting_toolbar.unnest.secondary_tooltip": "key names, macOS shows ⇧⇥",
  "generic.ctrl_shortcut": "key name, as printed on French Mac keyboards",
};
