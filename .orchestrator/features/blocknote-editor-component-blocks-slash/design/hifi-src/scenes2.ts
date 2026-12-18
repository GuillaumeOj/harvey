import { E, F, Icon, R, Rect, T, type N } from "./lib.ts";
import * as K from "./kit.ts";
import { compact } from "./scenes1.ts";

const doc = K.body("doc");
const line = (segs: (K.Seg | string)[], w = 520) => F({ name: "block", dir: "v", w, pad: [E[1], 0] }, [K.rich(segs, doc)]);
const scene = (kids: N[], o: { w?: number; gap?: number } = {}) => F({ name: "scene", dir: "v", w: o.w ?? 560, gap: o.gap ?? E[1], pad: [E[6], E[6]], fill: "surface/surface", stroke: "surface/bordure", radius: R.grand }, kids);
const hint = (t: string) => T(t, K.ui, "texte/secondaire");

// ---------- slash menu ----------
const SLASH: [string, [string, string, string?][]][] = [
  ["Texte", [["type", "Texte"], ["heading-1", "Titre 1", "#"], ["heading-2", "Titre 2", "##"], ["heading-3", "Titre 3", "###"]]],
  ["Listes", [["list", "Liste à puces", "-"], ["list-ordered", "Liste numérotée", "1."], ["list-checks", "Liste de tâches", "[]"], ["list-collapse", "Liste dépliable"]]],
  ["Blocs", [["text-quote", "Citation", ">"], ["message-square-warning", "Encadré"], ["code-xml", "Code", "```"], ["table", "Tableau"], ["minus", "Séparateur", "---"]]],
];
const MENU_W = 288, MENU_H = 340;
const slashMenu = (o: { filter?: (l: string) => boolean; active?: string; skip?: number; none?: boolean } = {}) => {
  if (o.none) return K.menuBox("slash menu (listbox) · no result", MENU_W, [F({ name: "option « Aucun résultat »", dir: "h", sh: "fill", h: 36, pad: [0, E[2]], cross: "center" }, [T("Aucun résultat", K.ui, "texte/secondaire")])]);
  const rows: N[] = [];
  for (const [g, items] of SLASH) { const hit = items.filter(([, l]) => !o.filter || o.filter(l)); if (!hit.length) continue;
    rows.push(K.groupHeader(g)); for (const [i, l, h] of hit) rows.push(K.menuRow(i, l, { hint: h, active: l === o.active })); }
  const shown = rows.slice(o.skip ?? 0);
  const scroll = !o.filter;
  const kids = [F({ name: "options", dir: "v", sh: "fill" }, shown)];
  return K.menuBox("slash menu (listbox)", MENU_W, scroll ? [...kids, Rect({ name: "scrollbar", w: E[1], h: E[8] + E[8] + E[8], radius: E[1], fill: "surface/bordure", abs: true, x: MENU_W - E[2], y: o.skip ? E[8] + E[8] + E[6] : E[2] })] : kids, { h: scroll ? MENU_H : undefined });
};
const slashScene = (typed: string, menu: N, foot: string) => scene([line([{ t: "Ordonnance du juge de la mise en état." }]), line([{ t: typed }, { t: "", caret: true }]), F({ name: "menu offset", dir: "v", pad: [0, 0, 0, 0] }, [menu]), F({ dir: "v", pad: [E[3], 0, 0, 0] }, [hint(foot)])], { w: 420 });
const slashBoard = (dark: boolean) => K.board("slash-menu", "Slash menu", "13 items in 3 groups, width 288, row 36, max height 340 then scroll. Active option: `--marque-accent-teinte` fill and a 2 px `--ring` inside (the tint alone is 1.2:1). Markdown hint in `mono-petit` on the right.", dark, [
  K.cell("Open · « / »", [slashScene("/", slashMenu({ active: "Texte" }), "↑ ↓ to choose · ↩ to insert · Esc to close")]),
  K.cell("Filtered · « /tit »", [slashScene("/tit", slashMenu({ filter: (l) => l.startsWith("Titre"), active: "Titre 1" }), "The first result is active after each keystroke.")]),
  K.cell("No result · « /xyz »", [slashScene("/xyz", slashMenu({ none: true }), "↩ does nothing; Esc or deleting « / » closes the menu.")]),
  K.cell("Keyboard selection · ↓ × 6, scrolled", [slashScene("/", slashMenu({ active: "Liste de tâches", skip: 4 }), "The active option stays in view; no wrap-around at the end.")]),
], { gap: E[8] });

// ---------- formatting toolbar ----------
const selLine = (o: { boldSel?: boolean } = {}) => line([{ t: "Le tribunal a retenu la " }, { t: "responsabilité contractuelle", sel: true, b: o.boldSel }, { t: " du prestataire pour défaut de conseil." }]);
const colorPicker = () => {
  const names = Object.keys(K.NOTE_COLORS);
  const grid = (bg: boolean) => F({ name: bg ? "background colours" : "text colours", dir: "h", wrap: true, w: 5 * E[6] + 4 * E[2], gap: E[2], crossGap: E[2] }, [
    K.swatch(bg ? null : "texte/principal", bg ? "surface/surface" : null, !bg), ...names.map((n) => K.swatch(bg ? null : K.NOTE_COLORS[n].fg, bg ? K.NOTE_COLORS[n].bg : null, bg && n === "yellow"))]);
  return F({ name: "colour picker (menu)", dir: "v", fill: "surface/surface", stroke: "surface/bordure", radius: R.moyen, shadow: true, pad: [E[2], E[3], E[3], E[3]], gap: E[2] }, [
    T("Couleur du texte", K.legend, "texte/secondaire"), grid(false), T("Couleur de fond", K.legend, "texte/secondaire"), grid(true)]);
};
const blockTypeMenu = () => K.menuBox("block type menu", 220, ["Texte", "Titre 1", "Titre 2", "Titre 3", "Liste à puces", "Liste numérotée", "Liste de tâches", "Liste dépliable", "Citation", "Code"].map((l, i) =>
  K.menuRow(SLASH.flatMap(([, it]) => it).find(([, x]) => x === l)![0], l, { checked: i === 0, active: i === 1, h: 32 })));
const overlay = (n: N, x: number, y: number) => { n.o.abs = true; n.o.x = x; n.o.y = y; return n; };
const tbScene = (kids: N[]) => scene(kids, { w: 560, gap: E[2] });
const toolbarBoard = (dark: boolean) => K.board("toolbar", "Formatting toolbar", "Floats above the selection, in both variants. Buttons 28 (`--espace-6` + `--espace-1`). An `aria-pressed` toggle is solid `--ring` with a `--surface` icon (the tint alone is 1.2:1). Text selection `--marque-selection` (1.6:1 against the surface; the row tint `--marque-primaire-teinte` is 1.1–1.4:1).", dark, [
  K.cell("On a selection", [tbScene([K.toolbar(), selLine()])]),
  K.cell("Bold selection · Gras pressed", [tbScene([K.toolbar({ pressed: ["bold"] }), selLine({ boldSel: true })])]),
  K.cell("Keyboard · ⌥F10, focus on Gras + tooltip", [tbScene([F({ dir: "v", gap: E[1] }, [K.tooltip("Gras", "⌘B"), K.toolbar({ focus: "bold" })]), selLine()])]),
  K.cell("Colour open · active swatch « Jaune » (background)", [tbScene([K.toolbar({ open: "color" }), selLine(), F({ name: "spacer", dir: "v", h: 200 }), overlay(colorPicker(), E[6] + 240, E[6] + 36 + E[1])])]),
  K.cell("Block type open", [tbScene([K.toolbar({ open: "type" }), selLine(), F({ name: "spacer", dir: "v", h: 280 }), overlay(blockTypeMenu(), E[6], E[6] + 36 + E[1])])]),
], { gap: E[8] });

// ---------- link popover ----------
const pop = (kids: N[], name = "link popover (role=dialog)") => F({ name, dir: "v", w: 360, fill: "surface/surface", stroke: "surface/bordure", radius: R.moyen, shadow: true, pad: E[2], gap: E[2] }, kids);
const linkCreate = () => pop([F({ dir: "h", sh: "fill", gap: K.ICON_GAP, cross: "center" }, [Icon("link", E[4], "texte/secondaire"), K.field({ placeholder: "Coller ou saisir un lien…", focus: true, sh: "fill" })]), hint("↩ pour appliquer · Échap pour fermer")]);
const linkEdit = () => pop([F({ dir: "h", sh: "fill", gap: K.ICON_GAP, cross: "center" }, [Icon("link", E[4], "texte/secondaire"), K.field({ value: "https://www.courdecassation.fr/decision/…", sh: "fill" })]),
  F({ name: "actions", dir: "h", sh: "fill", gap: E[1], cross: "center" }, [K.iconBtn("external-link", { label: "Ouvrir" }), K.iconBtn("pencil"), F({ dir: "h", sh: "fill" }, []), K.iconBtn("unlink", { label: "Supprimer le lien" })])]);
const linkError = () => pop([F({ dir: "h", sh: "fill", gap: K.ICON_GAP, cross: "center" }, [Icon("link", E[4], "texte/secondaire"), K.field({ value: "javascript:alert(1)", error: true, sh: "fill" })]),
  F({ name: "error (aria-describedby, live polite)", dir: "v", gap: E[1], pad: [0, 0, 0, E[4] + K.ICON_GAP] }, [F({ dir: "h", gap: K.ICON_GAP, cross: "center" }, [Icon("circle-alert", E[4], "statut/erreur"), T("Lien non autorisé", K.uiStrong, "statut/erreur")]), T("Liens acceptés : https, mailto, tel et liens Harvey.", K.ui, "texte/secondaire")])]);
const linkScene = (segs: (K.Seg | string)[], p: N) => scene([line(segs), F({ dir: "v", pad: [0, 0, 0, E[8] + E[8]] }, [p])], { w: 520 });
const linkBoard = (dark: boolean) => K.board("link-popover", "Link popover", "Anchored below the link (above when there is no room), non-modal. Field 32 (`--espace-8`), radius `--rayon-petit`, border `--surface-bordure-controle`, error `--destructive`. Icon and label 8 apart (`--espace-2`) in every button.", dark, [
  K.cell("Create · ⌘K", [linkScene([{ t: "Voir l'" }, { t: "arrêt du 3 mars", sel: true }, { t: " sur le site de la Cour." }], linkCreate())]),
  K.cell("Edit · single click in the link", [linkScene([{ t: "Voir l'" }, { t: "arrêt du 3", link: true }, { t: "", caret: true }, { t: " mars", link: true }, { t: " sur le site de la Cour." }], linkEdit())]),
  K.cell("Error · « Lien non autorisé »", [linkScene([{ t: "Voir l'" }, { t: "arrêt du 3 mars", sel: true }, { t: " sur le site de la Cour." }], linkError())]),
], { gap: E[8] });

// ---------- side menu, drag, callout type ----------
const GUT = 2 * E[6] + E[1];
const docRow = (block: N, o: { menu?: N; dim?: boolean } = {}) => F({ name: "block row", dir: "h", sh: "fill", cross: "min" }, [F({ name: "gutter", dir: "h", w: GUT, main: "max", pad: [E[1], E[1], 0, 0] }, o.menu ? [o.menu] : []), F({ dir: "v", sh: "fill", opacity: o.dim ? 0.4 : undefined }, [block])]);
const P1 = K.para(["Le demandeur sollicite la réformation du jugement."]);
const P2 = K.para(["L'intimé conclut à la confirmation du jugement."]);
const P3 = K.para(["Renvoi à l'audience du 9 avril pour plaidoiries."]);
const dropLine = (indent = 0) => F({ name: indent ? "drop indicator · as child" : "drop indicator", dir: "h", sh: "fill", h: E[1], cross: "center", pad: [0, 0, 0, GUT + indent] }, [F({ name: "dot", w: E[2], h: E[2], radius: E[1], stroke: "marque/accent", sw: 2 }), Rect({ name: "line 2 px --ring", sh: "fill", h: 2, fill: "marque/accent" })]);
const sideScene = (kids: N[], extra: N[] = [], bottom = E[6]) => F({ name: "scene", dir: "v", w: 544, pad: [E[6], E[6], bottom, 0], fill: "surface/surface", stroke: "surface/bordure", radius: R.grand }, [...kids, ...extra]);
const ghost = (text: string, y: number) => F({ name: "drag ghost (60 %)", dir: "v", w: 400, abs: true, x: GUT + E[8] + E[6], y, opacity: 0.6, fill: "surface/surface", stroke: "surface/bordure", radius: R.petit, shadow: true, pad: [0, E[2]] }, [K.para([text])]);
const calloutMenu = () => F({ name: "callout type menu (menuitemradio)", dir: "v", w: 220, fill: "surface/surface", stroke: "surface/bordure", radius: R.moyen, shadow: true, pad: E[1] }, [
  K.groupHeader("Type d'encadré"),
  ...(Object.entries(K.CALLOUTS) as [keyof typeof K.CALLOUTS, any][]).map(([k, c]) => F({ name: `option « ${c.label} »`, dir: "h", sh: "fill", h: 32, gap: K.ICON_GAP, pad: [0, E[2]], cross: "center", radius: R.petit, ...K.ACTIVE(k === "error") }, [
    Icon(c.icon, E[4], c.tone), T(c.label, K.ui, "texte/principal", { sh: "fill" }), k === "warning" ? Icon("check", E[4], "marque/accent") : null]))]);
const sideBoard = (dark: boolean) => K.board("side-menu", "Side menu, drag and callout", "Document variant only. `+` and the ⠿ handle in the gutter, 24 targets (`--espace-6`). Drop indicator 2 px `--ring`, ghost at 60 %, source block dimmed.", dark, [
  K.cell("Block hover · handle", [sideScene([docRow(P1), docRow(P2, { menu: K.sideMenu({ hoverHandle: true }) }), docRow(P3)])]),
  K.cell("Click on ⠿ · block menu", [sideScene([docRow(P1), docRow(P2, { menu: K.sideMenu({ hoverHandle: true }) }), F({ dir: "v", pad: [0, 0, 0, GUT - E[6]] }, [K.menuBox("block menu", 200, [K.menuRow("trash-2", "Supprimer", { danger: true, h: 32 })])]), docRow(P3)])]),
  K.cell("Drag · drop between two blocks", [sideScene([docRow(P1, { dim: true }), docRow(P2), dropLine(), docRow(P3)], [ghost("Le demandeur sollicite la réformation du jugement.", 145)], E[8] + E[8])]),
  K.cell("Drag · drop as a child (indent 24)", [sideScene([docRow(K.listItem("bullet", ["Moyens de l'appelant"])), dropLine(E[6]), docRow(K.listItem("bullet", ["Moyens de l'intimé"])), docRow(P3, { dim: true })], [ghost("Renvoi à l'audience du 9 avril pour plaidoiries.", 135)], E[8] + E[6])]),
  K.cell("Callout · choosing the type from the keyboard", [sideScene([docRow(K.callout("warning", [{ t: "Attention : " , b: true }, { t: "délai de signification court." }], "doc", { focusIcon: true })), F({ dir: "v", pad: [0, 0, 0, GUT] }, [calloutMenu()])])]),
  K.cell("Callout · the 4 types", [sideScene((["info", "warning", "success", "error"] as const).map((k) => docRow(K.callout(k, [`${K.CALLOUTS[k].label} : texte de l'encadré.`]))))]),
], { gap: E[8] });

// ---------- paste notice ----------
const noticeBoard = (dark: boolean) => K.board("paste-notice", "Paste notice", "Below the editor, left-aligned, `corps` `--texte-secondaire` (6.6:1), icon 16, 8 from the text. `role=status`, goes after 6 s (fade `--duree`, none with reduced motion) or at the next change.", dark, [
  K.cell("Images only", [F({ dir: "v", w: 480 }, [compact("filled"), K.notice("Images distantes retirées")])]),
  K.cell("Links only", [F({ dir: "v", w: 480 }, [compact("filled"), K.notice("2 liens non autorisés retirés")])]),
  K.cell("Both", [F({ dir: "v", w: 480 }, [compact("filled"), K.notice("Images distantes retirées · 2 liens non autorisés retirés")])]),
  K.cell("One link · document variant", [F({ dir: "v", w: 480, pad: [E[4], E[6]], fill: "surface/surface", radius: R.grand, stroke: "surface/bordure" }, [K.para(["Texte collé depuis un courriel, sans l'image ni le lien suivi."]), K.notice("1 lien non autorisé retiré")])]),
], { gap: E[8] + E[8] });

export const boards: Record<string, (d: boolean) => N> = { slash: slashBoard, toolbar: toolbarBoard, link: linkBoard, side: sideBoard, notice: noticeBoard };
