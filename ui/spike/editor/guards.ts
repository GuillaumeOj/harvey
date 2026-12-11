/**
 * Where the paste filter and the link-scheme check hook into BlockNote / ProseMirror (spec §2.4).
 *
 * - Clipboard paste: `harveyPasteHandler` (BlockNote `pasteHandler` option) filters `text/html` and pastes it; plain
 *   text is pasted as text (no Markdown interpretation); BlockNote's own `blocknote/html` (copy inside the editor) is
 *   pasted as is, see `createPasteHandler`.
 * - Drops of HTML from another app: `pasteGuard`'s `transformPastedHTML`. Skipped while our own paste handler pastes
 *   the already filtered HTML (BlockNote re-serialises it to its internal HTML first) and for drags inside the editor.
 * - Finder file drops (only reach the page when Tauri's `dragDropEnabled` is off): `pasteGuard` cancels, in the capture
 *   phase, any drop carrying `Files` or a `file:` URI, so no link, path or file block is inserted (#79/#80 own drops).
 * - Links from the toolbar, ⌘K or the API: `linkGuard` removes any link mark whose href fails `isAllowedHref`.
 *   Parsing, autolink and paste rules use the same check through BlockNote's `links.isValidLink`.
 */
import { createExtension } from "@blocknote/core";
import type { Mark, Node as PmNode } from "prosemirror-model";
import { Plugin, PluginKey, type Transaction } from "prosemirror-state";
import { AddMarkStep } from "prosemirror-transform";
import { utf8Length } from "./clipboard";
import { filterPastedHtml, isAllowedHref } from "./paste-filter";

/** One clipboard type and the size of its payload (the files' total size for `Files`). */
export type ClipboardType = { type: string; bytes: number };

/** What a paste brought and what the handler did with it, for the « Presse-papiers » panel. */
export type ClipboardCapture = {
  types: ClipboardType[];
  html: string;
  text: string;
  /**
   * `performance.now()` when the handler started its paste work: the panel times the paste from here to the next
   * paint. Moved forward by the time spent on the panel's own sizes and block counts, so they are not counted.
   */
  startedAt: number;
  /** Time spent in `filterPastedHtml`, 0 when the HTML was not filtered (plain text, internal copy, code block). */
  filterMs: number;
  /** UTF-8 sizes of the raw and filtered `text/html` (0 when not filtered). */
  rawHtmlBytes: number;
  filteredHtmlBytes: number;
  /** Top-level and nested blocks added by the paste (net: a paste over a selection replaces blocks). */
  blocksAdded: number;
};

/** Number of blocks (BlockNote's `blockContainer` nodes, nested ones included) in a ProseMirror document. */
export function countBlockNodes(doc: PmNode): number {
  let count = 0;
  doc.descendants((node) => {
    if (node.type.name === "blockContainer") count++;
    // Inline content holds no block: skip it, the 50-page document has thousands of text nodes.
    return !node.isTextblock;
  });
  return count;
}

function clipboardTypes(data: DataTransfer): ClipboardType[] {
  return Array.from(data.types, (type) => ({
    type,
    bytes:
      type === "Files"
        ? Array.from(data.files ?? []).reduce((sum, file) => sum + file.size, 0)
        : utf8Length(data.getData(type)),
  }));
}

let pastingFiltered = false;

type PasteContext = {
  event: ClipboardEvent;
  editor: {
    pasteHTML(html: string): void;
    pasteText(text: string): void;
    transact<T>(callback: (tr: Transaction) => T): T;
  };
  defaultPasteHandler: (context?: {
    prioritizeMarkdownOverHTML?: boolean;
    plainTextAsMarkdown?: boolean;
  }) => boolean | undefined;
};

export function createPasteHandler(onCapture: (capture: ClipboardCapture) => void) {
  return (context: PasteContext): boolean | undefined => {
    const { event, editor } = context;
    const data = event.clipboardData;
    if (!data) return false;
    // The panel's own bookkeeping (sizes of every type, block counts over the whole document) is left out of the
    // paste time: the counts and sizes before `startedAt`, the count after by moving `startedAt` forward.
    const blocks = () => editor.transact((tr) => countBlockNodes(tr.doc));
    const blocksBefore = blocks();
    const types = clipboardTypes(data);
    const startedAt = performance.now();
    // `text/html` is always filtered and pasted, whatever "Files" says: spreadsheets (Excel, Numbers) and sometimes
    // Word or Pages put an image next to it.
    const html = data.getData("text/html");
    const text = data.getData("text/plain");
    const capture: ClipboardCapture = {
      types,
      html,
      text,
      startedAt,
      filterMs: 0,
      rawHtmlBytes: 0,
      filteredHtmlBytes: 0,
      blocksAdded: 0,
    };
    try {
      return paste(context, data, html, text, capture);
    } finally {
      const countStart = performance.now();
      capture.blocksAdded = blocks() - blocksBefore;
      capture.startedAt += performance.now() - countStart;
      onCapture(capture);
    }
  };
}

function paste(
  { editor, defaultPasteHandler }: PasteContext,
  data: DataTransfer,
  html: string,
  text: string,
  capture: ClipboardCapture,
): boolean | undefined {
  const hasFiles = data.types.includes("Files");
  const internal = data.types.includes("blocknote/html");
  // Inside a code block BlockNote's default handler pastes the plain text verbatim, even when HTML is on the
  // clipboard.
  const inCodeBlock = editor.transact((tr) =>
    Boolean(tr.selection.$from.parent.type.spec.code && tr.selection.$to.parent.type.spec.code),
  );
  if (inCodeBlock || (!html && !internal)) {
    if (!hasFiles) return defaultPasteHandler({ prioritizeMarkdownOverHTML: false, plainTextAsMarkdown: false });
    // "Files" without HTML: the default handler would send it to BlockNote's file handler (disabled) and insert
    // nothing. Files never become blocks: keep the text if there is some (none for an image-only copy).
    if (text) editor.pasteText(text);
    return true;
  }
  pastingFiltered = true;
  try {
    // Copy/paste inside BlockNote: its own `blocknote/html` carries the class/data-* attributes that mentions,
    // dates, callouts and colours need, which the filter would strip. It is not filtered: the schema has no media
    // node, links still go through `isValidLink` and the link guard, and ProseMirror parses it in a detached
    // document. Another app could forge this type, so #50 decides whether to keep this trust (ADR-006).
    if (internal) return defaultPasteHandler();
    const filterStart = performance.now();
    const filtered = filterPastedHtml(html);
    const filterEnd = performance.now();
    capture.filterMs = filterEnd - filterStart;
    capture.rawHtmlBytes = utf8Length(html);
    capture.filteredHtmlBytes = utf8Length(filtered);
    capture.startedAt += performance.now() - filterEnd;
    // HTML that filters to nothing (only svg, canvas, meta, an image…) would paste nothing: keep the plain text. The
    // default handler is not used here: it prefers `text/html` over `text/plain`, so it would paste the raw HTML,
    // unfiltered (`pastingFiltered` switches the drop guard off), instead of the plain text.
    if (!filtered.trim()) {
      if (text) editor.pasteText(text);
      return true;
    }
    editor.pasteHTML(filtered);
  } finally {
    pastingFiltered = false;
  }
  return true;
}

type DropData = Pick<DataTransfer, "types" | "getData">;

/** Dispatched on the editor DOM when a file drop is cancelled (shown in the spike's diagnostic panel). */
export const FILE_DROP_BLOCKED_EVENT = "harvey:file-drop-blocked";

/** True for a drop of files or `file:` URIs (Finder), which must insert nothing. */
export function isFileDrop(data: DropData | null | undefined): boolean {
  if (!data) return false;
  const types = Array.from(data.types);
  if (types.includes("Files")) return true;
  const uris = types.includes("text/uri-list") ? data.getData("text/uri-list") : "";
  const text = types.includes("text/plain") ? data.getData("text/plain") : "";
  // text/plain only counts as a file drop when it is a `file://` URI, not any text starting with "file:".
  return /^\s*file:/im.test(uris) || /^\s*file:\/\//i.test(text);
}

export const pasteGuard = createExtension({
  key: "harveyPasteGuard",
  mount: ({ dom, signal }) => {
    // Capture phase: runs before ProseMirror's and BlockNote's drop handlers (BlockNote's returns early on "Files"
    // without cancelling the browser's default action).
    dom.addEventListener(
      "drop",
      (event) => {
        if (!isFileDrop(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        dom.dispatchEvent(new CustomEvent(FILE_DROP_BLOCKED_EVENT));
      },
      { capture: true, signal },
    );
  },
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey("harveyPasteGuard"),
      props: {
        transformPastedHTML: (html, view) => (pastingFiltered || view.dragging ? html : filterPastedHtml(html)),
      },
    }),
  ],
});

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

/** Removes link marks with a refused scheme from the ranges a transaction touched. */
function stripBadLinks(transactions: readonly Transaction[], tr: Transaction, onRejected: (href: string) => void) {
  // Ranges touched so far, carried forward through each later step's map, so they end up in final positions.
  let ranges: [number, number][] = [];
  for (const step of transactions.flatMap((t) => t.steps)) {
    const map = step.getMap();
    ranges = ranges.map(([from, to]) => [map.map(from, -1), map.map(to, 1)]);
    if (step instanceof AddMarkStep && badLink(step.mark)) ranges.push([step.from, step.to]);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      ranges.push([newStart, newEnd]);
    });
  }
  // One report per refused href, however many text nodes (styled runs) the link spans.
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
  for (const href of rejected) onRejected(href);
  return rejected.size > 0 ? tr : null;
}

export function createLinkGuard(onRejected: (href: string) => void) {
  return createExtension({
    key: "harveyLinkGuard",
    prosemirrorPlugins: [
      new Plugin({
        key: new PluginKey("harveyLinkGuard"),
        appendTransaction: (transactions, _old, state) => {
          if (!transactions.some((t) => t.docChanged)) return null;
          return stripBadLinks(transactions, state.tr, onRejected);
        },
      }),
    ],
  });
}
