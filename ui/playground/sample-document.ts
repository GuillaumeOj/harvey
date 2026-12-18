import type { EditorDocument } from "@/components/editor/schema";

type Styles = Record<string, boolean | string>;
const t = (text: string, styles: Styles = {}) => ({ type: "text" as const, text, styles });
const link = (href: string, text: string) => ({ type: "link" as const, href, content: [t(text)] });
const p = (...content: unknown[]) => ({ type: "paragraph", content });

/** A sample note that exercises every block of the schema and the inline styles (editor-document frame). */
export const SAMPLE_DOCUMENT = [
  { type: "heading", props: { level: 1 }, content: [t("Note de réunion — dossier Durand")] },
  p(
    t("Compte rendu du "),
    t("12 mars", { bold: true }),
    t(", avec "),
    t("emphase", { italic: true }),
    t(", du texte "),
    t("souligné", { underline: true }),
    t(", "),
    t("barré", { strike: true }),
    t(" et du code en ligne : "),
    t("const x = 1", { code: true }),
    t(". Voir "),
    link("https://example.com/dossier", "le dossier partagé"),
    t("."),
  ),
  p(
    t("Rouge", { textColor: "red" }),
    t(", "),
    t("bleu", { textColor: "blue" }),
    t(", "),
    t("vert", { textColor: "green" }),
    t(" ; fonds "),
    t("jaune", { backgroundColor: "yellow" }),
    t(", "),
    t("rose", { backgroundColor: "pink" }),
    t(", "),
    t("gris", { backgroundColor: "gray" }),
    t("."),
  ),
  { type: "heading", props: { level: 2 }, content: [t("Points à retenir")] },
  {
    type: "bulletListItem",
    content: [t("Première puce")],
    children: [{ type: "bulletListItem", content: [t("Puce imbriquée")] }],
  },
  { type: "bulletListItem", content: [t("Seconde puce")] },
  { type: "numberedListItem", content: [t("Première étape")] },
  { type: "numberedListItem", content: [t("Deuxième étape")] },
  { type: "heading", props: { level: 3 }, content: [t("À faire")] },
  { type: "checkListItem", props: { checked: true }, content: [t("Envoyer la convocation")] },
  { type: "checkListItem", props: { checked: false }, content: [t("Relire les conclusions")] },
  {
    type: "toggleListItem",
    content: [t("Détails de la procédure")],
    children: [p(t("Contenu replié : visible quand le bloc est ouvert."))],
  },
  { type: "quote", content: [t("Le droit est l'art du bon et de l'équitable.")] },
  {
    type: "callout",
    props: { variant: "info" },
    content: [t("Information : le délai court à compter de la notification.")],
  },
  { type: "callout", props: { variant: "warning" }, content: [t("Attention : l'audience est avancée au 3 avril.")] },
  { type: "callout", props: { variant: "success" }, content: [t("Réussite : la mise en demeure a été reçue.")] },
  { type: "callout", props: { variant: "error" }, content: [t("Erreur : le contrat n'est pas signé.")] },
  {
    type: "codeBlock",
    props: { language: "typescript" },
    content: [t("const total = items.reduce((sum, i) => sum + i.amount, 0);")],
  },
  { type: "divider" },
  {
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: [[t("Pièce", { bold: true })], [t("Date", { bold: true })], [t("Statut", { bold: true })]] },
        { cells: [[t("Contrat")], [t("2 janvier")], [t("Signé")]] },
        { cells: [[t("Avenant")], [t("15 février")], [t("En attente")]] },
      ],
    },
  },
  p(),
] as unknown as EditorDocument;
