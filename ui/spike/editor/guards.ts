/**
 * Where the paste filter and the link-scheme check hook into BlockNote / ProseMirror (spec §2.4).
 *
 * - Clipboard paste: `harveyPasteHandler` (BlockNote `pasteHandler` option) filters `text/html` and pastes it; plain
 *   text is pasted as text (no Markdown interpretation); BlockNote's own `blocknote/html` (copy inside the editor) is
 *   pasted as is, see `createPasteHandler`.
 * - Drops of HTML from another app: `pasteGuard`'s `transformPastedHTML`. Skipped while our own paste handler pastes
 *   the already filtered HTML (BlockNote re-serialises it to its internal HTML first) and for drags inside the editor.
 * - Finder file drops (they reach the page because the spike window sets `dragDropEnabled: false`): `pasteGuard`
 *   cancels, in the capture phase, any drop carrying `Files` or a `file:` URI, so no link, path or file block is
 *   inserted (#79/#80 own drops). Outside the editor (header, panel) a window-level guard does the same, since
 *   WebKit would navigate the view to the file. A drag that started in the editor is not taken for one by its text.
 * - Links from the toolbar, ⌘K or the API: `linkGuard` removes any link mark whose href fails `isAllowedHref`.
 *   Parsing, autolink and paste rules use the same check through BlockNote's `links.isValidLink`.
 */
import { createExtension } from "@blocknote/core";
import type { Mark, Node as PmNode } from "prosemirror-model";
import { Plugin, PluginKey, type Transaction } from "prosemirror-state";
import { AddMarkStep } from "prosemirror-transform";
import type { EditorView } from "prosemirror-view";
import { filterPastedHtml, isAllowedHref } from "./paste-filter";

/**
 * What a paste brought and what the handler did with it, for the « Presse-papiers » panel. Raw facts only: the panel
 * measures sizes and counts blocks after the paint, so none of that is in the paste time. ProseMirror documents are
 * immutable, so keeping the two documents costs nothing here (the panel must not keep them).
 */
export type ClipboardCapture = {
  types: string[];
  /** Each string type's payload, read once (`Files` has none). */
  payloads: Record<string, string>;
  /** Total size of the files listed as `Files`. */
  fileBytes: number;
  /** `performance.now()` when the handler started: the panel times the paste from here to the next paint. */
  startedAt: number;
  /** Time spent in `filterPastedHtml`, 0 when the HTML was not filtered (plain text, internal copy, code block). */
  filterMs: number;
  /** The filtered `text/html`, undefined when the HTML was not filtered. */
  filtered: string | undefined;
  docBefore: PmNode;
  docAfter: PmNode;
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
    const startedAt = performance.now();
    const doc = () => editor.transact((tr) => tr.doc);
    const docBefore = doc();
    const types = Array.from(data.types);
    const payloads = Object.fromEntries(types.filter((t) => t !== "Files").map((t) => [t, data.getData(t)]));
    let result: PasteResult = { handled: false, filterMs: 0, filtered: undefined };
    try {
      result = paste(context, types, payloads);
      return result.handled;
    } finally {
      onCapture({
        types,
        payloads,
        fileBytes: Array.from(data.files ?? []).reduce((sum, file) => sum + file.size, 0),
        startedAt,
        filterMs: result.filterMs,
        filtered: result.filtered,
        docBefore,
        docAfter: doc(),
      });
    }
  };
}

type PasteResult = { handled: boolean | undefined; filterMs: number; filtered: string | undefined };

function paste(
  { editor, defaultPasteHandler }: PasteContext,
  types: string[],
  payloads: Record<string, string>,
): PasteResult {
  const unfiltered = (handled: boolean | undefined): PasteResult => ({ handled, filterMs: 0, filtered: undefined });
  // `text/html` is always filtered and pasted, whatever "Files" says: spreadsheets (Excel, Numbers) and sometimes
  // Word or Pages put an image next to it.
  const html = payloads["text/html"] ?? "";
  const text = payloads["text/plain"] ?? "";
  const hasFiles = types.includes("Files");
  const internal = types.includes("blocknote/html");
  // Inside a code block BlockNote's default handler pastes the plain text verbatim, even when HTML is on the
  // clipboard.
  const inCodeBlock = editor.transact((tr) =>
    Boolean(tr.selection.$from.parent.type.spec.code && tr.selection.$to.parent.type.spec.code),
  );
  if (inCodeBlock || (!html && !internal)) {
    if (!hasFiles) {
      return unfiltered(defaultPasteHandler({ prioritizeMarkdownOverHTML: false, plainTextAsMarkdown: false }));
    }
    // "Files" without HTML: the default handler would send it to BlockNote's file handler (disabled) and insert
    // nothing. Files never become blocks: keep the text if there is some (none for an image-only copy).
    if (text) editor.pasteText(text);
    return unfiltered(true);
  }
  pastingFiltered = true;
  try {
    // Copy/paste inside BlockNote: its own `blocknote/html` carries the class/data-* attributes that mentions,
    // dates, callouts and colours need, which the filter would strip. It is not filtered: the schema has no media
    // node, links still go through `isValidLink` and the link guard, and ProseMirror parses it in a detached
    // document. Another app could forge this type, so #50 decides whether to keep this trust (ADR-006).
    if (internal) return unfiltered(defaultPasteHandler());
    const filterStart = performance.now();
    const filtered = filterPastedHtml(html);
    const result: PasteResult = { handled: true, filterMs: performance.now() - filterStart, filtered };
    // HTML that filters to nothing (only svg, canvas, meta, an image…) would paste nothing: keep the plain text. The
    // default handler is not used here: it prefers `text/html` over `text/plain`, so it would paste the raw HTML,
    // unfiltered (`pastingFiltered` switches the drop guard off), instead of the plain text.
    if (!filtered.trim()) {
      if (text) editor.pasteText(text);
    } else {
      editor.pasteHTML(filtered);
    }
    return result;
  } finally {
    pastingFiltered = false;
  }
}

type DropData = Pick<DataTransfer, "types" | "getData"> & Partial<Pick<DataTransfer, "files">>;

/**
 * Dispatched (bubbling) on the editor DOM when a file drop is cancelled, with a {@link FileDropBlocked} detail: the
 * spike's diagnostic panel counts it and shows the types.
 */
export const FILE_DROP_BLOCKED_EVENT = "harvey:file-drop-blocked";

/** What the panel may show of a cancelled file drop: the `DataTransfer` types and the file count, never a name. */
export type FileDropBlocked = { types: string[]; files: number };

/**
 * True for a drop of files or `file:` URIs (Finder), which must insert nothing. `internalDrag` is true while a drag
 * that started in the editor is dropped (`view.dragging`): its `text/plain` is the dragged text, which may start with
 * `file://` without being a Finder drop.
 */
export function isFileDrop(data: DropData | null | undefined, internalDrag = false): boolean {
  if (!data) return false;
  const types = Array.from(data.types);
  if (types.includes("Files")) return true;
  const uris = types.includes("text/uri-list") ? data.getData("text/uri-list") : "";
  const text = !internalDrag && types.includes("text/plain") ? data.getData("text/plain") : "";
  // text/plain only counts as a file drop when it is a `file://` URI, not any text starting with "file:".
  return /^\s*file:/im.test(uris) || /^\s*file:\/\//i.test(text);
}

/** Live editor views, to reach `view.dragging` from the DOM listeners of `pasteGuard` (an extension has no view). */
const liveViews = new Set<EditorView>();

function isInternalDrag(dom: HTMLElement): boolean {
  for (const view of liveViews) if (dom.contains(view.dom) && view.dragging) return true;
  return false;
}

/**
 * Cancels a file drop: no default (WebKit would navigate the view to the file), no other handler, and tells the panel.
 * The event goes up from `dom` so a listener on the editor container or the document sees it.
 */
/** Types and file count of a drag, never names or paths. */
export function describeTransfer(transfer: DataTransfer | null | undefined): FileDropBlocked {
  return { types: Array.from(transfer?.types ?? []), files: transfer?.files?.length ?? 0 };
}

function blockFileDrop(event: DragEvent, dom: HTMLElement): void {
  event.preventDefault();
  event.stopPropagation();
  dom.dispatchEvent(
    new CustomEvent(FILE_DROP_BLOCKED_EVENT, { detail: describeTransfer(event.dataTransfer), bubbles: true }),
  );
}

export const pasteGuard = createExtension({
  key: "harveyPasteGuard",
  mount: ({ dom, signal }) => {
    // Capture phase: runs before ProseMirror's and BlockNote's drop handlers (BlockNote's returns early on "Files"
    // without cancelling the browser's default action).
    dom.addEventListener(
      "drop",
      (event) => {
        if (!isFileDrop(event.dataTransfer, isInternalDrag(dom))) return;
        blockFileDrop(event, dom);
      },
      { capture: true, signal },
    );
    // With Tauri's native drop handler off (`dragDropEnabled: false`), a Finder file dropped on the header, the status
    // line or the panel reaches WebKit, whose default navigates the view to the file. Same guard for the whole window.
    const win = dom.ownerDocument.defaultView;
    // `drop` only fires on a target whose `dragover` was cancelled.
    win?.addEventListener(
      "dragover",
      (event) => {
        if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
      },
      { capture: true, signal },
    );
    win?.addEventListener(
      "drop",
      (event) => {
        // In the editor, the listener above knows whether it is an internal drag; an earlier guard may have it already.
        if (!dom.isConnected || event.defaultPrevented) return;
        if (event.target instanceof Node && dom.contains(event.target)) return;
        if (isFileDrop(event.dataTransfer)) blockFileDrop(event, dom);
      },
      { capture: true, signal },
    );
  },
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey("harveyPasteGuard"),
      view: (view) => {
        liveViews.add(view);
        return { destroy: () => liveViews.delete(view) };
      },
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
