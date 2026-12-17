import { E, F, Icon, R, Rect, T, ts, type N } from "./lib.ts";
import * as K from "./kit.ts";

// ---------- compact field ----------
export const FILLED: K.Seg[] = [{ t: "Rédaction des " }, { t: "conclusions d'appel", b: true }, { t: ", relecture des pièces 12 à 18 et échange avec " }, { t: "Me Laurent", link: true }, { t: " sur le calendrier de procédure." }];
type CState = "empty" | "filled" | "focus" | "readonly" | "disabled" | "error" | "error-focus";
export const compact = (state: CState, w = 480, inner?: N[]) => {
  const v = "compact" as const; const LH = K.body(v).lineHeightPx;
  const content = inner ?? (state === "empty" ? [T("Saisissez « / » pour les commandes…", K.body(v), "texte/secondaire")]
    : [K.rich(state === "focus" || state === "error-focus" ? [...FILLED, { t: "", caret: true }] : FILLED, K.body(v))]);
  const ro = state === "readonly";
  const err = state.startsWith("error"); const foc = state === "focus" || state === "error-focus";
  const box = F({ name: `éditeur compact (${state})`, dir: "v", sh: "fill", h: state === "empty" ? 2 * LH + 2 * E[2] : undefined, pad: ro ? 0 : [E[2], E[3]],
    fill: ro ? undefined : "surface/surface", stroke: ro ? undefined : err ? "statut/erreur" : foc ? "marque/accent" : "surface/bordure", sw: foc ? 2 : 1, sa: foc ? "OUTSIDE" : "INSIDE", radius: R.moyen, opacity: state === "disabled" ? 0.6 : undefined }, content);
  return F({ name: "champ de formulaire", dir: "v", w, gap: E[2] }, [
    T("Description", K.uiStrong, "texte/principal"), box,
    err ? F({ name: "message d'erreur (aria-describedby)", dir: "h", gap: E[1], cross: "center" }, [Icon("circle-alert", E[4], "statut/erreur"), T("Saisissez une description de la prestation.", K.ui, "statut/erreur")]) : null,
  ]);
};
export const compactBoard = (dark: boolean) => K.board("editor-compact", "Éditeur compact", "Champ de formulaire (saisie de temps). Inter `corps`, cadre `--surface-bordure`, rayon `--rayon-moyen`, hauteur mini 2 lignes, maxi 8 lignes puis défilement interne.", dark, [
  K.cell("Vide · placeholder", [compact("empty")]),
  K.cell("Rempli · gras et lien", [compact("filled")]),
  K.cell("Focus · anneau 2 px --ring", [compact("focus")]),
  K.cell("Lecture seule · sans cadre, lien cliquable", [compact("readonly")]),
  K.cell("Désactivé · opacité 60 %, hors tabulation", [compact("disabled")]),
  K.cell("Erreur dans un formulaire", [compact("error")]),
  K.cell("Erreur + focus · anneau --destructive", [compact("error-focus")]),
  K.cell("Contenu long · défilement interne après 8 lignes", [compact("filled", 480, [K.rich([...FILLED, { t: " " }, ...FILLED, { t: " Appel avec le client pour valider la stratégie, puis mise à jour du dossier et du calendrier partagé avec le cabinet adverse." }], K.body("compact")),
    Rect({ name: "barre de défilement", w: E[1], h: E[8], fill: "surface/bordure", radius: E[1], abs: true, x: 480 - E[2] - E[1], y: E[2] })])]),
], { w: 1280 });

// ---------- document ----------
const codeLines: { t: string; c?: string }[][] = [
  [{ t: "{", c: "texte/secondaire" }],
  [{ t: "  \"dossier\"", c: "liste/indigo" }, { t: ": ", c: "texte/secondaire" }, { t: "\"2024-0117\"", c: "liste/sauge" }, { t: ",", c: "texte/secondaire" }],
  [{ t: "  \"audience\"", c: "liste/indigo" }, { t: ": ", c: "texte/secondaire" }, { t: "\"2025-03-12\"", c: "liste/sauge" }, { t: ",", c: "texte/secondaire" }],
  [{ t: "  \"pieces\"", c: "liste/indigo" }, { t: ": ", c: "texte/secondaire" }, { t: "18", c: "liste/rouille" }],
  [{ t: "}", c: "texte/secondaire" }],
];
export const docBlocks = (o: { sideMenuAt?: number } = {}): N[] => {
  const b: N[] = [
    K.heading(1, "Audience du 12 mars — Cour d'appel de Lyon"),
    K.para([{ t: "Audience de mise en état devant la " }, { t: "3e chambre civile", b: true }, { t: ". Le conseiller rappelle que les " }, { t: "conclusions récapitulatives", i: true }, { t: " doivent être signifiées avant le 2 avril ; voir le " }, { t: "calendrier de procédure", link: true }, { t: " et la référence " }, { t: "RG 24/01173", code: true }, { t: "." }]),
    K.heading(2, "Points abordés"),
    K.listItem("bullet", ["Recevabilité de l'appel"], { kids: [K.listItem("bullet", ["Délai d'un mois respecté"], { depth: 1 }), K.listItem("bullet", ["Signification du 3 février"], { depth: 1 })] }),
    K.listItem("bullet", ["Communication des pièces 12 à 18"]),
    K.listItem("num", ["Plaidoirie de Me Laurent"], { n: 1, kids: [K.listItem("num", ["Exception d'incompétence"], { depth: 1, n: 1 }), K.listItem("num", ["Demande de sursis à statuer"], { depth: 1, n: 2 })] }),
    K.listItem("num", ["Réplique et observations du parquet"], { n: 2 }),
    K.heading(3, "À faire"),
    K.listItem("check", ["Envoyer le bordereau de pièces"], { checked: true }),
    K.listItem("check", ["Relancer le greffe"], { kids: [K.listItem("check", ["Confirmer la date du délibéré"], { depth: 1 })] }),
    K.listItem("toggle", ["Détail des pièces (dépliée)"], { open: true, kids: [F({ name: "contenu dépliable", dir: "v", sh: "fill", pad: [0, 0, 0, E[6]] }, [K.para(["Pièce 12 : attestation de l'expert. Pièce 13 : courrier du 4 janvier."])])] }),
    K.listItem("toggle", ["Notes internes (repliée)"], { open: false }),
    K.quote([{ t: "« La cour statuera sur pièces si les parties n'ont pas conclu au fond avant la clôture. »" }]),
    K.callout("info", ["Information : la clôture est prévue le 15 mai."]),
    K.callout("warning", [{ t: "Attention : " , b: true }, { t: "délai de signification court, prévoir un huissier." }]),
    K.callout("success", ["Succès : pièces reçues et numérotées."]),
    K.callout("error", ["Erreur : la pièce 15 est illisible, la redemander."]),
    K.code(codeLines, "JSON"),
    K.table([["Pièce", "Date", "Statut"], ["12 · Attestation", "04/01/2025", "Communiquée"], ["13 · Courrier", "04/01/2025", "Communiquée"], ["15 · Facture", "18/02/2025", "À redemander"]], K.MEASURE),
    K.divider(),
    K.para(["Couleurs du texte : ", ...Object.keys(K.NOTE_COLORS).flatMap((c) => [{ t: K.NOTE_COLORS[c].label, fg: c }, { t: " " }])], "doc", "Paragraphe · couleurs du texte"),
    K.para(["Couleurs de fond : ", ...Object.keys(K.NOTE_COLORS).flatMap((c) => [{ t: K.NOTE_COLORS[c].label, bg: c }, { t: " " }])], "doc", "Paragraphe · couleurs de fond"),
    K.placeholderLine("doc"),
  ];
  return b;
};
// a document column with the gutter for the side menu
export const docColumn = (blocks: N[], o: { w?: number; gutterAt?: number; gutter?: N } = {}) => F({ name: "colonne (--texte-note-corps-largeur-max)", dir: "v", w: K.MEASURE }, blocks);
export const page = (blocks: N[], o: { h?: number; w?: number; overlays?: N[] } = {}) => F({ name: "page document", dir: "v", w: o.w ?? 1152, h: o.h, fill: "surface/surface", stroke: "surface/bordure", radius: R.grand, pad: [E[8] + E[8], 0], cross: "center", clip: true }, [docColumn(blocks), ...(o.overlays ?? [])]);
export const documentBoard = (dark: boolean) => K.board("editor-document", "Éditeur document", "Notes longues. Newsreader `note-corps` 18/27, colonne de 680 (`--texte-note-corps-largeur-max`) centrée, pas de cadre ni d'anneau : la page est le champ. Titres `note-titre`, `note-titre-2`, `note-titre-3`.", dark, [
  page(docBlocks()),
], { w: 1280 });
