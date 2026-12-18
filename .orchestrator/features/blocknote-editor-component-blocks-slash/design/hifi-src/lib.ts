// Builder for the hi-fi editor frames in Harvey.figcraft: emits a FigCraft-importable REST file JSON
// with every colour bound to the Harvey · Couleurs variables (modes Clair / Sombre).
const ROOT = `${import.meta.dir}/../../../../..`;
// lucide icons: the version ui/ pins, from ui/node_modules, else from bun's install cache.
const LUCIDE = await (async () => {
  const version = JSON.parse(await Bun.file(`${ROOT}/ui/package.json`).text()).dependencies["lucide-react"];
  for (const dir of [`${ROOT}/ui/node_modules/lucide-react`, `${process.env.HOME}/.bun/install/cache/lucide-react@${version}@@@1`]) {
    const pkg = Bun.file(`${dir}/package.json`);
    if ((await pkg.exists()) && JSON.parse(await pkg.text()).version === version) return `${dir}/dist/esm/icons`;
  }
  throw new Error(`lucide-react ${version} not found: run \`bun install\` in ui/`);
})();
export const tok = JSON.parse(await Bun.file(`${ROOT}/brand/tokens.json`).text());

// ---------- variables ----------
// Bindings target the variables of Harvey.figcraft (Google Drive): HARVEY_VARS is that file's `variable.export`
// (collection « Harvey · Couleurs », modes Clair / Sombre). Its meta is embedded unchanged, so importing the
// page binds to those variables instead of creating copies.
const exported = JSON.parse(await Bun.file(process.env.HARVEY_VARS ?? "").text().catch(() => { throw new Error("set HARVEY_VARS to Harvey.figcraft's variable.export JSON"); }));
const all = exported.meta ?? exported;
const coll: any = Object.values(all.variableCollections).find((c: any) => c.name === "Harvey · Couleurs");
if (!coll) throw new Error("no « Harvey · Couleurs » collection in HARVEY_VARS");
const C: string = coll.id;
const mode = (n: string) => coll.modes.find((m: any) => m.name === n).modeId as string;
export const LIGHT = mode("Clair"), DARK = mode("Sombre");
const hexRgb = (h: string) => { const n = parseInt(h.slice(1), 16); return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a: 1 }; };
const byName = new Map<string, any>(Object.values(all.variables).filter((v: any) => v.variableCollectionId === C).map((v: any) => [v.name, v]));
export const colors: Record<string, { id: string; light: string; dark: string }> = {};
const addColor = (name: string, l: string, d: string) => { const v = byName.get(name); if (!v) throw new Error(`Harvey.figcraft has no variable ${name}`); colors[name] = { id: v.id, light: l, dark: d }; };
for (const [g, grp] of Object.entries<any>(tok.color)) for (const [n, v] of Object.entries<any>(grp)) addColor(`${g}/${n}`, v.light, v.dark);
for (const [n, v] of Object.entries<any>(tok.palette.liste)) { if (n.startsWith("$")) continue; addColor(`liste/${n}`, v.light.fg, v.dark.fg); addColor(`liste/${n}-fond`, v.light.bg, v.dark.bg); }
export const meta = { variableCollections: { [C]: coll }, variables: Object.fromEntries([...byName.values()].map((v) => [v.id, v])) };

// Text styles of Harvey.figcraft: HARVEY_STYLES maps a token text style (corps, note-titre…) to the file's [style id, style name].
// A text layer is linked to its style only when it uses that token style unchanged (no bold or size override).
const styleIds: Record<string, [string, string]> = JSON.parse(await Bun.file(process.env.HARVEY_STYLES ?? "").text().catch(() => { throw new Error("set HARVEY_STYLES to the token → style id map"); }));

// ---------- tokens ----------
export const E = tok.space as Record<number, number>;
export const BOLD = Math.max(...tok.font.lecture.weights) as number; // bold in notes and the UI
export const R = tok.radius as { petit: number; moyen: number; grand: number };
const FAM: Record<string, string> = { ui: tok.font.ui.family, lecture: tok.font.lecture.family, mono: tok.font.mono.family };
export type TS = { _style?: string; fontFamily: string; fontWeight: number; fontSize: number; lineHeightPx: number; letterSpacing?: number; textCase?: string };
export const ts = (name: string, over: Partial<TS> = {}): TS => { const t = tok.text[name]; if (!t) throw new Error(name);
  const s: TS = { fontFamily: FAM[t.font], fontWeight: t.weight, fontSize: t.size, lineHeightPx: t.lineHeight };
  if (t.letterSpacing) s.letterSpacing = parseFloat(t.letterSpacing) * t.size;
  if (t.transform === "uppercase") s.textCase = "UPPER";
  return Object.keys(over).length ? { ...s, ...over } : { ...s, _style: name }; };
export const SHADOW = (() => { const m = /0 (\d+)px (\d+)px rgba\(0, 0, 0, ([\d.]+)\)/.exec(tok.shadow.flottant)!; return { y: +m[1], r: +m[2], a: +m[3] }; })();

// ---------- paints ----------
export const paint = (name: string, opacity?: number) => { const c = colors[name]; if (!c) throw new Error(`colour ${name}`);
  const p: any = { type: "SOLID", color: hexRgb(c.light), boundVariables: { color: { type: "VARIABLE_ALIAS", id: c.id } } };
  if (opacity !== undefined) p.opacity = opacity; return p; };

// ---------- nodes ----------
let nid = 1; const id = () => `9:${nid++}`;
export type N = any;
type Sz = "hug" | "fill" | "fixed";
export type FO = { name?: string; dir?: "h" | "v"; gap?: number; pad?: number | number[]; fill?: string; fillOp?: number; stroke?: string; sw?: number; sa?: "INSIDE" | "OUTSIDE" | "CENTER"; dash?: number[];
  radius?: number | number[]; w?: number; h?: number; sh?: Sz; sv?: Sz; main?: "min" | "center" | "max" | "between"; cross?: "min" | "center" | "max" | "baseline"; wrap?: boolean; crossGap?: number;
  shadow?: boolean; opacity?: number; x?: number; y?: number; abs?: boolean; clip?: boolean; dark?: boolean; strokes?: { sides: number[] } };
export const F = (o: FO, kids: N[] = []): N => ({ _k: "frame", o, kids: kids.filter(Boolean) });
export type TO = { w?: number; sh?: Sz; deco?: "UNDERLINE" | "STRIKETHROUGH"; italic?: boolean; align?: string; name?: string; x?: number; y?: number; abs?: boolean; opacity?: number };
export const T = (text: string, style: TS, color: string, o: TO = {}): N => ({ _k: "text", text, style, color, o });
export const Rect = (o: FO): N => ({ _k: "rect", o });

// icons: lucide nodes → one path in a size×size box
const scalePath = (d: string, s: number) => {
  let i = 0; const out: string[] = []; let cmd = "";
  const ws = () => { while (i < d.length && /[\s,]/.test(d[i])) i++; };
  const num = () => { ws(); const m = /^-?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/i.exec(d.slice(i))!; i += m[0].length; return parseFloat(m[0]); };
  const flag = () => { ws(); const f = d[i]; i++; return f; };
  const f = (n: number) => String(+(n * s).toFixed(3));
  while (true) { ws(); if (i >= d.length) break;
    if (/[a-zA-Z]/.test(d[i])) { cmd = d[i++]; out.push(cmd); if (/[zZ]/.test(cmd)) continue; }
    if (/[aA]/.test(cmd)) { const rx = num(), ry = num(), rot = num(), la = flag(), sw = flag(), x = num(), y = num(); out.push(f(rx), f(ry), String(rot), la, sw, f(x), f(y)); }
    else out.push(f(num())); }
  return out.join(" "); };
const shapeToPath = (tag: string, a: any): string => {
  const n = (k: string) => parseFloat(a[k] ?? 0);
  if (tag === "path") return a.d;
  if (tag === "line") return `M${n("x1")} ${n("y1")}L${n("x2")} ${n("y2")}`;
  if (tag === "polyline" || tag === "polygon") { const p = a.points.trim().split(/[\s,]+/).map(Number); let s = `M${p[0]} ${p[1]}`; for (let i = 2; i < p.length; i += 2) s += `L${p[i]} ${p[i + 1]}`; return tag === "polygon" ? s + "Z" : s; }
  if (tag === "circle") { const cx = n("cx"), cy = n("cy"), r = n("r"); return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`; }
  if (tag === "ellipse") { const cx = n("cx"), cy = n("cy"), rx = n("rx"), ry = n("ry"); return `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0`; }
  if (tag === "rect") { const x = n("x"), y = n("y"), w = n("width"), h = n("height"), r = n("rx");
    if (!r) return `M${x} ${y}h${w}v${h}h${-w}Z`;
    return `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}Z`; }
  throw new Error(tag); };
const iconCache: Record<string, string[]> = {};
const loadIcon = async (name: string) => {
  let src = await Bun.file(`${LUCIDE}/${name}.mjs`).text();
  for (let m; (m = /export \{ default \} from '\.\/(.+?)\.mjs'/.exec(src)); ) src = await Bun.file(`${LUCIDE}/${m[1]}.mjs`).text();
  const node = (new Function(`return ${/const __iconData = (\{[\s\S]*?\n\});/.exec(src)![1]}`)() as any).node as [string, any][];
  iconCache[name] = node.map(([t, a]) => shapeToPath(t, a)); };
export const ICONS = ["type", "heading-1", "heading-2", "heading-3", "list", "list-ordered", "list-checks", "list-collapse", "text-quote", "info", "code-xml", "table", "minus",
  "bold", "italic", "underline", "strikethrough", "code", "baseline", "link", "chevron-down", "chevron-right", "triangle-alert", "circle-check", "circle-x", "plus", "grip-vertical",
  "external-link", "pencil", "unlink", "check", "trash-2", "circle-alert", "message-square-warning", "indent-increase", "indent-decrease"];
await Promise.all(ICONS.map(loadIcon));
export const Icon = (name: string, size: number, color: string, o: { x?: number; y?: number; abs?: boolean } = {}): N => ({ _k: "icon", name, size, color, o });

// ---------- finalize to REST ----------
const rt = (x = 0, y = 0) => [[1, 0, x], [0, 1, y]];
const bb = (w = 1, h = 1) => ({ x: 0, y: 0, width: w, height: h });
const ALIGN: any = { min: "MIN", center: "CENTER", max: "MAX", between: "SPACE_BETWEEN", baseline: "BASELINE" };
const sizing = (r: any, o: { sh?: Sz; sv?: Sz; w?: number; h?: number }, pdir: string | undefined) => {
  const sh = o.sh ?? (o.w !== undefined ? "fixed" : "hug"); const sv = o.sv ?? (o.h !== undefined ? "fixed" : "hug");
  r.layoutSizingHorizontal = sh.toUpperCase(); r.layoutSizingVertical = sv.toUpperCase();
  if (pdir === "h") { if (sh === "fill") r.layoutGrow = 1; if (sv === "fill") r.layoutAlign = "STRETCH"; }
  if (pdir === "v") { if (sv === "fill") r.layoutGrow = 1; if (sh === "fill") r.layoutAlign = "STRETCH"; }
  return { sh, sv }; };
const place = (r: any, o: any) => { r.relativeTransform = rt(o.x ?? 0, o.y ?? 0); if (o.abs) r.layoutPositioning = "ABSOLUTE"; };
export const emit = (n: N, pdir?: string): any => {
  const o = n.o ?? {};
  if (n._k === "text") {
    const r: any = { id: id(), type: "TEXT", name: o.name ?? n.text.slice(0, 40), characters: n.text, fills: [paint(n.color)], absoluteBoundingBox: bb(o.w ?? 1, n.style.lineHeightPx) };
    const { _style, ...font } = n.style;
    const st: any = { ...font, textAutoResize: "WIDTH_AND_HEIGHT", textAlignHorizontal: o.align ?? "LEFT" };
    if (_style && JSON.stringify(ts(_style)) === JSON.stringify(n.style) && !o.italic && !o.deco) { const hit = styleIds[_style]; if (!hit) throw new Error(`no Harvey.figcraft style for ${_style}`); r.styles = { text: hit[0] }; usedStyles.set(hit[0], hit[1]); }
    if (o.italic) st.italic = true;
    if (o.deco) st.textDecoration = o.deco;
    const { sh } = sizing(r, { sh: o.sh, w: o.w }, pdir);
    if (sh !== "hug") st.textAutoResize = "HEIGHT";
    r.style = st; if (o.opacity !== undefined) r.opacity = o.opacity; place(r, o); return r; }
  if (n._k === "icon") {
    const s = n.size / 24; const r: any = { id: id(), type: "VECTOR", name: `icône ${n.name}`, absoluteBoundingBox: bb(n.size, n.size), fills: [],
      fillGeometry: iconCache[n.name].map((d) => ({ path: scalePath(d, s), windingRule: "NONZERO" })), strokes: [paint(n.color)], strokeWeight: +(2 * s).toFixed(2), strokeCap: "ROUND", strokeJoin: "ROUND", strokeAlign: "CENTER" };
    r.layoutSizingHorizontal = "FIXED"; r.layoutSizingVertical = "FIXED"; place(r, o); return r; }
  const r: any = { id: id(), type: n._k === "rect" ? "RECTANGLE" : "FRAME", name: o.name ?? (n._k === "rect" ? "forme" : "cadre"), absoluteBoundingBox: bb(o.w ?? 10, o.h ?? 10) };
  r.fills = o.fill ? [paint(o.fill, o.fillOp)] : [];
  if (o.stroke) { r.strokes = [paint(o.stroke)]; r.strokeWeight = o.sw ?? 1; r.strokeAlign = o.sa ?? "INSIDE"; if (o.dash) r.strokeDashes = o.dash;
    if (o.strokes) { const [t, rr, b, l] = o.strokes.sides; r.individualStrokeWeights = { top: t, right: rr, bottom: b, left: l }; } } else r.strokes = [];
  if (o.radius !== undefined) { if (Array.isArray(o.radius)) r.rectangleCornerRadii = o.radius; else r.cornerRadius = o.radius; }
  if (o.opacity !== undefined) r.opacity = o.opacity;
  if (o.shadow) r.effects = [{ type: "DROP_SHADOW", visible: true, color: { r: 0, g: 0, b: 0, a: SHADOW.a }, offset: { x: 0, y: SHADOW.y }, radius: SHADOW.r, spread: 0, blendMode: "NORMAL" }];
  if (o.dark) r.explicitVariableModes = { [C]: DARK };
  sizing(r, o, pdir); place(r, o);
  if (n._k === "frame") {
    r.clipsContent = o.clip ?? false;
    if (o.dir) {
      r.layoutMode = o.dir === "h" ? "HORIZONTAL" : "VERTICAL"; r.itemSpacing = o.gap ?? 0;
      const p = o.pad === undefined ? [0, 0, 0, 0] : typeof o.pad === "number" ? [o.pad, o.pad, o.pad, o.pad] : o.pad.length === 2 ? [o.pad[0], o.pad[1], o.pad[0], o.pad[1]] : o.pad;
      [r.paddingTop, r.paddingRight, r.paddingBottom, r.paddingLeft] = p;
      r.primaryAxisAlignItems = ALIGN[o.main ?? "min"]; r.counterAxisAlignItems = ALIGN[o.cross ?? "min"];
      if (o.wrap) { r.layoutWrap = "WRAP"; r.counterAxisSpacing = o.crossGap ?? 0; }
      const sh = r.layoutSizingHorizontal, sv = r.layoutSizingVertical;
      r.primaryAxisSizingMode = (o.dir === "h" ? sh : sv) === "HUG" ? "AUTO" : "FIXED"; r.counterAxisSizingMode = (o.dir === "h" ? sv : sh) === "HUG" ? "AUTO" : "FIXED";
    } else r.layoutMode = "NONE";
    r.children = n.kids.map((k: N) => emit(k, o.dir));
  }
  return r; };

const usedStyles = new Map<string, string>();
export const file = (pageName: string, frames: N[]) => {
  const children = frames.map((f) => emit(f));
  return { name: "editor-hifi", meta, styles: Object.fromEntries([...usedStyles].map(([key, name]) => [key, { key, name, styleType: "TEXT", description: "" }])),
    document: { id: "0:0", type: "DOCUMENT", children: [{ id: "0:1", type: "CANVAS", name: pageName, backgroundColor: hexRgb(tok.palette.neutre["100"]), children }] } };
};
