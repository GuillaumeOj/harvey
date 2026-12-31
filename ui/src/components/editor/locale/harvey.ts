/**
 * `harveyFr`: the French strings of Harvey's own pieces of the editor (callout, paste notice, link popover, autosave,
 * announcements). Apart from `fr.ts`, so that a page that shows only a notice does not load BlockNote's dictionary.
 */

/** Placeholder of an empty editor (ux-notes §2). */
export const PLACEHOLDER = "Saisissez « / » pour les commandes…";

/** `/` menu groups (ux-notes §3): the menu shows them in small capitals. */
export const SLASH_MENU_GROUPS = { text: "Texte", lists: "Listes", blocks: "Blocs" } as const;

/** Harvey's own editor strings (spec §3.6, ux-notes). */
export const harveyFr = {
  placeholder: PLACEHOLDER,
  slashMenu: {
    label: "Commandes",
    callout: {
      title: "Encadré",
      subtext: "Information, attention, succès ou erreur",
      aliases: ["encadré", "callout", "info", "alerte", "note", "avertissement"],
      group: SLASH_MENU_GROUPS.blocks,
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
