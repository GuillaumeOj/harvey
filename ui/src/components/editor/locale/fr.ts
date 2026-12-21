/**
 * French strings of the editor (spec §3.6). Editor-local on purpose: the app's i18n module belongs to #40.
 *
 * - `blockNoteFr`: BlockNote 0.57's `fr` dictionary with every gap of ADR-006 filled (missing keys, strings left in
 *   English, typos, wrong shortcut hints) and Harvey's wording for the `/` menu (spec §3.5, ux-notes §3). A test fails
 *   when a key of BlockNote's `en` is missing here or still identical to English, outside a commented exception list.
 * - `harveyFr`: the strings of Harvey's own pieces (callout, paste notice, link popover, announcements).
 */
import type { Dictionary } from "@blocknote/core";
import { fr } from "@blocknote/core/locales";

/** Placeholder of an empty editor (ux-notes §2). */
const PLACEHOLDER = "Saisissez « / » pour les commandes…";

/** `/` menu groups (ux-notes §3): the menu shows them in small capitals. */
export const SLASH_MENU_GROUPS = { text: "Texte", lists: "Listes", blocks: "Blocs" } as const;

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

/** Harvey's own editor strings (spec §3.6, ux-notes). */
export const harveyFr = {
  placeholder: PLACEHOLDER,
  slashMenu: {
    label: "Commandes",
    callout: {
      title: "Encadré",
      subtext: "Information, attention, succès ou erreur",
      aliases: ["encadré", "callout", "info", "alerte", "note", "avertissement"],
      group: blocks,
    },
  },
  callout: {
    variants: { info: "Information", warning: "Attention", success: "Succès", error: "Erreur" },
    /** `aria-label` of the variant menu. */
    menuLabel: "Type d'encadré",
    /** `aria-label` of the variant button, with the current variant. */
    typeLabel: (variant: string) => `Type d'encadré : ${variant}`,
    /** Announcement after a variant change. */
    changed: (variant: string) => `Encadré : ${variant}`,
  },
  notice: {
    media: "Images distantes retirées",
    links: (count: number) => (count === 1 ? "1 lien non autorisé retiré" : `${count} liens non autorisés retirés`),
    separator: " · ",
  },
  link: {
    dialogLabel: "Lien",
    inputPlaceholder: "Coller ou saisir un lien…",
    notAllowed: "Lien non autorisé",
    createHint: "↩ pour appliquer · Échap pour fermer",
    allowedHint: "Liens acceptés : https, mailto, tel et liens Harvey.",
    open: "Ouvrir",
    edit: "Modifier le lien",
    remove: "Supprimer le lien",
    applied: "Lien appliqué",
    removed: "Lien supprimé",
  },
  /** Shown instead of the editor when BlockNote throws on a document (EditorBoundary). */
  fallback: "Impossible d'afficher la mise en forme de cette note.",
  sideMenu: { remove: "Supprimer" },
  toolbar: { label: "Mise en forme", keyboardHint: "⌥F10 pour atteindre la barre de mise en forme" },
  /** Announced when a block takes this type (slash menu, Markdown shortcut, toolbar). */
  blockTypes: {
    paragraph: "Texte",
    heading1: "Titre 1",
    heading2: "Titre 2",
    heading3: "Titre 3",
    bulletListItem: "Liste à puces",
    numberedListItem: "Liste numérotée",
    checkListItem: "Liste de tâches",
    toggleListItem: "Liste dépliable",
    quote: "Citation",
    callout: "Encadré",
    codeBlock: "Bloc de code",
    table: "Tableau",
    divider: "Séparateur",
  },
  /** Autosave status and conflict notices (#52, design/ux-notes.md §1, §3, §4). Never any content. */
  autosave: {
    status: {
      saving: "Enregistrement…",
      saved: "Enregistré",
      offline: "Hors ligne — nouvel essai…",
      conflict_resolved: "Conflit résolu",
      failed: "Non enregistré",
    },
    notice: {
      rebased: "Du contenu a été ajouté ailleurs (par exemple par Claude) et a été intégré.",
      reloaded: "Ce contenu a été modifié ailleurs. La dernière version a été chargée.",
      deleted: "Ce contenu a été supprimé ailleurs.",
      copy: "Copier ma version",
      copied: "Copié",
      copyFailed: "Impossible de copier. Réessayez.",
      close: "Fermer la notice",
      groupLabel: "Notification",
    },
    announcements: {
      offline: "Hors ligne. Nouvel essai en cours.",
      saved: "Enregistré.",
      failed: "Non enregistré.",
      rebased: "Du contenu a été ajouté ailleurs et a été intégré.",
      reloaded:
        "Ce contenu a été modifié ailleurs. La dernière version a été chargée. Copier ma version est disponible.",
      deleted: "Ce contenu a été supprimé ailleurs. L'éditeur est en lecture seule. Copier ma version est disponible.",
      copied: "Version copiée dans le presse-papiers.",
      copyFailed: "Impossible de copier la version.",
    },
  },
  /** `@` mentions and dates (#51, ux-notes). */
  mentions: {
    menuLabel: "Mention",
    hint: "Tapez un nom, une société ou un dossier…",
    noResult: "Aucun résultat",
    unavailable: "Recherche indisponible",
    loading: "Recherche en cours…",
    includeArchived: "Inclure les archivés",
    archivedWord: "archivé",
    archivedToggleHint: "⌘⇧A",
    types: { person: "Personne", company: "Société", matter: "Dossier" },
    deleted: "élément supprimé",
    /** Accessible name of a mention chip: « Jean Dupont, Personne ». */
    chipName: (label: string, type: string, archived: boolean) => `${label}, ${type}${archived ? ", archivé" : ""}`,
    chipTooltip: (type: string, archived: boolean) => (archived ? `${type} · archivé` : type),
    /** Accessible name of a menu option: « Jean Dupont, Personne, 1 sur 5 ». */
    option: (label: string, type: string, archived: boolean, index: number, total: number) =>
      `${label}, ${type}${archived ? ", archivé" : ""}, ${index} sur ${total}`,
    dateOption: (label: string, longDate: string | null, index: number, total: number) =>
      `${label}${longDate ? `, ${longDate}` : ""}, Date, ${index} sur ${total}`,
    picker: {
      label: "Choisir une date",
      previousMonth: "Mois précédent",
      nextMonth: "Mois suivant",
      today: "Aujourd'hui",
      tomorrow: "Demain",
      nextMonday: "Lundi prochain",
      todayDay: (longDate: string) => `aujourd'hui, ${longDate}`,
      selectedDay: (longDate: string) => `${longDate}, sélectionné`,
      chipButton: (longDate: string) => `${longDate}, sélecteur de date`,
    },
    announce: {
      open: (count: number) => `Mention, ${count} suggestion${count > 1 ? "s" : ""}`,
      results: (count: number) => `${count} résultat${count > 1 ? "s" : ""}`,
      unavailable: (group: string) => `Recherche indisponible : ${group}`,
      archivedOn: "Archivés inclus",
      archivedOff: "Archivés exclus",
      mentionInserted: (label: string) => `Mention insérée : ${label}`,
      dateInserted: (longDate: string) => `Date insérée : ${longDate}`,
      dateChanged: (longDate: string) => `Date modifiée : ${longDate}`,
      month: (title: string) => title,
    },
  },
  announcements: {
    noResults: "Aucun résultat",
    blockMoved: (position: number, total: number) => `Bloc déplacé, position ${position} sur ${total}`,
  },
} as const;

/** The paste notice text for what a paste removed, or `null` when nothing was (ux-notes §9). Never any content. */
export function pasteNoticeText(removed: { media: number; links: number }): string | null {
  const parts: string[] = [];
  if (removed.media > 0) parts.push(harveyFr.notice.media);
  if (removed.links > 0) parts.push(harveyFr.notice.links(removed.links));
  return parts.length > 0 ? parts.join(harveyFr.notice.separator) : null;
}
