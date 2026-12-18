import { BOLD, E, F, Icon, R, Rect, RT, T, tok, ts, type Bg, type N, type Run } from "./lib.ts";

// BlockNote colour name → Harvey tokens (text, background)
export const NOTE_COLORS: Record<string, { label: string; fg: string; bg: string }> = {
  gray: { label: "Gris", fg: "texte/secondaire", bg: "surface/separateur" },
  brown: { label: "Brun", fg: "liste/taupe", bg: "liste/taupe-fond" },
  red: { label: "Rouge", fg: "liste/bordeaux", bg: "liste/bordeaux-fond" },
  orange: { label: "Orange", fg: "liste/rouille", bg: "liste/rouille-fond" },
  yellow: { label: "Jaune", fg: "liste/ocre", bg: "liste/ocre-fond" },
  green: { label: "Vert", fg: "liste/sauge", bg: "liste/sauge-fond" },
  blue: { label: "Bleu", fg: "liste/ardoise", bg: "liste/ardoise-fond" },
  purple: { label: "Violet", fg: "liste/indigo", bg: "liste/indigo-fond" },
  pink: { label: "Rose", fg: "liste/prune", bg: "liste/prune-fond" },
};

export type Variant = "doc" | "compact";
export const body = (v: Variant) => (v === "doc" ? ts("note-corps") : ts("corps"));
const MEASURE = tok.text["note-corps"].maxWidth as number; // --texte-note-corps-largeur-max

// ---------- rich text ----------
export type Seg = { t: string; b?: boolean; i?: boolean; u?: boolean; s?: boolean; code?: boolean; link?: boolean; fg?: string; bg?: string; sel?: boolean; caret?: boolean };
export const rich = (segs: (Seg | string)[], base: ReturnType<typeof ts>, o: { w?: number; sh?: "fill" | "hug"; color?: string; name?: string } = {}): N => {
  let text = ""; const runs: Run[] = []; const bgs: Bg[] = [];
  const code = base.fontSize > 13 ? { fontFamily: ts("mono").fontFamily, fontSize: Math.round(base.fontSize * 0.85) } : { fontFamily: ts("mono").fontFamily, fontSize: ts("mono").fontSize }; // inline code: 0.85em in the document, the mono token in compact
  for (const sg of segs) {
    const s: Seg = typeof sg === "string" ? { t: sg } : sg;
    if (s.caret) { // the caret: a light Inter bar glyph in the text colour
      runs.push({ s: text.length, e: text.length + 1, font: { fontFamily: ts("corps").fontFamily, fontWeight: 300, letterSpacing: -1 } }); text += "|"; continue; }
    const pad = s.code ? "\u2009" : ""; // the code chip's inner padding
    const start = text.length; text += pad; const s0 = text.length; text += s.t; const e0 = text.length; text += pad;
    const color = s.link ? "marque/primaire" : s.fg ? NOTE_COLORS[s.fg].fg : undefined;
    const run: Run = { s: s0, e: e0, weight: s.b ? BOLD : undefined, italic: s.i, deco: s.link || s.u ? "UNDERLINE" : s.s ? "STRIKETHROUGH" : undefined, font: s.code ? code : undefined, color };
    if (run.weight || run.italic || run.deco || run.font || run.color) runs.push(run);
    const bg = s.sel ? SELECTION.color : s.code ? "surface/separateur" : s.bg ? NOTE_COLORS[s.bg].bg : undefined;
    if (bg) bgs.push({ s: start, e: text.length, color: bg, op: s.sel ? SELECTION.op : undefined });
  }
  return RT(text, base, o.color ?? "texte/principal", runs, bgs, { name: o.name ?? text.slice(0, 40), w: o.w, sh: o.sh ?? (o.w ? "fixed" : "fill") });
};

// ---------- document blocks ----------
export const para = (segs: (Seg | string)[], v: Variant = "doc", name = "Paragraph") => F({ name, dir: "v", sh: "fill", pad: [E[1], 0] }, [rich(segs, body(v))]);
export const heading = (lvl: 1 | 2 | 3, text: string, v: Variant = "doc") => {
  const st = v === "doc" ? ts(lvl === 1 ? "note-titre" : lvl === 2 ? "note-titre-2" : "note-titre-3") : ts(lvl === 1 ? "titre-carte" : "corps-fort");
  return F({ name: `Heading ${lvl}`, dir: "v", sh: "fill", pad: [lvl === 1 ? E[6] : E[4], 0, E[1], 0] }, [T(text, st, "texte/principal", { sh: "fill" })]);
};
const marker = (kind: "bullet" | "num" | "check" | "toggle", v: Variant, depth: number, n = 1, checked = false, open = false) => {
  const lh = body(v).lineHeightPx;
  let m: N;
  if (kind === "bullet") m = T(depth % 2 ? "◦" : "•", body(v), "texte/secondaire");
  else if (kind === "num") m = T(depth % 2 ? `${String.fromCharCode(96 + n)}.` : `${n}.`, body(v), "texte/secondaire");
  else if (kind === "check") m = F({ name: checked ? "checkbox, checked" : "checkbox", w: E[4], h: E[4], radius: R.petit, fill: checked ? "marque/accent" : "surface/surface", stroke: checked ? "marque/accent" : "texte/secondaire", dir: "h", main: "center", cross: "center" }, checked ? [Icon("check", E[3], "surface/surface")] : []);
  else m = Icon(open ? "chevron-down" : "chevron-right", E[4], "texte/secondaire");
  return F({ name: "marker", dir: "h", w: E[6], h: lh, main: kind === "num" ? "max" : "center", cross: "center", pad: kind === "num" ? [0, E[1], 0, 0] : 0 }, [m]);
};
export const listItem = (kind: "bullet" | "num" | "check" | "toggle", segs: (Seg | string)[], o: { v?: Variant; depth?: number; n?: number; checked?: boolean; open?: boolean; kids?: N[] } = {}) => {
  const v = o.v ?? "doc"; const depth = o.depth ?? 0;
  const row = F({ name: "row", dir: "h", sh: "fill", gap: E[1] }, [marker(kind, v, depth, o.n, o.checked, o.open), rich(segs, body(v), { color: o.checked ? "texte/secondaire" : undefined })]);
  return F({ name: { bullet: "Bullet list item", num: "Numbered list item", check: "Check list item", toggle: "Toggle list item" }[kind], dir: "v", sh: "fill", pad: [E[1], 0, 0, depth * E[6]] }, [row, ...(o.kids ?? [])]);
};
export const quote = (segs: (Seg | string)[], v: Variant = "doc") => F({ name: "Quote", dir: "h", sh: "fill", gap: 0, pad: [E[2], 0] }, [F({ name: "left rule 2 px", dir: "v", sh: "fill", pad: [0, 0, 0, E[4]], ...CONTROL, sw: 2, strokes: { sides: [0, 0, 0, 2] } }, [rich(segs, body(v), { color: "texte/secondaire" })])]);
export const CALLOUTS = {
  info: { label: "Information", icon: "info", tone: "statut/info" },
  warning: { label: "Attention", icon: "triangle-alert", tone: "statut/attention" },
  success: { label: "Succès", icon: "circle-check", tone: "statut/succes" },
  error: { label: "Erreur", icon: "circle-x", tone: "statut/erreur" },
} as const;
export const callout = (kind: keyof typeof CALLOUTS, segs: (Seg | string)[], v: Variant = "doc", o: { focusIcon?: boolean } = {}) => {
  const c = CALLOUTS[kind]; const lh = body(v).lineHeightPx;
  const btn = F({ name: `button « Type d'encadré : ${c.label} »`, dir: "h", w: E[6], h: E[6], main: "center", cross: "center", radius: R.petit, stroke: o.focusIcon ? "marque/accent" : undefined, sw: 2, sa: "OUTSIDE" }, [Icon(c.icon, E[4], c.tone)]);
  return F({ name: `Callout ${kind}`, dir: "v", sh: "fill", pad: [E[1], 0] }, [F({ name: "callout box", dir: "h", sh: "fill", gap: E[2], pad: [E[3], E[4], E[3], E[3]], fill: `${c.tone}-fond`, stroke: c.tone, radius: R.moyen, cross: "min" },
    [F({ dir: "h", h: lh, cross: "center" }, [btn]), F({ dir: "v", sh: "fill" }, [rich(segs, body(v))])])]);
};
export const code = (lines: { t: string; c?: string }[][], lang: string) => F({ name: "Code block", dir: "v", sh: "fill", pad: [E[2], 0] }, [F({ name: "code block", dir: "v", sh: "fill", fill: "surface/fond", stroke: "surface/bordure", radius: R.moyen, pad: [E[2], E[4], E[4], E[4]], gap: E[2] }, [
  F({ name: "header", dir: "h", sh: "fill", main: "between", cross: "center" }, [F({ name: "language menu", dir: "h", gap: ICON_GAP, cross: "center", pad: [E[1], E[2]], radius: R.petit }, [T(lang, ts("mono-petit"), "texte/secondaire"), Icon("chevron-down", E[3], "texte/secondaire")])]),
  (() => { let text = ""; const runs: Run[] = [];
    lines.forEach((l, i) => { if (i) text += "\n"; for (const sg of l) { if (sg.c && sg.c !== "texte/principal") runs.push({ s: text.length, e: text.length + sg.t.length, color: sg.c }); text += sg.t; } });
    return RT(text, ts("mono"), "texte/principal", runs, [], { name: "code", sh: "fill" }); })(),
])]);
export const table = (rows: string[][], w: number) => {
  const cw = Math.floor(w / rows[0].length);
  return F({ name: "Table", dir: "v", sh: "fill", pad: [E[2], 0] }, [F({ name: "table", dir: "v", w, stroke: "surface/bordure", radius: R.petit, clip: true }, rows.map((r, i) =>
    F({ name: i === 0 ? "header row" : "row", dir: "h", sh: "fill", fill: i === 0 ? "surface/fond" : undefined, stroke: i < rows.length - 1 ? "surface/bordure" : undefined, strokes: { sides: [0, 0, 1, 0] } },
      r.map((c, j) => F({ name: "cell", dir: "h", w: cw, pad: [E[2], E[3]], stroke: j < r.length - 1 ? "surface/bordure" : undefined, strokes: { sides: [0, 1, 0, 0] } }, [T(c, i === 0 ? ts("corps-fort") : ts("corps"), "texte/principal", { sh: "fill" })])))))]);
};
export const divider = () => F({ name: "Divider", dir: "v", sh: "fill", pad: [E[4], 0] }, [Rect({ name: "rule", sh: "fill", h: 1, fill: CONTROL.stroke, fillOp: CONTROL.strokeOp })]);
export const placeholderLine = (v: Variant) => F({ name: "Empty paragraph (placeholder)", dir: "h", sh: "fill", pad: [E[1], 0], cross: "center" }, [Rect({ name: "caret", w: 1, h: body(v).lineHeightPx - 4, fill: "texte/principal" }), T("Saisissez « / » pour les commandes…", body(v), "texte/secondaire")]);

// ---------- chrome ----------
// Text selection: `--marque-primaire` at 24 % over the surface (editor-local `--editor-selection`). The brand
// `--marque-primaire-teinte` is 1.40:1 / 1.13:1 against the surface, too faint; this is 1.57:1 / 1.62:1 and keeps
// text ≥ 8.4:1 and links ≥ 4.5:1 on it.
export const SELECTION = { color: "marque/primaire", op: 0.24 };
export const ICON_GAP = E[2]; // between an icon and its label, everywhere
// Boundary of a control (field, swatch, quote rule, divider): --texte-secondaire at 75 % reaches 3:1 on --surface and
// --fond in both modes; --surface-bordure (1.3–1.5:1) stays for decorative edges (cards, menus, tables).
export const CONTROL = { stroke: "texte/secondaire", strokeOp: 0.75 };
export const ui = ts("corps"), uiStrong = ts("corps-fort"), legend = ts("legende");
export const kbd = (k: string) => T(k, ts("mono-petit"), "texte/secondaire");
export const menuBox = (name: string, w: number, kids: N[], o: { h?: number } = {}) => F({ name, dir: "v", w, h: o.h, fill: "surface/surface", stroke: "surface/bordure", radius: R.moyen, shadow: true, pad: E[1], clip: true }, kids);
export const groupHeader = (t: string) => F({ name: "group header", dir: "h", sh: "fill", pad: [E[2], E[2], E[1], E[2]] }, [T(t, legend, "texte/secondaire")]);
export const ACTIVE = (on?: boolean) => (on ? { fill: "marque/accent-teinte", stroke: "marque/accent", sw: 2, sa: "INSIDE" as const } : {}); // keyboard-active option: tint + 2 px ring inside
export const menuRow = (icon: string | null, label: string, o: { hint?: string; active?: boolean; checked?: boolean; danger?: boolean; swatch?: N; h?: number } = {}) => F({ name: `option « ${label} »${o.active ? " (active)" : ""}`, dir: "h", sh: "fill", h: o.h ?? 36, gap: ICON_GAP, pad: [0, E[2]], cross: "center", radius: R.petit, ...ACTIVE(o.active) }, [
  o.swatch ?? (icon ? F({ name: "icon", dir: "h", w: E[6], h: E[6], main: "center", cross: "center", radius: R.petit, stroke: "surface/bordure" }, [Icon(icon, E[4], o.danger ? "statut/erreur" : "texte/principal")]) : null),
  T(label, ui, o.danger ? "statut/erreur" : "texte/principal", { sh: "fill" }),
  o.hint ? kbd(o.hint) : null, o.checked ? Icon("check", E[4], "marque/accent") : null,
]);
export const tbtn = (icon: string, o: { pressed?: boolean; focus?: boolean; label?: string; chevron?: boolean; w?: number } = {}) => F({ name: `button ${icon}${o.pressed ? " (aria-pressed)" : ""}`, dir: "h", h: 28, w: o.label ? undefined : o.chevron ? 40 : 28, pad: o.label ? [0, E[2]] : 0, gap: o.label ? ICON_GAP : E[1], main: "center", cross: "center", radius: R.petit,
  fill: o.pressed ? "marque/accent" : undefined, stroke: o.focus ? "marque/accent" : undefined, sw: 2, sa: "OUTSIDE" }, [ // pressed: solid --ring, icon --surface (5.9:1 / 7.7:1)
  o.label ? T(o.label, ui, o.pressed ? "surface/surface" : "texte/principal") : Icon(icon, E[4], o.pressed ? "surface/surface" : "texte/principal"), o.chevron || o.label ? Icon("chevron-down", E[3], o.pressed ? "surface/surface" : "texte/secondaire") : null]);
export const tsep = () => Rect({ name: "separator", w: 1, h: E[4] + E[1], fill: "surface/bordure" });
export const toolbar = (o: { pressed?: string[]; focus?: string; open?: string } = {}) => F({ name: "Formatting toolbar (role=toolbar)", dir: "h", fill: "surface/surface", stroke: "surface/bordure", radius: R.moyen, shadow: true, pad: E[1], gap: E[1], cross: "center" }, [
  tbtn("type", { label: "Texte", focus: o.focus === "type", pressed: o.open === "type" }), tsep(),
  ...["bold", "italic", "underline", "strikethrough", "code"].map((i) => tbtn(i, { pressed: o.pressed?.includes(i), focus: o.focus === i })), tsep(),
  tbtn("baseline", { chevron: true, pressed: o.open === "color", focus: o.focus === "color" }), tbtn("link", { pressed: o.pressed?.includes("link"), focus: o.focus === "link" }),
]);
export const tooltip = (label: string, keys: string) => F({ name: "tooltip", dir: "h", gap: E[2], pad: [E[1], E[2]], radius: R.petit, fill: "texte/principal", cross: "center" }, [T(label, ui, "surface/surface"), T(keys, ts("mono-petit"), "surface/surface", { opacity: 0.7 })]);
export const swatch = (fg: string | null, bg: string | null, active = false) => F({ name: "swatch", dir: "h", w: E[6], h: E[6], main: "center", cross: "center", radius: R.petit, fill: bg ?? "surface/surface", ...(active ? { stroke: "marque/accent", sw: 2 } : CONTROL) }, fg ? [T("A", { ...ui, fontWeight: BOLD }, fg)] : []);
export const field = (o: { value?: string; placeholder?: string; error?: boolean; focus?: boolean; w?: number; sh?: "fill" }) => F({ name: "field", dir: "h", w: o.w, sh: o.sh, h: 32, pad: [0, E[2]], cross: "center", radius: R.petit, fill: "surface/surface", ...(o.error ? { stroke: "statut/erreur" } : o.focus ? { stroke: "marque/accent", sw: 2 } : CONTROL) },
  [o.value ? T(o.value, ui, "texte/principal", { sh: "fill" }) : T(o.placeholder ?? "", ui, "texte/secondaire", { sh: "fill" })]);
export const iconBtn = (icon: string, o: { label?: string; danger?: boolean } = {}) => F({ name: `button ${o.label ?? icon}`, dir: "h", h: 28, w: o.label ? undefined : 28, pad: o.label ? [0, E[2]] : 0, gap: ICON_GAP, main: "center", cross: "center", radius: R.petit }, [
  Icon(icon, E[4], o.danger ? "statut/erreur" : "texte/principal"), o.label ? T(o.label, ui, o.danger ? "statut/erreur" : "texte/principal") : null]);
export const notice = (text: string) => F({ name: "Paste notice (role=status)", dir: "h", gap: ICON_GAP, cross: "center", pad: [E[2], 0, 0, 0] }, [Icon("info", E[4], "texte/secondaire"), T(text, ts("corps"), "texte/secondaire")]);
export const sideMenu = (o: { hoverHandle?: boolean } = {}) => F({ name: "side menu (aria-hidden)", dir: "h", gap: 0, cross: "center" }, [
  F({ name: "button +", dir: "h", w: E[6], h: E[6], main: "center", cross: "center", radius: R.petit }, [Icon("plus", E[4], "texte/secondaire")]),
  F({ name: "drag handle ⠿", dir: "h", w: E[6], h: E[6], main: "center", cross: "center", radius: R.petit, fill: o.hoverHandle ? "surface/separateur" : undefined }, [Icon("grip-vertical", E[4], o.hoverHandle ? "texte/principal" : "texte/secondaire")])]);

// ---------- layout ----------
export const cell = (title: string, kids: N[], o: { w?: number; gap?: number } = {}) => F({ name: title, dir: "v", gap: o.gap ?? E[3], w: o.w }, [T(title, legend, "texte/secondaire"), ...kids]);
export const board = (name: string, title: string, sub: string, dark: boolean, kids: N[], o: { w?: number; gap?: number } = {}) => F({ name: `${name}-${dark ? "dark" : "light"}`, dark, dir: "v", w: o.w ?? 1280, fill: "surface/fond", pad: E[8] + E[8], gap: E[8] }, [
  F({ name: "title", dir: "v", gap: E[1], sh: "fill" }, [T(`${title} · ${dark ? "Dark" : "Light"}`, ts("titre-page"), "texte/principal"), T(sub, ui, "texte/secondaire", { sh: "fill" })]),
  F({ name: "content", dir: "h", wrap: true, sh: "fill", gap: o.gap ?? E[8] + E[8], crossGap: E[8] + E[6] }, kids),
]);
export { MEASURE };
