/**
 * Small document with every block and inline type of the spike schema: the screen's initial content and the source
 * of docs/adr/evidence/006-blocknote/json-sample.json (spec §2.7). Fictional content only.
 */
import { FAKE_ENTITIES } from "../editor/fake-entities";
import type { SerialisableBlock } from "../editor/serialise";

const [person, company, matter] = FAKE_ENTITIES.filter(
  (entity, index, all) => all.findIndex((other) => other.entity === entity.entity) === index,
);

const text = (value: string, styles: Record<string, boolean | string> = {}) => ({ type: "text", text: value, styles });

export const SAMPLE_DOCUMENT: SerialisableBlock[] = [
  { type: "heading", props: { level: 1 }, content: [text("Note de dossier — exemple")] },
  {
    type: "paragraph",
    content: [
      text("Texte "),
      text("gras", { bold: true }),
      text(", "),
      text("italique", { italic: true }),
      text(", "),
      text("souligné", { underline: true }),
      text(", "),
      text("barré", { strike: true }),
      text(", "),
      text("code", { code: true }),
      text(", "),
      text("couleur", { textColor: "blue" }),
      text(" et "),
      { type: "link", href: "https://exemple.test/dossier", content: [text("un lien")] },
      text(". Avec "),
      { type: "mention", props: { ...person } },
      text(", "),
      { type: "mention", props: { ...company } },
      text(" et "),
      { type: "mention", props: { ...matter } },
      text(", audience le "),
      { type: "date", props: { date: "2027-03-12" } },
      text("."),
    ],
  },
  { type: "heading", props: { level: 2 }, content: [text("Listes")] },
  {
    type: "bulletListItem",
    content: [text("Puce")],
    children: [{ type: "bulletListItem", content: [text("Puce imbriquée")] }],
  },
  { type: "numberedListItem", content: [text("Premier")] },
  { type: "numberedListItem", content: [text("Second")] },
  { type: "checkListItem", props: { checked: true }, content: [text("Tâche faite")] },
  { type: "checkListItem", props: { checked: false }, content: [text("Tâche à faire")] },
  {
    type: "toggleListItem",
    content: [text("Élément repliable")],
    children: [{ type: "paragraph", content: [text("Contenu replié.")] }],
  },
  { type: "heading", props: { level: 3 }, content: [text("Blocs")] },
  { type: "quote", content: [text("« Citation d'une pièce du dossier. »")] },
  { type: "callout", props: { variant: "info" }, content: [text("Encadré information.")] },
  { type: "callout", props: { variant: "warning" }, content: [text("Encadré attention.")] },
  { type: "callout", props: { variant: "success" }, content: [text("Encadré succès.")] },
  { type: "callout", props: { variant: "error" }, content: [text("Encadré erreur.")] },
  { type: "codeBlock", props: { language: "typescript" }, content: [text('const delai = "un mois";')] },
  {
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: [[text("Échéance", { bold: true })], [text("Action", { bold: true })]] },
        { cells: [[{ type: "date", props: { date: "2027-03-12" } }], [text("Dépôt des conclusions")]] },
      ],
    },
  },
  { type: "divider" },
  { type: "paragraph", content: [text("Fin de l'exemple.")] },
];
