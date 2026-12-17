/**
 * Link policy of the editor (spec §3.9, ADR-006): a document may only hold links whose scheme is in
 * `ALLOWED_LINK_SCHEMES`. Anything else becomes plain text, wherever it comes from:
 *
 * - paste and HTML drops: the paste sanitiser (`paste/sanitise.ts`) unwraps refused `<a>`;
 * - `⌘K`, the toolbar, autolink and parse rules: BlockNote's `links.isValidLink` option, set to `isAllowedHref`;
 * - the API (`editor.insertInlineContent`, `updateBlock`…): `createLinkGuard`, an `appendTransaction` plugin;
 * - stored content (`value`): `sanitizeDocumentLinks`, applied before the JSON becomes the editor content, because the
 *   transaction guard does not see `initialContent` (ADR-006 review finding).
 *
 * Nothing here logs: hrefs are document content (spec §3.20).
 */
import { createExtension } from "@blocknote/core";
import type { Mark, Node as PmNode } from "prosemirror-model";
import { Plugin, PluginKey, type Transaction } from "prosemirror-state";
import { AddMarkStep } from "prosemirror-transform";

/**
 * Link schemes a document may hold, compared case-insensitively and without the `:`.
 *
 * Mirror of the `ALLOWED_LINK_SCHEMES` constant of `harvey-core` (rich-text model #49, used by the link opener #48).
 * Keep both lists equal; when #49 exports its TS types, import the constant from there instead.
 */
export const ALLOWED_LINK_SCHEMES = ["https", "mailto", "tel", "harvey"] as const;

export type AllowedLinkScheme = (typeof ALLOWED_LINK_SCHEMES)[number];

/** True when `href` is an absolute URL whose scheme is allowed. Relative, empty or unparsable URLs are refused. */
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

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * BlockNote's `links.isValidLink`. Its autolink, Markdown-like paste rule and link-on-paste call it with the text they
 * matched (`www.exemple.fr`, `nom@exemple.fr`), not with the href they then store (linkify adds `https:` or
 * `mailto:`), so a value without a scheme is judged as the `https:` URL it becomes. A value with a scheme, or a path,
 * goes through `isAllowedHref` alone. Whatever this accepts, the link guard still removes a stored href that
 * `isAllowedHref` refuses.
 */
export function isValidLinkValue(value: string): boolean {
  if (isAllowedHref(value)) return true;
  const text = value.trim();
  if (!text || HAS_SCHEME.test(text) || text.startsWith("/")) return false;
  return isAllowedHref(`https://${text}`);
}

// --- Load time: the document JSON -------------------------------------------------------------------------------

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A link's `content` as text inline content: a string becomes one unstyled text run. */
function linkText(content: unknown): unknown[] {
  if (typeof content === "string") return content ? [{ type: "text", text: content, styles: {} }] : [];
  return Array.isArray(content) ? content : [];
}

/** Inline content with every refused link replaced by its text; the same array when nothing changed. */
function sanitizeInline(content: readonly unknown[]): readonly unknown[] {
  let changed = false;
  const out: unknown[] = [];
  for (const item of content) {
    if (isObject(item) && item.type === "link" && !isAllowedHref(typeof item.href === "string" ? item.href : null)) {
      changed = true;
      out.push(...linkText(item.content));
    } else {
      out.push(item);
    }
  }
  return changed ? out : content;
}

/** A table cell is either inline content or `{ type: "tableCell", content, … }`. */
function sanitizeCell(cell: unknown): unknown {
  if (Array.isArray(cell)) return sanitizeInline(cell);
  if (isObject(cell) && Array.isArray(cell.content)) {
    const content = sanitizeInline(cell.content);
    return content === cell.content ? cell : { ...cell, content };
  }
  return cell;
}

function sanitizeContent(content: unknown): unknown {
  if (Array.isArray(content)) return sanitizeInline(content);
  if (isObject(content) && content.type === "tableContent" && Array.isArray(content.rows)) {
    let changed = false;
    const rows = content.rows.map((row: unknown) => {
      if (!isObject(row) || !Array.isArray(row.cells)) return row;
      const cells = row.cells.map(sanitizeCell);
      if (cells.every((cell, i) => cell === (row.cells as unknown[])[i])) return row;
      changed = true;
      return { ...row, cells };
    });
    return changed ? { ...content, rows } : content;
  }
  return content;
}

function sanitizeBlock<T>(block: T): T {
  if (!isObject(block)) return block;
  const content = "content" in block ? sanitizeContent(block.content) : block.content;
  const children = Array.isArray(block.children) ? sanitizeDocumentLinks(block.children) : block.children;
  if (content === block.content && children === block.children) return block;
  return { ...block, content, children } as T;
}

/**
 * Returns `doc` with every link whose href fails `isAllowedHref` turned into its text, in block content, table cells
 * and children. Pure; returns the same array when nothing had to change, so callers can tell a no-op cheaply.
 */
export function sanitizeDocumentLinks<T>(doc: readonly T[]): T[] {
  const out = doc.map(sanitizeBlock);
  return out.every((block, i) => block === doc[i]) ? (doc as T[]) : out;
}

// --- Transactions: the API guard --------------------------------------------------------------------------------

function badLink(mark: Mark): boolean {
  return mark.type.name === "link" && !isAllowedHref(mark.attrs.href as string | null);
}

/** Sorted union of overlapping or touching ranges, so each text node is scanned once. */
function mergeRanges(ranges: [number, number][]): [number, number][] {
  const merged: [number, number][] = [];
  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

/** Removes refused link marks from the ranges the transactions touched; returns the number of distinct hrefs. */
function stripBadLinks(transactions: readonly Transaction[], tr: Transaction): number {
  // Ranges touched so far, carried through each later step's map, so they end up in final positions.
  let ranges: [number, number][] = [];
  for (const step of transactions.flatMap((t) => t.steps)) {
    const map = step.getMap();
    ranges = ranges.map(([from, to]) => [map.map(from, -1), map.map(to, 1)]);
    if (step instanceof AddMarkStep && badLink(step.mark)) ranges.push([step.from, step.to]);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      ranges.push([newStart, newEnd]);
    });
  }
  // One count per refused href, however many text nodes (styled runs) the link spans.
  const rejected = new Set<string>();
  for (const [from, to] of mergeRanges(ranges)) {
    const end = Math.min(to, tr.doc.content.size);
    if (from >= end) continue;
    tr.doc.nodesBetween(from, end, (node: PmNode, pos: number) => {
      if (!node.isText) return;
      for (const mark of node.marks) {
        if (!badLink(mark)) continue;
        rejected.add(String(mark.attrs.href ?? ""));
        tr.removeMark(pos, pos + node.nodeSize, mark);
      }
    });
  }
  return rejected.size;
}

/**
 * Editor extension that removes any link mark with a refused href from what a transaction changed (API calls,
 * collaborative or programmatic edits). `onRejected` gets the number of distinct hrefs removed, never the hrefs.
 */
export function createLinkGuard(onRejected: (count: number) => void = () => {}) {
  return createExtension({
    key: "harveyLinkGuard",
    prosemirrorPlugins: [
      new Plugin({
        key: new PluginKey("harveyLinkGuard"),
        appendTransaction: (transactions, _old, state) => {
          if (!transactions.some((t) => t.docChanged)) return null;
          const tr = state.tr;
          const count = stripBadLinks(transactions, tr);
          if (count === 0) return null;
          onRejected(count);
          return tr;
        },
      }),
    ],
  });
}
