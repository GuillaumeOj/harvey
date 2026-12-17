/**
 * Paste sanitiser (spec §3.7–§3.8, FR-41, SPEC §6.10). Pure: HTML string in, sanitised HTML and what was removed
 * out, `DOMParser` as the only DOM global. Lifted from the spike (`ui/spike/editor/paste-filter.ts`, ADR-006) with the
 * review fixes: nested lists in `wrapContent`, Word `lfoN` list ids, `<b><span style="font-weight:normal">`.
 *
 * External HTML (`text/html` from another app, HTML drops) goes through two passes:
 * 1. normalise: presentational markup becomes structure before attributes are dropped: `<style>` class rules and
 *    inline `style` → b/i/u/s tags (Google Docs, Apple HTML), Word `mso-list` paragraphs → nested ul/ol, Google Docs
 *    checklists and ul-inside-ul nesting, h4–h6 → h3, images → their alt text;
 * 2. allowlist walk: only the tags and attributes below survive; links keep their `href` only when `isAllowedHref`
 *    accepts it. Then runs of empty paragraphs → one.
 *
 * Internal HTML (`blocknote/html`, the editor's own clipboard, `{ internal: true }`) is filtered too, because another
 * app can forge that type (ADR-006 open question 6): no normalisation (it is already the editor's structure), and an
 * allowlist that also keeps `span` and the `data-*` attributes the schema's blocks and inline content need, registered
 * through `registerInternalAttributes`.
 */
import { isAllowedHref } from "../links";

export type SanitiseResult = {
  html: string;
  /** What the sanitiser took out, for the paste notice. Counts only: never the content. */
  removed: { media: number; links: number };
};

export type SanitiseOptions = {
  /** The `blocknote/html` variant: keeps the registered `data-*` attributes and `span`, skips normalisation. */
  internal?: boolean;
};

// --- Internal attributes ----------------------------------------------------------------------------------------

/** BlockNote's own structural attributes, present in every internal clipboard whatever the schema. */
const CORE_INTERNAL_ATTRIBUTES = [
  "data-node-type",
  "data-id",
  "data-content-type",
  "data-inline-content-type",
  "data-style-type",
  "data-value",
  "data-editable",
];

const internalAttributes = new Set<string>(CORE_INTERNAL_ATTRIBUTES);

const DATA_ATTRIBUTE = /^data-[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Adds `data-*` attributes the `blocknote/html` variant keeps (a block's or an inline content's props, e.g. the
 * callout's `data-variant`, #51's mention props). The only way to extend the internal allowlist:
 * `createHarveySchema({ internalAttributes })` calls it. Anything that is not a lowercase `data-*` name throws, so an
 * event handler, `style` or `href` can never be allowed this way.
 */
export function registerInternalAttributes(names: Iterable<string>): void {
  const list = Array.from(names);
  for (const name of list) {
    if (!DATA_ATTRIBUTE.test(name)) throw new Error(`registerInternalAttributes: "${name}" is not a data-* attribute`);
  }
  for (const name of list) internalAttributes.add(name);
}

/** The attributes the internal variant keeps today (sorted), for tests and diagnostics. */
export function registeredInternalAttributes(): string[] {
  return Array.from(internalAttributes).sort();
}

// --- Allowlist --------------------------------------------------------------------------------------------------

/** Elements removed with everything inside them. Those marked as media count in `removed.media`. */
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

/** Dropped elements that are content the user sees as media (the « Images distantes retirées » notice). */
const MEDIA = new Set(["iframe", "frame", "object", "embed", "applet", "svg", "canvas", "video", "audio"]);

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

/** Extra elements of the internal variant: styled runs (`<span data-style-type>`) and table column groups. */
const INTERNAL_EXTRA_TAGS: Record<string, readonly string[]> = { span: [], colgroup: [], col: [] };

/** Cells of the internal variant also keep `colwidth` (the editor's resized column widths, e.g. `colwidth="200,150"`). */
const INTERNAL_CELL_ATTRIBUTES: readonly string[] = [...(ALLOWED_TAGS.td ?? []), "colwidth"];

/** One to `MAX_SPAN` widths of one to four digits, comma separated; anything else is dropped. */
const COLWIDTH = /^\d{1,4}(,\d{1,4}){0,99}$/;

function allowedAttributes(tag: string, internal: boolean): readonly string[] | undefined {
  if (internal && (tag === "td" || tag === "th")) return INTERNAL_CELL_ATTRIBUTES;
  // Own keys only: `<constructor>` must not resolve to `Object.prototype.constructor`.
  if (Object.hasOwn(ALLOWED_TAGS, tag)) return ALLOWED_TAGS[tag];
  if (internal && Object.hasOwn(INTERNAL_EXTRA_TAGS, tag)) return INTERNAL_EXTRA_TAGS[tag];
  return undefined;
}

// --- Styles -----------------------------------------------------------------------------------------------------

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

/** The style an element gets from its class rules and its `style` attribute, class rules first. */
function effectiveStyle(el: Element, rules: Map<string, string[]>): string {
  const fromClasses = Array.from(el.classList)
    .flatMap((cls) => rules.get(cls) ?? [])
    .join(";");
  return `${fromClasses};${el.getAttribute("style") ?? ""}`;
}

function tagOf(el: Element): string {
  return el.tagName.toLowerCase();
}

function unwrap(el: Element): void {
  el.replaceWith(...Array.from(el.childNodes));
}

function isBlank(node: Node | null): boolean {
  if (!node) return false;
  return node.nodeType === 8 || (node.nodeType === 3 && !node.textContent?.trim());
}

/** Elements that hold blocks or are blocks: an inline mark (`<strong>`) must never wrap one. */
const BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "details",
  "div",
  "dl",
  "dd",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "summary",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
]);

function isBlockElement(node: Node): boolean {
  return node instanceof Element && BLOCK_TAGS.has(tagOf(node));
}

/** List and table containers can't hold an inline wrapper (the HTML parser would move it out of a table). */
const LIST_CONTAINERS = new Set(["ul", "ol"]);
const TABLE_CONTAINERS = new Set(["table", "thead", "tbody", "tfoot", "tr"]);

/**
 * Wraps the inline runs of `el` in `tag`, recursing into its block children instead of wrapping them: a style set on a
 * list item that holds a nested list marks the item's text and the nested items, never `<strong><ul>…</ul></strong>`
 * (ADR-006 review finding). Whitespace-only runs are left alone.
 */
function wrapInlineRuns(el: Element, tag: string, skip: string | undefined): void {
  let run: ChildNode[] = [];
  const flush = () => {
    const first = run[0];
    if (first && run.some((node) => !isBlank(node))) {
      const wrapper = el.ownerDocument.createElement(tag);
      first.before(wrapper);
      wrapper.append(...run);
    }
    run = [];
  };
  for (const child of Array.from(el.childNodes)) {
    if (child instanceof Element && isBlockElement(child)) {
      flush();
      wrapContent(child, tag, skip);
    } else {
      run.push(child);
    }
  }
  flush();
}

/** Wraps `el`'s content in `tag`; for a list or table container, the content of each of its items or cells instead. */
function wrapContent(el: Element, tag: string, skip?: string): void {
  const name = tagOf(el);
  let targets: Element[];
  if (LIST_CONTAINERS.has(name)) targets = Array.from(el.querySelectorAll(":scope > li"));
  else if (TABLE_CONTAINERS.has(name)) targets = Array.from(el.querySelectorAll("td, th"));
  else targets = [el];
  for (const target of targets) {
    if (target.hasChildNodes() && !(skip && target !== el && target.matches(skip))) wrapInlineRuns(target, tag, skip);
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

function isBoldTag(el: Element): boolean {
  const tag = tagOf(el);
  return tag === "b" || tag === "strong";
}

function showsSomething(el: Element): boolean {
  return /\S/.test(el.textContent ?? "") || el.querySelector("br, img, input, hr") !== null;
}

/** The nearest `b` / `strong` ancestor of `el` reached through inline elements only, or null. */
function nearestBoldAncestor(el: Element, root: Element): Element | null {
  for (let parent = el.parentElement; parent && parent !== root; parent = parent.parentElement) {
    if (isBoldTag(parent)) return parent;
    if (isBlockElement(parent)) return null;
  }
  return null;
}

/**
 * `<b>a<span style="font-weight:normal">b</span>c</b>`: the inline style wins over the ancestor tag (ADR-006 open
 * question 8), one level of inheritance: the nearest `b`/`strong` ancestor is split around the span, so `a` and `c`
 * stay bold and `b` is not. Only when everything between them is inline, and only when that ancestor is itself bold
 * (Google Docs' `<b style="font-weight:normal">` wrapper is not, `normaliseStyles` unwraps it).
 */
function resolveNotBoldInsideBold(doc: Document, rules: Map<string, string[]>): void {
  const candidates = Array.from(doc.body.querySelectorAll("[style], [class]")).filter((el) => {
    if (isBoldTag(el)) return false;
    const flags = styleFlags(effectiveStyle(el, rules));
    return flags.notBold === true && !flags.bold;
  });
  for (const el of candidates) {
    if (!el.isConnected) continue;
    const bold = nearestBoldAncestor(el, doc.body);
    if (!bold || styleFlags(effectiveStyle(bold, rules)).notBold) continue;
    const before = doc.createRange();
    before.setStart(bold, 0);
    before.setEndBefore(el);
    const after = doc.createRange();
    after.setStartAfter(el);
    after.setEnd(bold, bold.childNodes.length);
    const head = bold.cloneNode(false) as Element;
    head.append(before.extractContents());
    const tail = bold.cloneNode(false) as Element;
    tail.append(after.extractContents());
    // The range extraction leaves empty clones of the wrappers it cut through: keep a side only if it shows something.
    if (showsSomething(head)) bold.before(head);
    if (showsSomething(tail)) bold.after(tail);
    // What is left of `bold` is the path down to `el`: no longer bold.
    unwrap(bold);
  }
}

/** Class rules and inline styles → semantic tags. Runs before any attribute is dropped. */
function normaliseStyles(doc: Document, rules: Map<string, string[]>): void {
  // Deepest first, so unwrapping a `<b style="font-weight:normal">` never detaches an element not yet visited.
  const elements = Array.from(doc.body.querySelectorAll("*")).reverse();
  for (const el of elements) {
    const tag = tagOf(el);
    const style = effectiveStyle(el, rules);
    if (style === ";") continue;
    const flags = styleFlags(style);
    if (isBoldTag(el) && flags.notBold && !flags.bold) {
      // Google Docs wraps the whole clipboard in <b style="font-weight:normal" id="docs-internal-guid-…">.
      unwrap(el);
      continue;
    }
    if (!el.hasChildNodes()) continue;
    if (flags.bold && !el.closest(BOLD_EXEMPT) && !isBoldTag(el)) wrapContent(el, "strong", "th");
    if (flags.italic && tag !== "i" && tag !== "em") wrapContent(el, "em");
    if (flags.underline && tag !== "u" && tag !== "a") wrapContent(el, "u");
    if (flags.strike && tag !== "s" && tag !== "strike" && tag !== "del") wrapContent(el, "s");
  }
}

// --- Lists ------------------------------------------------------------------------------------------------------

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

const ORDERED_BULLET = /^\(?([0-9]+|[a-z]|[ivxlc]+)[.)]$/i;

/**
 * Word lists are paragraphs (`mso-list: l0 level2 lfo1`) with the bullet in a `mso-list: Ignore` span. Consecutive
 * list paragraphs of the same list become nested ul/ol (level from `levelN`, ordered when the bullet looks like `1.`,
 * `a)`, `iv.`). The list identity is `lN` + `lfoN`: when it changes between two adjacent paragraphs a new list starts
 * (ADR-006 review finding), and a new numbered list keeps its first number as `start`, so the editor does not
 * continue the previous list's numbering.
 */
function normaliseWordLists(doc: Document): void {
  let stack: ListFrame[] = [];
  let listId = "";
  for (const p of Array.from(doc.body.querySelectorAll("p, h1, h2, h3, h4, h5, h6"))) {
    const match = /^l(\d+)\s+level(\d+)\s+lfo(\d+)/.exec(msoList(p) ?? "");
    if (!match) continue;
    const level = Number(match[2]);
    const id = `${match[1]}:${match[3]}`;
    const adjacent = stack[0] !== undefined && previousSignificant(p) === stack[0].list;
    if (!adjacent || id !== listId) stack = [];
    listId = id;

    let bullet = "";
    for (const span of Array.from(p.querySelectorAll("span"))) {
      if (msoList(span) !== "ignore" || !span.isConnected) continue;
      bullet += span.textContent ?? "";
      const parent = span.parentElement;
      span.remove();
      // The Symbol-font span around the bullet is left empty: drop it too.
      if (parent && parent !== p && !parent.textContent?.trim()) parent.remove();
    }
    const marker = bullet.replace(/\u00a0/g, " ").trim();
    const listTag = ORDERED_BULLET.test(marker) ? "ol" : "ul";

    while (stack.length > 0 && (stack.at(-1)?.level ?? 0) > level) stack.pop();
    const top = stack.at(-1);
    if (top && top.level === level && tagOf(top.list) !== listTag) stack.pop();

    const item = doc.createElement("li");
    item.append(...Array.from(p.childNodes));
    let frame = stack.at(-1);
    if (!frame || frame.level < level) {
      const list = doc.createElement(listTag);
      const number = /^\(?(\d+)[.)]$/.exec(marker)?.[1];
      // A numbered list right after another list (split by its lfo id), or one that does not start at 1.
      const split = !frame && previousIsList(p);
      if (listTag === "ol" && number !== undefined && (split || number !== "1")) {
        list.setAttribute("start", number);
      }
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

function previousIsList(node: Node): boolean {
  const prev = previousSignificant(node);
  return prev instanceof Element && LIST_CONTAINERS.has(tagOf(prev));
}

/** Google Docs: `<ul>` directly inside `<ul>` (nested level) and `<li role="checkbox" aria-checked>`. */
function normaliseListShapes(doc: Document): void {
  for (const list of Array.from(doc.body.querySelectorAll("ul > ul, ul > ol, ol > ul, ol > ol"))) {
    let prev = previousSignificant(list);
    if (!(prev instanceof Element) || tagOf(prev) !== "li") {
      const li = doc.createElement("li");
      list.before(li);
      prev = li;
    }
    (prev as Element).append(list);
  }
  for (const li of Array.from(doc.body.querySelectorAll("li[aria-checked]"))) {
    // The checkbox is drawn with an image whose alt text ("coché") must not become the item's text, and the text sits
    // in an inline-block <p> that would otherwise become a child block. The image is chrome: not counted as media.
    for (const img of Array.from(li.querySelectorAll(":scope > img"))) img.remove();
    for (const p of Array.from(li.querySelectorAll(":scope > p"))) unwrap(p);
    if (li.querySelector("input[type=checkbox]")) continue;
    const box = doc.createElement("input");
    box.setAttribute("type", "checkbox");
    if (li.getAttribute("aria-checked") === "true") box.setAttribute("checked", "");
    li.prepend(box);
  }
}

// --- Headings, media, cells -------------------------------------------------------------------------------------

function rename(el: Element, tag: string): void {
  const next = el.ownerDocument.createElement(tag);
  next.append(...Array.from(el.childNodes));
  el.replaceWith(next);
}

type Counts = SanitiseResult["removed"];

function normaliseHeadingsAndMedia(doc: Document, counts: Counts): void {
  for (const h of Array.from(doc.body.querySelectorAll("h4, h5, h6"))) rename(h, "h3");
  for (const caption of Array.from(doc.body.querySelectorAll("figcaption"))) rename(caption, "p");
  for (const img of Array.from(doc.body.querySelectorAll("img"))) {
    counts.media++;
    const alt = img.getAttribute("alt")?.trim();
    if (alt) img.replaceWith(doc.createTextNode(alt));
    else img.remove();
  }
}

/** Block wrappers a table cell may hold (Word, Google Docs, Pages put one paragraph per line in a cell). */
const CELL_BLOCKS = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6"]);

function hasBlockChild(el: Element): boolean {
  return Array.from(el.children).some((child) => CELL_BLOCKS.has(tagOf(child)));
}

/**
 * Brings every paragraph of a cell up to a direct child of it, so `normaliseCellParagraphs` sees them all:
 * `<strong><p>a</p><p>b</p></strong>` becomes `<p><strong>a</strong></p><p><strong>b</strong></p>`, and a `<div>` that
 * wraps paragraphs is unwrapped (`<td><div><p>a</p><p>b</p></div></td>`). Innermost first.
 */
function liftCellBlocks(cell: Element): void {
  const wrappers = Array.from(cell.querySelectorAll("strong, em, u, s, div")).reverse();
  for (const el of wrappers) {
    if (el.closest("td, th") !== cell || el.parentElement === null || !hasBlockChild(el)) continue;
    const tag = tagOf(el);
    if (tag === "div") {
      unwrap(el);
      continue;
    }
    // An inline mark around the cell's content, blocks included (from a pasted `<strong><p>…</p></strong>`).
    for (const child of Array.from(el.childNodes)) {
      if (child instanceof Element && CELL_BLOCKS.has(tagOf(child))) {
        const mark = el.ownerDocument.createElement(tag);
        mark.append(...Array.from(child.childNodes));
        child.append(mark);
      } else if (!isBlank(child)) {
        const mark = el.ownerDocument.createElement(tag);
        child.replaceWith(mark);
        mark.append(child);
      }
    }
    unwrap(el);
  }
}

function isSignificant(node: Node | null): boolean {
  return node !== null && !isBlank(node);
}

/**
 * A table cell holds inline content only: paragraphs inside it would be merged by the editor ("c1" + "c2" → "c1c2").
 * Unwrap them and put a `<br>` between consecutive lines, so each paragraph stays on its own line in the cell.
 */
function normaliseCellParagraphs(doc: Document): void {
  for (const cell of Array.from(doc.body.querySelectorAll("td, th"))) {
    liftCellBlocks(cell);
    for (const block of Array.from(cell.children)) {
      if (!CELL_BLOCKS.has(tagOf(block))) continue;
      if (previousSignificant(block)) block.before(doc.createElement("br"));
      const next = block.nextSibling;
      const nextIsBlock = next instanceof Element && CELL_BLOCKS.has(tagOf(next));
      if (!nextIsBlock && isSignificant(next)) block.after(doc.createElement("br"));
      unwrap(block);
    }
  }
}

// --- Empty paragraphs -------------------------------------------------------------------------------------------

/** A paragraph that shows nothing: only spaces, `&nbsp;`, `<br>` and empty inline wrappers (Word's `_Hlk` anchors). */
function isEmptyParagraph(node: Node | null): boolean {
  if (!(node instanceof Element) || tagOf(node) !== "p") return false;
  if (node.querySelector("input[type=checkbox], hr, table, ul, ol, pre")) return false;
  // `\s` covers `&nbsp;`.
  return !/\S/.test(node.textContent ?? "");
}

/**
 * Word for Mac (through WebKit) separates sections with empty `<p> </p>` spacers, and its leading image becomes an
 * empty paragraph once dropped: each would be an empty block. A run of empty paragraphs keeps one (a blank line the
 * author meant); empty paragraphs at the start or end of their container are dropped. Runs last, on the sanitised tree.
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

// --- Allowlist walk ---------------------------------------------------------------------------------------------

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

type WalkContext = { internal: boolean; counts: Counts };

function keepsAttribute(name: string, allowed: readonly string[], ctx: WalkContext): boolean {
  return allowed.includes(name) || (ctx.internal && internalAttributes.has(name));
}

/**
 * BlockNote's own class names (`bn-inline-content` tells its parser where a block's content is) and Harvey's
 * (`harvey-callout`): the only classes the internal variant keeps. A class cannot run code; this only keeps the paste
 * from borrowing the app's other styles.
 */
const EDITOR_CLASS = /^(bn|harvey)-[a-z0-9-]+$/;

function keepEditorClasses(el: Element): void {
  const kept = Array.from(el.classList).filter((name) => EDITOR_CLASS.test(name));
  if (kept.length > 0) el.setAttribute("class", kept.join(" "));
  else el.removeAttribute("class");
}

function sanitiseNode(node: Node, ctx: WalkContext): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) continue;
    if (child.nodeType !== 1) {
      child.remove(); // comments (incl. Word conditional comments), processing instructions
      continue;
    }
    const el = child as Element;
    const tag = tagOf(el);
    if (DROP_WITH_CONTENT.has(tag)) {
      if (MEDIA.has(tag)) ctx.counts.media++;
      el.remove();
      continue;
    }
    if (tag === "input" && el.getAttribute("type")?.toLowerCase() !== "checkbox") {
      el.remove();
      continue;
    }
    sanitiseNode(el, ctx);
    const allowed = allowedAttributes(tag, ctx.internal);
    if (tag === "a" && !isAllowedHref(el.getAttribute("href"))) {
      // A bookmark anchor (`<a id="_Hlk…">`, `<a name>`) is not a link the user would miss: not counted.
      if (el.getAttribute("href")?.trim()) ctx.counts.links++;
      unwrap(el);
      continue;
    }
    if (!allowed) {
      unwrap(el);
      continue;
    }
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (ctx.internal && name === "class") keepEditorClasses(el);
      else if (!keepsAttribute(name, allowed, ctx)) el.removeAttribute(attr.name);
    }
    if (tag === "td" || tag === "th") {
      for (const name of ["colspan", "rowspan"]) clampSpan(el, name);
      // BlockNote reads `colwidth` with parseInt: a forged value must not become NaN or a huge width.
      if (el.hasAttribute("colwidth") && !COLWIDTH.test(el.getAttribute("colwidth") ?? ""))
        el.removeAttribute("colwidth");
    }
    // BlockNote reads `start` with parseInt: a non-numeric value would become a NaN start number.
    if (tag === "ol" && !/^\s*-?\d{1,9}\s*$/.test(el.getAttribute("start") ?? "0")) el.removeAttribute("start");
    if (tag === "a") el.setAttribute("href", el.getAttribute("href")?.trim() ?? "");
  }
}

/** Sanitises clipboard HTML for the editor. See the module comment for what is kept. */
export function sanitisePastedHtml(html: string, opts: SanitiseOptions = {}): SanitiseResult {
  const internal = opts.internal === true;
  const counts: Counts = { media: 0, links: 0 };
  const doc = new DOMParser().parseFromString(html, "text/html");
  dropHidden(doc);
  if (!internal) {
    const rules = classRules(doc);
    resolveNotBoldInsideBold(doc, rules);
    normaliseStyles(doc, rules);
    normaliseWordLists(doc);
    normaliseListShapes(doc);
  }
  normaliseHeadingsAndMedia(doc, counts);
  if (!internal) normaliseCellParagraphs(doc);
  sanitiseNode(doc.body, { internal, counts });
  // After the allowlist walk: a paragraph whose only text sat in a dropped element (an svg <title>, a button, a text
  // input) is empty only once it is gone. The internal variant keeps the editor's own (possibly empty) blocks.
  if (!internal) collapseEmptyParagraphs(doc);
  return { html: doc.body.innerHTML.trim(), removed: counts };
}
