import { E, F, Icon, R, Rect, T, ts, type N } from "./lib.ts";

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
const bold = (_v: Variant) => ({ fontWeight: 600 });
const MEASURE = 680; // --texte-note-corps-largeur-max

// ---------- rich text ----------
export type Seg = { t: string; b?: boolean; i?: boolean; u?: boolean; s?: boolean; code?: boolean; link?: boolean; fg?: string; bg?: string; sel?: boolean; caret?: boolean };
export const rich = (segs: (Seg | string)[], base: ReturnType<typeof ts>, o: { w?: number; sh?: "fill" | "hug"; color?: string; name?: string } = {}): N => {
  const out: N[] = [];
  for (const sg of segs) {
    const s: Seg = typeof sg === "string" ? { t: sg } : sg;
    if (s.caret) { out.push(Rect({ name: "curseur", w: 1, h: base.lineHeightPx - 4, fill: "texte/principal" })); continue; }
    const words = s.code ? [s.t] : (s.t.match(/\S+\s*|\s+/g) ?? []);
    for (const w of words) {
      let style = s.code ? ts("mono", { lineHeightPx: base.lineHeightPx, fontSize: base.fontSize > 13 ? Math.round(base.fontSize * 0.85) : ts("mono").fontSize }) : { ...base }; // inline code: 0.85em in the document, the mono token in compact
      if (s.b) style = { ...style, ...bold("doc") };
      const color = s.link ? "marque/primaire" : s.fg ? NOTE_COLORS[s.fg].fg : (o.color ?? "texte/principal");
      const t = T((s.code ? w.replace(/ /g, "\u00a0") : w).replace(/\s+$/, "\u00a0"), style, color, { deco: s.link || s.u ? "UNDERLINE" : s.s ? "STRIKETHROUGH" : undefined, italic: s.i });
      const bg = s.sel ? "marque/primaire-teinte" : s.code ? "surface/separateur" : s.bg ? NOTE_COLORS[s.bg].bg : undefined;
      out.push(bg ? F({ name: s.code ? "code en ligne" : s.sel ? "sélection" : "surlignage", dir: "h", fill: bg, pad: s.code ? [0, E[1]] : 0, radius: s.code ? R.petit : 0 }, [t]) : t);
    }
  }
  return F({ name: o.name ?? "texte riche", dir: "h", wrap: true, w: o.w, sh: o.sh ?? (o.w ? "fixed" : "fill"), cross: "center" }, out);
};

// ---------- document blocks ----------
export const para = (segs: (Seg | string)[], v: Variant = "doc", name = "Paragraphe") => F({ name, dir: "v", sh: "fill", pad: [E[1], 0] }, [rich(segs, body(v))]);
export const heading = (lvl: 1 | 2 | 3, text: string, v: Variant = "doc") => {
  const st = v === "doc" ? ts(lvl === 1 ? "note-titre" : lvl === 2 ? "note-titre-2" : "note-titre-3") : ts(lvl === 1 ? "titre-carte" : "corps-fort");
  return F({ name: `Titre ${lvl}`, dir: "v", sh: "fill", pad: [lvl === 1 ? E[6] : E[4], 0, E[1], 0] }, [T(text, st, "texte/principal", { sh: "fill" })]);
};
const marker = (kind: "bullet" | "num" | "check" | "toggle", v: Variant, depth: number, n = 1, checked = false, open = false) => {
  const lh = body(v).lineHeightPx;
  let m: N;
  if (kind === "bullet") m = T(depth % 2 ? "◦" : "•", body(v), "texte/secondaire");
  else if (kind === "num") m = T(depth % 2 ? `${String.fromCharCode(96 + n)}.` : `${n}.`, body(v), "texte/secondaire");
  else if (kind === "check") m = F({ name: checked ? "case cochée" : "case", w: E[4], h: E[4], radius: R.petit, fill: checked ? "marque/accent" : "surface/surface", stroke: checked ? "marque/accent" : "texte/secondaire", dir: "h", main: "center", cross: "center" }, checked ? [Icon("check", E[3], "surface/surface")] : []);
  else m = Icon(open ? "chevron-down" : "chevron-right", E[4], "texte/secondaire");
  return F({ name: "repère", dir: "h", w: E[6], h: lh, main: kind === "num" ? "max" : "center", cross: "center", pad: kind === "num" ? [0, E[1], 0, 0] : 0 }, [m]);
};
export const listItem = (kind: "bullet" | "num" | "check" | "toggle", segs: (Seg | string)[], o: { v?: Variant; depth?: number; n?: number; checked?: boolean; open?: boolean; kids?: N[] } = {}) => {
  const v = o.v ?? "doc"; const depth = o.depth ?? 0;
  const row = F({ name: "ligne", dir: "h", sh: "fill", gap: E[1] }, [marker(kind, v, depth, o.n, o.checked, o.open), rich(segs, body(v), { color: o.checked ? "texte/secondaire" : undefined })]);
  return F({ name: { bullet: "Liste à puces", num: "Liste numérotée", check: "Liste de tâches", toggle: "Liste dépliable" }[kind], dir: "v", sh: "fill", pad: [E[1], 0, 0, depth * E[6]] }, [row, ...(o.kids ?? [])]);
};
export const toggleEmpty = (v: Variant = "doc") => F({ name: "dépliable vide", dir: "h", sh: "fill", pad: [E[1], 0, E[1], E[6] + E[1]] }, [T("Rien à afficher.", body(v), "texte/secondaire")]);
export const quote = (segs: (Seg | string)[], v: Variant = "doc") => F({ name: "Citation", dir: "h", sh: "fill", gap: 0, pad: [E[2], 0] }, [F({ name: "filet gauche 2 px", dir: "v", sh: "fill", pad: [0, 0, 0, E[4]], stroke: "surface/bordure", sw: 2, strokes: { sides: [0, 0, 0, 2] } }, [rich(segs, body(v), { color: "texte/secondaire" })])]);
export const CALLOUTS = {
  info: { label: "Information", icon: "info", tone: "statut/info" },
  warning: { label: "Attention", icon: "triangle-alert", tone: "statut/attention" },
  success: { label: "Succès", icon: "circle-check", tone: "statut/succes" },
  error: { label: "Erreur", icon: "circle-x", tone: "statut/erreur" },
} as const;
export const callout = (kind: keyof typeof CALLOUTS, segs: (Seg | string)[], v: Variant = "doc", o: { focusIcon?: boolean } = {}) => {
  const c = CALLOUTS[kind]; const lh = body(v).lineHeightPx;
  const btn = F({ name: `bouton « Type d'encadré : ${c.label} »`, dir: "h", w: E[6], h: E[6], main: "center", cross: "center", radius: R.petit, stroke: o.focusIcon ? "marque/accent" : undefined, sw: 2, sa: "OUTSIDE" }, [Icon(c.icon, E[4], c.tone)]);
  return F({ name: `Encadré ${kind}`, dir: "v", sh: "fill", pad: [E[1], 0] }, [F({ name: "encadré", dir: "h", sh: "fill", gap: E[2], pad: [E[3], E[4], E[3], E[3]], fill: `${c.tone}-fond`, stroke: c.tone, radius: R.moyen, cross: "min" },
    [F({ dir: "h", h: lh, cross: "center" }, [btn]), F({ dir: "v", sh: "fill" }, [rich(segs, body(v))])])]);
};
export const code = (lines: { t: string; c?: string }[][], lang: string) => F({ name: "Code", dir: "v", sh: "fill", pad: [E[2], 0] }, [F({ name: "bloc de code", dir: "v", sh: "fill", fill: "surface/fond", stroke: "surface/bordure", radius: R.moyen, pad: [E[2], E[4], E[4], E[4]], gap: E[2] }, [
  F({ name: "en-tête", dir: "h", sh: "fill", main: "between", cross: "center" }, [F({ name: "langage", dir: "h", gap: E[1], cross: "center", pad: [E[1], E[2]], radius: R.petit }, [T(lang, ts("mono-petit"), "texte/secondaire"), Icon("chevron-down", E[3], "texte/secondaire")])]),
  F({ name: "lignes", dir: "v", sh: "fill" }, lines.map((l) => F({ dir: "h", sh: "fill" }, l.map((s) => T(s.t, ts("mono"), s.c ?? "texte/principal"))))),
])]);
export const table = (rows: string[][], w: number) => {
  const cw = Math.floor(w / rows[0].length);
  return F({ name: "Tableau", dir: "v", sh: "fill", pad: [E[2], 0] }, [F({ name: "tableau", dir: "v", w, stroke: "surface/bordure", radius: R.petit, clip: true }, rows.map((r, i) =>
    F({ name: i === 0 ? "ligne d'en-tête" : "ligne", dir: "h", sh: "fill", fill: i === 0 ? "surface/fond" : undefined, stroke: i < rows.length - 1 ? "surface/bordure" : undefined, strokes: { sides: [0, 0, 1, 0] } },
      r.map((c, j) => F({ name: "cellule", dir: "h", w: cw, pad: [E[2], E[3]], stroke: j < r.length - 1 ? "surface/bordure" : undefined, strokes: { sides: [0, 1, 0, 0] } }, [T(c, i === 0 ? ts("corps-fort") : ts("corps"), "texte/principal", { sh: "fill" })])))))]);
};
export const divider = () => F({ name: "Séparateur", dir: "v", sh: "fill", pad: [E[4], 0] }, [Rect({ name: "filet", sh: "fill", h: 1, fill: "surface/bordure" })]);
export const placeholderLine = (v: Variant) => F({ name: "Paragraphe vide (placeholder)", dir: "h", sh: "fill", pad: [E[1], 0], cross: "center" }, [Rect({ name: "curseur", w: 1, h: body(v).lineHeightPx - 4, fill: "texte/principal" }), T("Saisissez « / » pour les commandes…", body(v), "texte/secondaire")]);

// ---------- chrome ----------
export const ui = ts("corps"), uiStrong = ts("corps-fort"), legend = ts("legende"), caption = ts("corps");
export const kbd = (k: string) => T(k, ts("mono-petit"), "texte/secondaire");
export const menuBox = (name: string, w: number, kids: N[], o: { h?: number } = {}) => F({ name, dir: "v", w, h: o.h, fill: "surface/surface", stroke: "surface/bordure", radius: R.moyen, shadow: true, pad: E[1], clip: true }, kids);
export const groupHeader = (t: string) => F({ name: "en-tête de groupe", dir: "h", sh: "fill", pad: [E[2], E[2], E[1], E[2]] }, [T(t, legend, "texte/secondaire")]);
export const menuRow = (icon: string | null, label: string, o: { hint?: string; active?: boolean; checked?: boolean; danger?: boolean; swatch?: N; h?: number } = {}) => F({ name: `option « ${label} »${o.active ? " (active)" : ""}`, dir: "h", sh: "fill", h: o.h ?? 36, gap: E[2], pad: [0, E[2]], cross: "center", radius: R.petit, fill: o.active ? "marque/accent-teinte" : undefined }, [
  o.swatch ?? (icon ? F({ name: "icône", dir: "h", w: E[6], h: E[6], main: "center", cross: "center", radius: R.petit, stroke: "surface/bordure" }, [Icon(icon, E[4], o.danger ? "statut/erreur" : "texte/principal")]) : null),
  T(label, ui, o.danger ? "statut/erreur" : "texte/principal", { sh: "fill" }),
  o.hint ? kbd(o.hint) : null, o.checked ? Icon("check", E[4], "marque/accent") : null,
]);
export const tbtn = (icon: string, o: { pressed?: boolean; focus?: boolean; label?: string; chevron?: boolean; w?: number } = {}) => F({ name: `bouton ${icon}${o.pressed ? " (aria-pressed)" : ""}`, dir: "h", h: 28, w: o.label ? undefined : o.chevron ? 40 : 28, pad: o.label ? [0, E[2]] : 0, gap: E[1], main: "center", cross: "center", radius: R.petit,
  fill: o.pressed ? "marque/accent-teinte" : undefined, stroke: o.focus ? "marque/accent" : undefined, sw: 2, sa: "OUTSIDE" }, [
  o.label ? T(o.label, ui, "texte/principal") : Icon(icon, E[4], o.pressed ? "marque/accent" : "texte/principal"), o.chevron || o.label ? Icon("chevron-down", E[3], "texte/secondaire") : null]);
export const tsep = () => Rect({ name: "séparateur", w: 1, h: E[4] + E[1], fill: "surface/bordure" });
export const toolbar = (o: { pressed?: string[]; focus?: string; open?: string } = {}) => F({ name: "Barre de mise en forme (role=toolbar)", dir: "h", fill: "surface/surface", stroke: "surface/bordure", radius: R.moyen, shadow: true, pad: E[1], gap: E[1], cross: "center" }, [
  tbtn("type", { label: "Texte", focus: o.focus === "type", pressed: o.open === "type" }), tsep(),
  ...["bold", "italic", "underline", "strikethrough", "code"].map((i) => tbtn(i, { pressed: o.pressed?.includes(i), focus: o.focus === i })), tsep(),
  tbtn("baseline", { chevron: true, pressed: o.open === "color", focus: o.focus === "color" }), tbtn("link", { pressed: o.pressed?.includes("link"), focus: o.focus === "link" }),
]);
export const tooltip = (label: string, keys: string) => F({ name: "infobulle", dir: "h", gap: E[2], pad: [E[1], E[2]], radius: R.petit, fill: "texte/principal", cross: "center" }, [T(label, ui, "surface/surface"), T(keys, ts("mono-petit"), "surface/surface", { opacity: 0.7 })]);
export const swatch = (fg: string | null, bg: string | null, active = false) => F({ name: "pastille", dir: "h", w: E[6], h: E[6], main: "center", cross: "center", radius: R.petit, fill: bg ?? "surface/surface", stroke: active ? "marque/accent" : "surface/bordure", sw: active ? 2 : 1 }, fg ? [T("A", { ...ui, fontWeight: 600 }, fg)] : []);
export const field = (o: { value?: string; placeholder?: string; error?: boolean; focus?: boolean; w?: number; sh?: "fill" }) => F({ name: "champ", dir: "h", w: o.w, sh: o.sh, h: 32, pad: [0, E[2]], cross: "center", radius: R.petit, fill: "surface/surface", stroke: o.error ? "statut/erreur" : o.focus ? "marque/accent" : "surface/bordure", sw: o.focus ? 2 : 1 },
  [o.value ? T(o.value, ui, "texte/principal", { sh: "fill" }) : T(o.placeholder ?? "", ui, "texte/secondaire", { sh: "fill" })]);
export const iconBtn = (icon: string, o: { label?: string; danger?: boolean } = {}) => F({ name: `bouton ${o.label ?? icon}`, dir: "h", h: 28, w: o.label ? undefined : 28, pad: o.label ? [0, E[2]] : 0, gap: E[1], main: "center", cross: "center", radius: R.petit }, [
  o.label ? T(o.label, ui, o.danger ? "statut/erreur" : "texte/principal") : null, Icon(icon, E[4], o.danger ? "statut/erreur" : "texte/principal")]);
export const notice = (text: string) => F({ name: "Notice de collage (role=status)", dir: "h", gap: E[2], cross: "center", pad: [E[2], 0, 0, 0] }, [Icon("info", E[4], "texte/secondaire"), T(text, ts("corps"), "texte/secondaire")]);
export const sideMenu = (o: { hoverHandle?: boolean } = {}) => F({ name: "menu latéral (aria-hidden)", dir: "h", gap: 0, cross: "center" }, [
  F({ name: "bouton +", dir: "h", w: E[6], h: E[6], main: "center", cross: "center", radius: R.petit }, [Icon("plus", E[4], "texte/secondaire")]),
  F({ name: "poignée ⠿", dir: "h", w: E[6], h: E[6], main: "center", cross: "center", radius: R.petit, fill: o.hoverHandle ? "surface/separateur" : undefined }, [Icon("grip-vertical", E[4], o.hoverHandle ? "texte/principal" : "texte/secondaire")])]);

// ---------- layout ----------
export const label = (t: string) => T(t, legend, "texte/secondaire");
export const note = (t: string, w = 320) => T(t, caption, "texte/secondaire", { w });
export const cell = (title: string, kids: N[], o: { w?: number; gap?: number } = {}) => F({ name: title, dir: "v", gap: o.gap ?? E[3], w: o.w }, [label(title), ...kids]);
export const board = (name: string, title: string, sub: string, dark: boolean, kids: N[], o: { w?: number; gap?: number } = {}) => F({ name: `${name}-${dark ? "dark" : "light"}`, dark, dir: "v", w: o.w ?? 1280, fill: "surface/fond", pad: E[8] + E[8], gap: E[8] }, [
  F({ name: "titre", dir: "v", gap: E[1], sh: "fill" }, [T(`${title} · ${dark ? "Sombre" : "Clair"}`, ts("titre-page"), "texte/principal"), T(sub, ui, "texte/secondaire", { sh: "fill" })]),
  F({ name: "contenu", dir: "h", wrap: true, sh: "fill", gap: o.gap ?? E[8] + E[8], crossGap: E[8] + E[6] }, kids),
]);
export { MEASURE };
