import { E, F, Icon, R, Rect, T, ts, type N } from "./lib.ts";
import * as K from "./kit.ts";
import { compact } from "./scenes1.ts";

const doc = K.body("doc");
const line = (segs: (K.Seg | string)[], w = 520) => F({ name: "bloc", dir: "v", w, pad: [E[1], 0] }, [K.rich(segs, doc)]);
const scene = (kids: N[], o: { w?: number; gap?: number; pad?: number | number[] } = {}) => F({ name: "scène", dir: "v", w: o.w ?? 560, gap: o.gap ?? E[1], pad: o.pad ?? [E[6], E[6]], fill: "surface/surface", stroke: "surface/bordure", radius: R.grand }, kids);
const hint = (t: string) => T(t, K.ui, "texte/secondaire");

// ---------- slash menu ----------
const SLASH: [string, [string, string, string?][]][] = [
  ["Texte", [["type", "Texte"], ["heading-1", "Titre 1", "#"], ["heading-2", "Titre 2", "##"], ["heading-3", "Titre 3", "###"]]],
  ["Listes", [["list", "Liste à puces", "-"], ["list-ordered", "Liste numérotée", "1."], ["list-checks", "Liste de tâches", "[]"], ["list-collapse", "Liste dépliable"]]],
  ["Blocs", [["text-quote", "Citation", ">"], ["message-square-warning", "Encadré"], ["code-xml", "Code", "```"], ["table", "Tableau"], ["minus", "Séparateur", "---"]]],
];
const MENU_W = 288, MENU_H = 340;
const slashMenu = (o: { filter?: (l: string) => boolean; active?: string; skip?: number; none?: boolean } = {}) => {
  if (o.none) return K.menuBox("menu / (listbox) · aucun résultat", MENU_W, [F({ name: "option « Aucun résultat »", dir: "h", sh: "fill", h: 36, pad: [0, E[2]], cross: "center" }, [T("Aucun résultat", K.ui, "texte/secondaire")])]);
  const rows: N[] = [];
  for (const [g, items] of SLASH) { const hit = items.filter(([, l]) => !o.filter || o.filter(l)); if (!hit.length) continue;
    rows.push(K.groupHeader(g)); for (const [i, l, h] of hit) rows.push(K.menuRow(i, l, { hint: h, active: l === o.active })); }
  const shown = rows.slice(o.skip ?? 0);
  const total = rows.length; const scroll = !o.filter;
  const kids = [F({ name: "options", dir: "v", sh: "fill" }, shown)];
  const box = K.menuBox("menu / (listbox)", MENU_W, scroll ? [...kids, Rect({ name: "barre de défilement", w: E[1], h: E[8] + E[8] + E[8], radius: E[1], fill: "surface/bordure", abs: true, x: MENU_W - E[2], y: o.skip ? E[8] + E[8] + E[6] : E[2] })] : kids, { h: scroll ? MENU_H : undefined });
  void total; return box;
};
const slashScene = (typed: string, menu: N, foot: string) => scene([line([{ t: "Ordonnance du juge de la mise en état." }]), line([{ t: typed }, { t: "", caret: true }]), F({ name: "décalage du menu", dir: "v", pad: [0, 0, 0, 0] }, [menu]), F({ dir: "v", pad: [E[3], 0, 0, 0] }, [hint(foot)])], { w: 420 });
const slashBoard = (dark: boolean) => K.board("slash-menu", "Menu « / »", "13 entrées en 3 groupes, largeur 288, ligne 36, hauteur maxi 340 puis défilement. Option active `--marque-accent-teinte`. Indication Markdown en `mono-petit` à droite.", dark, [
  K.cell("Ouvert · « / »", [slashScene("/", slashMenu({ active: "Texte" }), "↑ ↓ pour choisir · ↩ pour insérer · Échap pour fermer")]),
  K.cell("Filtré · « /tit »", [slashScene("/tit", slashMenu({ filter: (l) => l.startsWith("Titre"), active: "Titre 1" }), "Le premier résultat est actif après chaque frappe.")]),
  K.cell("Aucun résultat · « /xyz »", [slashScene("/xyz", slashMenu({ none: true }), "↩ ne fait rien ; Échap ou effacer « / » ferme le menu.")]),
  K.cell("Sélection au clavier · ↓ × 6, défilé", [slashScene("/", slashMenu({ active: "Liste de tâches", skip: 4 }), "L'option active reste visible ; pas de bouclage en fin de liste.")]),
], { gap: E[8] });

// ---------- formatting toolbar ----------
const selLine = (o: { boldSel?: boolean } = {}) => line([{ t: "Le tribunal a retenu la " }, { t: "responsabilité contractuelle", sel: true, b: o.boldSel }, { t: " du prestataire pour défaut de conseil." }]);
const colorPicker = () => {
  const names = Object.keys(K.NOTE_COLORS);
  const grid = (bg: boolean) => F({ name: bg ? "couleurs de fond" : "couleurs du texte", dir: "h", wrap: true, w: 5 * E[6] + 4 * E[2], gap: E[2], crossGap: E[2] }, [
    K.swatch(bg ? null : "texte/principal", bg ? "surface/surface" : null, !bg), ...names.map((n) => K.swatch(bg ? null : K.NOTE_COLORS[n].fg, bg ? K.NOTE_COLORS[n].bg : null, bg && n === "yellow"))]);
  return F({ name: "sélecteur de couleur (menu)", dir: "v", fill: "surface/surface", stroke: "surface/bordure", radius: R.moyen, shadow: true, pad: [E[2], E[3], E[3], E[3]], gap: E[2] }, [
    T("Couleur du texte", K.legend, "texte/secondaire"), grid(false), T("Couleur de fond", K.legend, "texte/secondaire"), grid(true),
    F({ dir: "h", gap: E[1], cross: "center", pad: [E[1], 0, 0, 0] }, [T("Survol :", K.ui, "texte/secondaire"), T("Jaune", K.uiStrong, "texte/principal")])]);
};
const blockTypeMenu = () => K.menuBox("menu Type de bloc", 220, ["Texte", "Titre 1", "Titre 2", "Titre 3", "Liste à puces", "Liste numérotée", "Liste de tâches", "Liste dépliable", "Citation", "Code"].map((l, i) =>
  K.menuRow(SLASH.flatMap(([, it]) => it).find(([, x]) => x === l)![0], l, { checked: i === 0, active: i === 1, h: 32 })));
const overlay = (n: N, x: number, y: number) => { n.o.abs = true; n.o.x = x; n.o.y = y; return n; };
const tbScene = (kids: N[]) => scene(kids, { w: 560, gap: E[2] });
const toolbarBoard = (dark: boolean) => K.board("toolbar", "Barre de mise en forme", "Flottante au-dessus de la sélection, dans les deux variantes. Boutons 28 (`--espace-6` + `--espace-1`), bascule `aria-pressed` sur `--marque-accent-teinte`. Sélection de texte `--marque-primaire-teinte`.", dark, [
  K.cell("Sur une sélection", [tbScene([K.toolbar(), selLine()])]),
  K.cell("Sélection en gras · Gras pressé", [tbScene([K.toolbar({ pressed: ["bold"] }), selLine({ boldSel: true })])]),
  K.cell("Clavier · ⌥F10, focus sur Gras + infobulle", [tbScene([F({ dir: "v", gap: E[1] }, [K.tooltip("Gras", "⌘B"), K.toolbar({ focus: "bold" })]), selLine()])]),
  K.cell("Couleur ouverte", [tbScene([K.toolbar({ open: "color" }), selLine(), F({ name: "réserve", dir: "v", h: 200 }), overlay(colorPicker(), E[6] + 240, E[6] + 36 + E[1])])]),
  K.cell("Type de bloc ouvert", [tbScene([K.toolbar({ open: "type" }), selLine(), F({ name: "réserve", dir: "v", h: 280 }), overlay(blockTypeMenu(), E[6], E[6] + 36 + E[1])])]),
], { gap: E[8] });

// ---------- link popover ----------
const pop = (kids: N[], name = "popover Lien (role=dialog)") => F({ name, dir: "v", w: 360, fill: "surface/surface", stroke: "surface/bordure", radius: R.moyen, shadow: true, pad: E[2], gap: E[2] }, kids);
const linkCreate = () => pop([F({ dir: "h", sh: "fill", gap: E[2], cross: "center" }, [Icon("link", E[4], "texte/secondaire"), K.field({ placeholder: "Coller ou saisir un lien…", focus: true, sh: "fill" })]), hint("↩ pour appliquer · Échap pour fermer")]);
const linkEdit = () => pop([F({ dir: "h", sh: "fill", gap: E[2], cross: "center" }, [Icon("link", E[4], "texte/secondaire"), K.field({ value: "https://www.courdecassation.fr/decision/…", sh: "fill" })]),
  F({ name: "actions", dir: "h", sh: "fill", gap: E[1], cross: "center" }, [K.iconBtn("external-link", { label: "Ouvrir" }), K.iconBtn("pencil"), F({ dir: "h", sh: "fill" }, []), K.iconBtn("unlink", { label: "Retirer le lien" })])]);
const linkError = () => pop([F({ dir: "h", sh: "fill", gap: E[2], cross: "center" }, [Icon("link", E[4], "texte/secondaire"), K.field({ value: "javascript:alert(1)", error: true, sh: "fill" })]),
  F({ name: "erreur (aria-describedby, live polite)", dir: "v", gap: E[1], pad: [0, 0, 0, E[6]] }, [F({ dir: "h", gap: E[1], cross: "center" }, [Icon("circle-alert", E[4], "statut/erreur"), T("Lien non autorisé", K.uiStrong, "statut/erreur")]), T("Liens acceptés : https, mailto, tel et liens Harvey.", K.ui, "texte/secondaire")])]);
const linkScene = (segs: (K.Seg | string)[], p: N) => scene([line(segs), F({ dir: "v", pad: [0, 0, 0, E[8] + E[8]] }, [p])], { w: 520 });
const linkBoard = (dark: boolean) => K.board("link-popover", "Popover de lien", "Ancré sous le lien (au-dessus s'il manque de place), non modal. Champ 32 (`--espace-8`), rayon `--rayon-petit`, erreur `--destructive`.", dark, [
  K.cell("Créer · ⌘K", [linkScene([{ t: "Voir l'" }, { t: "arrêt du 3 mars", sel: true }, { t: " sur le site de la Cour." }], linkCreate())]),
  K.cell("Modifier · clic simple dans le lien", [linkScene([{ t: "Voir l'" }, { t: "arrêt du 3", link: true }, { t: "", caret: true }, { t: " mars", link: true }, { t: " sur le site de la Cour." }], linkEdit())]),
  K.cell("Erreur · Lien non autorisé", [linkScene([{ t: "Voir l'" }, { t: "arrêt du 3 mars", sel: true }, { t: " sur le site de la Cour." }], linkError())]),
], { gap: E[8] });

// ---------- side menu, drag, callout type ----------
const GUT = 2 * E[6] + E[1];
const docRow = (block: N, o: { menu?: N; dim?: boolean } = {}) => F({ name: "rangée", dir: "h", sh: "fill", cross: "min" }, [F({ name: "gouttière", dir: "h", w: GUT, main: "max", pad: [E[1], E[1], 0, 0] }, o.menu ? [o.menu] : []), F({ dir: "v", sh: "fill", opacity: o.dim ? 0.4 : undefined }, [block])]);
const P1 = K.para(["Le demandeur sollicite la réformation du jugement."]);
const P2 = K.para(["L'intimé conclut à la confirmation du jugement."]);
const P3 = K.para(["Renvoi à l'audience du 9 avril pour plaidoiries."]);
const dropLine = (indent = 0) => F({ name: indent ? "indicateur de dépôt · en enfant" : "indicateur de dépôt", dir: "h", sh: "fill", h: E[1], cross: "center", pad: [0, 0, 0, GUT + indent] }, [F({ name: "point", w: E[2], h: E[2], radius: E[1], stroke: "marque/accent", sw: 2 }), Rect({ name: "ligne 2 px --ring", sh: "fill", h: 2, fill: "marque/accent" })]);
const sideScene = (kids: N[], extra: N[] = [], bottom = E[6]) => F({ name: "scène", dir: "v", w: 544, pad: [E[6], E[6], bottom, 0], fill: "surface/surface", stroke: "surface/bordure", radius: R.grand }, [...kids, ...extra]);
const ghost = (text: string, y: number) => F({ name: "fantôme de glisser (60 %)", dir: "v", w: 400, abs: true, x: GUT + E[8] + E[6], y, opacity: 0.6, fill: "surface/surface", stroke: "surface/bordure", radius: R.petit, shadow: true, pad: [0, E[2]] }, [K.para([text])]);
const calloutMenu = () => F({ name: "menu Type d'encadré (menuitemradio)", dir: "v", w: 220, fill: "surface/surface", stroke: "surface/bordure", radius: R.moyen, shadow: true, pad: E[1] }, [
  K.groupHeader("Type d'encadré"),
  ...(Object.entries(K.CALLOUTS) as [keyof typeof K.CALLOUTS, any][]).map(([k, c]) => F({ name: `option ${c.label}`, dir: "h", sh: "fill", h: 32, gap: E[2], pad: [0, E[2]], cross: "center", radius: R.petit, fill: k === "error" ? "marque/accent-teinte" : undefined }, [
    Icon(c.icon, E[4], c.tone), T(c.label, K.ui, "texte/principal", { sh: "fill" }), k === "warning" ? Icon("check", E[4], "marque/accent") : null]))]);
const sideBoard = (dark: boolean) => K.board("side-menu", "Menu latéral, glisser et encadré", "Variante document seulement. `+` et poignée ⠿ dans la gouttière, cibles 24 (`--espace-6`). Indicateur de dépôt 2 px `--ring`, fantôme à 60 %, bloc source atténué.", dark, [
  K.cell("Survol d'un bloc · poignée", [sideScene([docRow(P1), docRow(P2, { menu: K.sideMenu({ hoverHandle: true }) }), docRow(P3)])]),
  K.cell("Clic sur ⠿ · menu de bloc", [sideScene([docRow(P1), docRow(P2, { menu: K.sideMenu({ hoverHandle: true }) }), F({ dir: "v", pad: [0, 0, 0, GUT - E[6]] }, [K.menuBox("menu de bloc", 200, [K.menuRow("trash-2", "Supprimer", { danger: true, h: 32 })])]), docRow(P3)])]),
  K.cell("Glisser · dépôt entre deux blocs", [sideScene([docRow(P1, { dim: true }), docRow(P2), dropLine(), docRow(P3)], [ghost("Le demandeur sollicite la réformation du jugement.", 145)], E[8] + E[8])]),
  K.cell("Glisser · dépôt en enfant (retrait 24)", [sideScene([docRow(K.listItem("bullet", ["Moyens de l'appelant"])), dropLine(E[6]), docRow(K.listItem("bullet", ["Moyens de l'intimé"])), docRow(P3, { dim: true })], [ghost("Renvoi à l'audience du 9 avril pour plaidoiries.", 135)], E[8] + E[6])]),
  K.cell("Encadré · choix du type au clavier", [sideScene([docRow(K.callout("warning", [{ t: "Attention : " , b: true }, { t: "délai de signification court." }], "doc", { focusIcon: true })), F({ dir: "v", pad: [0, 0, 0, GUT] }, [calloutMenu()])])]),
  K.cell("Encadré · les 4 types", [sideScene((["info", "warning", "success", "error"] as const).map((k) => docRow(K.callout(k, [`${K.CALLOUTS[k].label} : texte de l'encadré.`]))))]),
], { gap: E[8] });

// ---------- paste notice ----------
const noticeBoard = (dark: boolean) => K.board("paste-notice", "Notice de collage", "Sous l'éditeur, alignée à gauche, `corps` `--texte-secondaire`, icône 16. `role=status`, disparaît après 6 s (fondu `--duree`, aucun si mouvement réduit) ou à la modification suivante.", dark, [
  K.cell("Images seulement", [F({ dir: "v", w: 480 }, [compact("filled"), K.notice("Images distantes retirées")])]),
  K.cell("Liens seulement", [F({ dir: "v", w: 480 }, [compact("filled"), K.notice("2 liens non autorisés retirés")])]),
  K.cell("Les deux", [F({ dir: "v", w: 480 }, [compact("filled"), K.notice("Images distantes retirées · 2 liens non autorisés retirés")])]),
  K.cell("Un seul lien · variante document", [F({ dir: "v", w: 480, pad: [E[4], E[6]], fill: "surface/surface", radius: R.grand, stroke: "surface/bordure" }, [K.para(["Texte collé depuis un courriel, sans l'image ni le lien suivi."]), K.notice("1 lien non autorisé retiré")])]),
], { gap: E[8] + E[8] });

export const boards: Record<string, (d: boolean) => N> = { slash: slashBoard, toolbar: toolbarBoard, link: linkBoard, side: sideBoard, notice: noticeBoard };
