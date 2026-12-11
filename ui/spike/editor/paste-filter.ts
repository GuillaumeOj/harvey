/**
 * Paste filter for the BlockNote spike (#29, spec §2.4). Pure: HTML string in, sanitised HTML string out, no DOM
 * global beyond `DOMParser`, so #50 can lift it as is.
 *
 * Two passes:
 * 1. normalise — turn presentational markup into structure before attributes are dropped: `<style>` class rules and
 *    inline `style` → b/i/u/s tags (Google Docs, Apple HTML), Word `mso-list` paragraphs → nested ul/ol, Google Docs
 *    checklists and ul-inside-ul nesting, h4–h6 → h3, images → their alt text;
 * 2. allowlist walk — only the tags and attributes below survive; links keep their `href` only when its scheme is in
 *    `ALLOWED_LINK_SCHEMES`. Then runs of empty paragraphs → one.
 */

/** Link schemes a document may hold (same constant shape as #48/#49). Compared case-insensitively, without `:`. */
export const ALLOWED_LINK_SCHEMES = ["https", "mailto", "tel", "harvey"] as const;

/** True when `href` is an absolute URL whose scheme is allowed. Relative or unparsable URLs are refused. */
export function isAllowedHref(href: string | null | undefined): boolean {
  if (!href) return false;
  let url: URL;
  try {
    url = new URL(href.trim());
  } catch {
    return false;
  }
  const scheme = url.protocol.slice(0, -1).toLowerCase();
  return (ALLOWED_LINK_SCHEMES as readonly string[]).includes(scheme);
}

/** Elements removed with everything inside them. */
const DROP_WITH_CONTENT = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "link",
  "meta",
  "title",
  "base",
  "head",
  "svg",
  "math",
  "canvas",
  "video",
  "audio",
  "source",
  "track",
  "map",
  "button",
  "select",
  "textarea",
  "option",
  "datalist",
  "dialog",
]);

/** Elements kept, with the attributes each may keep. Anything else is unwrapped (children kept). */
const ALLOWED_TAGS: Record<string, readonly string[]> = {
  p: [],
  div: [],
  br: [],
  h1: [],
  h2: [],
  h3: [],
  ul: [],
  ol: ["start"],
  li: [],
  blockquote: [],
  pre: [],
  code: [],
  hr: [],
  table: [],
  thead: [],
  tbody: [],
  tfoot: [],
  tr: [],
  th: ["colspan", "rowspan"],
  td: ["colspan", "rowspan"],
  details: [],
  summary: [],
  a: ["href"],
  strong: [],
  b: [],
  em: [],
  i: [],
  u: [],
  s: [],
  strike: [],
  del: [],
  input: ["type", "checked"],
};

/** Headings and header cells are bold already: a bold style inside them adds no structure. */
const BOLD_EXEMPT = "h1, h2, h3, h4, h5, h6, th";

type StyleFlags = { bold?: boolean; notBold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean };

function parseDeclarations(style: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of style.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    // No `\s*!important\s*$` regex: it backtracks quadratically on a long run of spaces.
    const raw = part
      .slice(colon + 1)
      .trim()
      .toLowerCase();
    const value = raw.endsWith("!important") ? raw.slice(0, -"!important".length).trim() : raw;
    if (name) out.set(name, value);
  }
  return out;
}

function styleFlags(style: string): StyleFlags {
  const decls = parseDeclarations(style);
  const flags: StyleFlags = {};
  const weight = decls.get("font-weight");
  if (weight !== undefined) {
    if (/^(bold|bolder|[6-9]00)$/.test(weight)) flags.bold = true;
    else if (/^(normal|lighter|[1-4]00)$/.test(weight)) flags.notBold = true;
  }
  if (decls.get("font-style") === "italic" || decls.get("font-style") === "oblique") flags.italic = true;
  const decoration = `${decls.get("text-decoration") ?? ""} ${decls.get("text-decoration-line") ?? ""}`;
  if (decoration.includes("underline")) flags.underline = true;
  if (decoration.includes("line-through")) flags.strike = true;
  // The `font` shorthand carries weight and style too: `bold italic 12px Arial`.
  const shorthand = decls.get("font") ?? "";
  if (shorthand) {
    if (/(^|\s)(bold|bolder|[6-9]00)(\s|$)/.test(shorthand)) flags.bold = true;
    if (/(^|\s)(italic|oblique)(\s|$)/.test(shorthand)) flags.italic = true;
  }
  // Cocoa (TextEdit, Notes, Pages) names the bold/italic face in the font family, e.g. 'Helvetica-Bold'.
  const family = decls.get("font-family") ?? shorthand;
  if (/-(bold|black|heavy|semibold)/.test(family)) flags.bold = true;
  // The face may combine weight and slant: 'Helvetica-BoldOblique', 'Times-BoldItalic', 'Avenir-LightOblique'.
  if (/-\w*(italic|oblique)|bolditalic/.test(family)) flags.italic = true;
  return flags;
}

/** `<style>` rules of the form `tag.class {…}` / `.class {…}` (Apple and Word HTML), indexed by class name. */
function classRules(doc: Document): Map<string, string[]> {
  const rules = new Map<string, string[]>();
  for (const style of Array.from(doc.querySelectorAll("style"))) {
    const css = (style.textContent ?? "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/<!--|-->/g, "");
    // Split on `}` instead of a `([^{}]+)\{([^}]*)\}` regex: that one backtracks quadratically on a big `<style>` with
    // no braces (200 KB froze the paste for 20 s). The last chunk has no closing brace: not a rule.
    const chunks = css.split("}");
    chunks.pop();
    for (const chunk of chunks) {
      const open = chunk.indexOf("{");
      if (open < 1) continue;
      const selectors = chunk.slice(0, open);
      const body = chunk.slice(open + 1);
      for (const selector of selectors.split(",")) {
        const cls = /^\s*[a-z0-9]*\.([\w-]+)\s*$/i.exec(selector)?.[1];
        if (!cls) continue;
        const list = rules.get(cls) ?? [];
        list.push(body);
        rules.set(cls, list);
      }
    }
  }
  return rules;
}

function unwrap(el: Element): void {
  el.replaceWith(...Array.from(el.childNodes));
}

function wrapChildren(el: Element, tag: string): void {
  const doc = el.ownerDocument;
  const wrapper = doc.createElement(tag);
  wrapper.append(...Array.from(el.childNodes));
  el.append(wrapper);
}

/** List and table containers can't hold an inline wrapper (the HTML parser would move it out of a table). */
const INLINE_WRAP_CONTAINERS = new Set(["ul", "ol", "table", "thead", "tbody", "tfoot", "tr"]);

/** Wraps `el`'s content in `tag`; for a list or table container, the content of each of its items or cells instead. */
function wrapContent(el: Element, tag: string, skip?: string): void {
  const name = el.tagName.toLowerCase();
  if (!INLINE_WRAP_CONTAINERS.has(name)) {
    wrapChildren(el, tag);
    return;
  }
  const targets = name === "ul" || name === "ol" ? el.querySelectorAll(":scope > li") : el.querySelectorAll("td, th");
  for (const target of Array.from(targets)) {
    if (target.hasChildNodes() && !(skip && target.matches(skip))) wrapChildren(target, tag);
  }
}

/** Inline style that hides an element: `display: none`, `visibility: hidden`, Word's `mso-hide: all`; `!important` ignored. */
function isHiddenStyle(style: string): boolean {
  if (!/display|visibility|mso-hide/i.test(style)) return false;
  const decls = parseDeclarations(style);
  return decls.get("display") === "none" || decls.get("visibility") === "hidden" || decls.get("mso-hide") === "all";
}

/** Content the source does not show (`hidden`, inline `display: none`) must not appear once the styles are dropped. */
function dropHidden(doc: Document): void {
  for (const el of Array.from(doc.body.querySelectorAll("[hidden], [style]"))) {
    if (!el.isConnected) continue;
    if (el.hasAttribute("hidden") || isHiddenStyle(el.getAttribute("style") ?? "")) el.remove();
  }
}

/** Class rules and inline styles → semantic tags. Runs before any attribute is dropped. */
function normaliseStyles(doc: Document): void {
  const rules = classRules(doc);
  // Deepest first, so unwrapping a `<b style="font-weight:normal">` never detaches an element not yet visited.
  const elements = Array.from(doc.body.querySelectorAll("*")).reverse();
  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    const fromClasses = Array.from(el.classList)
      .flatMap((cls) => rules.get(cls) ?? [])
      .join(";");
    const style = `${fromClasses};${el.getAttribute("style") ?? ""}`;
    if (style === ";") continue;
    const flags = styleFlags(style);
    if ((tag === "b" || tag === "strong") && flags.notBold && !flags.bold) {
      // Google Docs wraps the whole clipboard in <b style="font-weight:normal" id="docs-internal-guid-…">.
      unwrap(el);
      continue;
    }
    if (!el.hasChildNodes()) continue;
    if (flags.bold && !el.closest(BOLD_EXEMPT) && tag !== "b" && tag !== "strong") wrapContent(el, "strong", "th");
    if (flags.italic && tag !== "i" && tag !== "em") wrapContent(el, "em");
    if (flags.underline && tag !== "u" && tag !== "a") wrapContent(el, "u");
    if (flags.strike && tag !== "s" && tag !== "strike" && tag !== "del") wrapContent(el, "s");
  }
}

function isBlank(node: Node | null): boolean {
  if (!node) return false;
  return node.nodeType === 8 || (node.nodeType === 3 && !node.textContent?.trim());
}

/** The nearest sibling of `node` on one side that is not a comment or whitespace-only text. */
function significantSibling(node: Node, side: "previousSibling" | "nextSibling"): Node | null {
  let sibling = node[side];
  while (sibling && isBlank(sibling)) sibling = sibling[side];
  return sibling;
}

function previousSignificant(node: Node): Node | null {
  return significantSibling(node, "previousSibling");
}

function msoList(el: Element): string | undefined {
  return parseDeclarations(el.getAttribute("style") ?? "").get("mso-list");
}

type ListFrame = { level: number; list: HTMLElement; lastItem: HTMLElement };

/**
 * Word lists are paragraphs (`mso-list: l0 level2 lfo1`) with the bullet in a `mso-list: Ignore` span. Consecutive
 * list paragraphs become nested ul/ol (level from `levelN`, ordered when the bullet looks like `1.`, `a)`, `iv.`).
 */
function normaliseWordLists(doc: Document): void {
  let stack: ListFrame[] = [];
  for (const p of Array.from(doc.body.querySelectorAll("p, h1, h2, h3, h4, h5, h6"))) {
    const match = /^l(\d+)\s+level(\d+)\s+lfo(\d+)/.exec(msoList(p) ?? "");
    if (!match) continue;
    const level = Number(match[2]);
    if (stack[0] === undefined || previousSignificant(p) !== stack[0].list) stack = [];

    let bullet = "";
    for (const span of Array.from(p.querySelectorAll("span"))) {
      if (msoList(span) !== "ignore" || !span.isConnected) continue;
      bullet += span.textContent ?? "";
      const parent = span.parentElement;
      span.remove();
      // The Symbol-font span around the bullet is left empty: drop it too.
      if (parent && parent !== p && !parent.textContent?.trim()) parent.remove();
    }
    const listTag = /^\(?([0-9]+|[a-z]|[ivxlc]+)[.)]$/i.test(bullet.replace(/ /g, " ").trim()) ? "ol" : "ul";

    while (stack.length > 0 && (stack.at(-1)?.level ?? 0) > level) stack.pop();
    const top = stack.at(-1);
    if (top && top.level === level && top.list.tagName.toLowerCase() !== listTag) stack.pop();

    const item = doc.createElement("li");
    item.append(...Array.from(p.childNodes));
    let frame = stack.at(-1);
    if (!frame || frame.level < level) {
      const list = doc.createElement(listTag);
      if (frame) frame.lastItem.append(list);
      else p.before(list);
      frame = { level, list, lastItem: item };
      stack.push(frame);
    }
    frame.list.append(item);
    frame.lastItem = item;
    p.remove();
  }
}

/** Google Docs: `<ul>` directly inside `<ul>` (nested level) and `<li role="checkbox" aria-checked>`. */
function normaliseListShapes(doc: Document): void {
  for (const list of Array.from(doc.body.querySelectorAll("ul > ul, ul > ol, ol > ul, ol > ol"))) {
    let prev = previousSignificant(list);
    if (!(prev instanceof Element) || prev.tagName.toLowerCase() !== "li") {
      const li = doc.createElement("li");
      list.before(li);
      prev = li;
    }
    (prev as Element).append(list);
  }
  for (const li of Array.from(doc.body.querySelectorAll("li[aria-checked]"))) {
    // The checkbox is drawn with an image whose alt text ("coché") must not become the item's text, and the text sits
    // in an inline-block <p> that would otherwise become a child block.
    for (const img of Array.from(li.querySelectorAll(":scope > img"))) img.remove();
    for (const p of Array.from(li.querySelectorAll(":scope > p"))) unwrap(p);
    if (li.querySelector("input[type=checkbox]")) continue;
    const box = doc.createElement("input");
    box.setAttribute("type", "checkbox");
    if (li.getAttribute("aria-checked") === "true") box.setAttribute("checked", "");
    li.prepend(box);
  }
}

function rename(el: Element, tag: string): void {
  const next = el.ownerDocument.createElement(tag);
  next.append(...Array.from(el.childNodes));
  el.replaceWith(next);
}

function normaliseHeadingsAndMedia(doc: Document): void {
  for (const h of Array.from(doc.body.querySelectorAll("h4, h5, h6"))) rename(h, "h3");
  for (const caption of Array.from(doc.body.querySelectorAll("figcaption"))) rename(caption, "p");
  for (const img of Array.from(doc.body.querySelectorAll("img"))) {
    const alt = img.getAttribute("alt")?.trim();
    if (alt) img.replaceWith(doc.createTextNode(alt));
    else img.remove();
  }
}

/** Block wrappers a table cell may hold (Word, Google Docs, Pages put one paragraph per line in a cell). */
const CELL_BLOCKS = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6"]);

function hasBlockChild(el: Element): boolean {
  return Array.from(el.children).some((child) => CELL_BLOCKS.has(child.tagName.toLowerCase()));
}

/**
 * Brings every paragraph of a cell up to a direct child of it, so `normaliseCellParagraphs` sees them all:
 * `<strong><p>a</p><p>b</p></strong>` (a bold `td`) becomes `<p><strong>a</strong></p><p><strong>b</strong></p>`, and a
 * `<div>` that wraps paragraphs is unwrapped (`<td><div><p>a</p><p>b</p></div></td>`). Innermost first.
 */
function liftCellBlocks(cell: Element): void {
  const wrappers = Array.from(cell.querySelectorAll("strong, em, u, s, div")).reverse();
  for (const el of wrappers) {
    if (el.closest("td, th") !== cell || el.parentElement === null || !hasBlockChild(el)) continue;
    const tag = el.tagName.toLowerCase();
    if (tag === "div") {
      unwrap(el);
    } else {
      // An inline mark `normaliseStyles` put around the cell's content, blocks included (`<td style="font-weight:bold">`).
      for (const child of Array.from(el.childNodes)) {
        if (child instanceof Element && CELL_BLOCKS.has(child.tagName.toLowerCase())) {
          wrapChildren(child, tag);
        } else if (!isBlank(child)) {
          const mark = el.ownerDocument.createElement(tag);
          child.replaceWith(mark);
          mark.append(child);
        }
      }
      unwrap(el);
    }
  }
}

/**
 * A table cell holds inline content only: paragraphs inside it would be merged by the editor ("c1" + "c2" → "c1c2").
 * Unwrap them and put a `<br>` between consecutive lines, so each paragraph stays on its own line in the cell.
 */
function normaliseCellParagraphs(doc: Document): void {
  for (const cell of Array.from(doc.body.querySelectorAll("td, th"))) {
    liftCellBlocks(cell);
    for (const block of Array.from(cell.children)) {
      if (!CELL_BLOCKS.has(block.tagName.toLowerCase())) continue;
      if (previousSignificant(block)) block.before(doc.createElement("br"));
      const next = block.nextSibling;
      const nextIsBlock = next instanceof Element && CELL_BLOCKS.has(next.tagName.toLowerCase());
      if (!nextIsBlock && isSignificant(next)) block.after(doc.createElement("br"));
      unwrap(block);
    }
  }
}

/** A paragraph that shows nothing: only spaces, `&nbsp;`, `<br>` and empty inline wrappers (Word's `_Hlk` anchors). */
function isEmptyParagraph(node: Node | null): boolean {
  if (!(node instanceof Element) || node.tagName.toLowerCase() !== "p") return false;
  if (node.querySelector("input[type=checkbox], hr, table, ul, ol, pre")) return false;
  // `\s` covers `&nbsp;`.
  return !/\S/.test(node.textContent ?? "");
}

/**
 * Word for Mac (through WebKit) separates sections with empty `<p> </p>` spacers, and its leading image becomes an
 * empty paragraph once dropped: each would be an empty block. A run of empty paragraphs keeps one (a blank line the
 * author meant); empty paragraphs at the start or end of their container are dropped (they would only add a blank
 * block around the pasted content). Runs last, on the sanitised tree.
 */
function collapseEmptyParagraphs(doc: Document): void {
  const empties = Array.from(doc.body.querySelectorAll("p")).filter(isEmptyParagraph);
  const isEmpty = new Set<Node>(empties);
  for (const p of empties) {
    const prev = previousSignificant(p);
    if (prev === null || isEmpty.has(prev)) p.remove();
  }
  for (const p of empties.reverse()) {
    if (p.isConnected && significantSibling(p, "nextSibling") === null) p.remove();
  }
}

function isSignificant(node: Node | null): boolean {
  return node !== null && !isBlank(node);
}

/**
 * Largest `colspan` / `rowspan` kept. prosemirror-tables builds a width × height map of the table: a pasted
 * `colspan="1000000"` freezes the editor for seconds or overflows the stack, and the paste is lost.
 */
const MAX_SPAN = 100;

/** Keeps a span attribute only as an integer in 1..MAX_SPAN (larger values are clamped, anything else dropped). */
function clampSpan(el: Element, name: string): void {
  const raw = el.getAttribute(name);
  if (raw === null) return;
  const value = /^\s*\d+\s*$/.test(raw) ? Number(raw) : 0;
  if (value < 1) el.removeAttribute(name);
  else el.setAttribute(name, String(Math.min(value, MAX_SPAN)));
}

function sanitiseNode(node: Node): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) continue;
    if (child.nodeType !== 1) {
      child.remove(); // comments (incl. Word conditional comments), processing instructions
      continue;
    }
    const el = child as Element;
    const tag = el.tagName.toLowerCase();
    if (DROP_WITH_CONTENT.has(tag)) {
      el.remove();
      continue;
    }
    if (tag === "input" && el.getAttribute("type")?.toLowerCase() !== "checkbox") {
      el.remove();
      continue;
    }
    sanitiseNode(el);
    // Own keys only: `<constructor>` must not resolve to `Object.prototype.constructor`.
    const allowed = Object.hasOwn(ALLOWED_TAGS, tag) ? ALLOWED_TAGS[tag] : undefined;
    if (!allowed || (tag === "a" && !isAllowedHref(el.getAttribute("href")))) {
      unwrap(el);
      continue;
    }
    for (const attr of Array.from(el.attributes)) {
      if (!allowed.includes(attr.name.toLowerCase())) el.removeAttribute(attr.name);
    }
    if (tag === "td" || tag === "th") {
      for (const name of ["colspan", "rowspan"]) clampSpan(el, name);
    }
    // BlockNote reads `start` with parseInt: a non-numeric value would become a NaN start number.
    if (tag === "ol" && !/^\s*-?\d{1,9}\s*$/.test(el.getAttribute("start") ?? "0")) el.removeAttribute("start");
    if (tag === "a") el.setAttribute("href", el.getAttribute("href")?.trim() ?? "");
  }
}

/** Sanitises clipboard HTML for the editor. See the module comment for what is kept. */
export function filterPastedHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  dropHidden(doc);
  normaliseStyles(doc);
  normaliseWordLists(doc);
  normaliseListShapes(doc);
  normaliseHeadingsAndMedia(doc);
  normaliseCellParagraphs(doc);
  sanitiseNode(doc.body);
  // After the allowlist walk: a paragraph whose only text sat in a dropped element (an svg <title>, a button, a
  // text input) is empty only once it is gone, and unwrapped containers (section, span) put paragraphs side by side.
  collapseEmptyParagraphs(doc);
  return doc.body.innerHTML.trim();
}
