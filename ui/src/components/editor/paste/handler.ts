/**
 * Where the paste sanitiser hooks into BlockNote / ProseMirror (spec §3.7–§3.8, §3.13; ADR-006 Paste filter):
 *
 * - Clipboard paste: `createPasteHandler` (BlockNote's `pasteHandler` option).
 *   - in a code block: the plain text, verbatim;
 *   - VS Code (`vscode-editor-data`): a code block in the copied language (ADR-006 review finding: the spike's filter
 *     took every clipboard with HTML, so VS Code pastes lost their code block);
 *   - `blocknote/html` (copy inside an editor, or forged by another app): the internal variant of the sanitiser;
 *   - `text/html`: the sanitiser, whatever `Files` says (spreadsheets put an image of the cells next to it);
 *   - otherwise the plain text as text (no Markdown interpretation); `Files` alone pastes the text, if any, or nothing.
 * - Drops of HTML from another app: `createPasteGuard`'s `transformPastedHTML`. Skipped while the paste handler pastes
 *   already sanitised HTML (BlockNote re-serialises it first) and for drags inside an editor.
 * - Finder file drops (they reach the page because editor windows set `dragDropEnabled: false`): cancelled in the
 *   capture phase on the editor and on the window, so no link, path or block is created and WebKit never navigates the
 *   view to the file. A drag that started in an editor is not taken for one by its text.
 * - A `blocknote/html` drop that no editor of this window started (another app forging the type) is cancelled too:
 *   BlockNote would parse that payload straight into the document, past `transformPastedHTML`.
 *
 * Nothing here logs: clipboard content and hrefs are document content (spec §3.20).
 */
import { createExtension } from "@blocknote/core";
import { Plugin, PluginKey, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { CODE_LANGUAGES } from "../schema";
import { type SanitiseResult, sanitisePastedHtml } from "./sanitise";

export type PasteRemoved = SanitiseResult["removed"];

/** Called after every sanitised paste or drop with what was removed (zeros included), never with content. */
export type OnSanitised = (removed: PasteRemoved) => void;

/** True while the paste handler pastes HTML it has already sanitised: `transformPastedHTML` must not run again. */
let pastingSanitised = false;

type PasteContext = {
  event: ClipboardEvent;
  editor: {
    pasteHTML(html: string, raw?: boolean): void;
    pasteText(text: string): void;
    transact<T>(callback: (tr: Transaction) => T): T;
  };
  defaultPasteHandler: (context?: {
    prioritizeMarkdownOverHTML?: boolean;
    plainTextAsMarkdown?: boolean;
  }) => boolean | undefined;
};

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The schema language for a VS Code `mode` (`typescriptreact` → `tsx`, `rust` → `rust`), `text` when unknown. */
export function codeLanguageFor(mode: unknown): string {
  if (typeof mode !== "string") return "text";
  const wanted = mode.trim().toLowerCase();
  for (const [key, language] of Object.entries(CODE_LANGUAGES)) {
    if (key === wanted || language.aliases.includes(wanted)) return key;
  }
  return "text";
}

/** VS Code puts `{ "mode": "<language id>", … }` in `vscode-editor-data`; anything unreadable is plain text. */
function vscodeMode(data: string): unknown {
  try {
    const parsed: unknown = JSON.parse(data);
    return typeof parsed === "object" && parsed !== null ? (parsed as { mode?: unknown }).mode : undefined;
  } catch {
    return undefined;
  }
}

function pasteSanitised(editor: PasteContext["editor"], html: string, internal: boolean): void {
  pastingSanitised = true;
  try {
    editor.pasteHTML(html, internal);
  } finally {
    pastingSanitised = false;
  }
}

/**
 * Sanitises and pastes `html`. HTML that sanitises to nothing (only svg, canvas, an image…) pastes the plain text
 * instead (not the default handler: it would paste the raw `text/html`).
 */
function pasteHtml(
  editor: PasteContext["editor"],
  html: string,
  internal: boolean,
  onSanitised: OnSanitised,
  text: string,
): void {
  const result = sanitisePastedHtml(html, { internal });
  if (result.html.trim()) pasteSanitised(editor, result.html, internal);
  else if (text) editor.pasteText(text);
  onSanitised(result.removed);
}

/** BlockNote `pasteHandler`: see the module comment for each case. */
export function createPasteHandler(onSanitised: OnSanitised = () => {}) {
  return ({ event, editor, defaultPasteHandler }: PasteContext): boolean | undefined => {
    const data = event.clipboardData;
    if (!data) return false;
    const types = Array.from(data.types);
    const get = (type: string) => (types.includes(type) ? data.getData(type) : "");
    const text = get("text/plain");
    const plainText = () => defaultPasteHandler({ prioritizeMarkdownOverHTML: false, plainTextAsMarkdown: false });

    const inCodeBlock = editor.transact((tr) =>
      Boolean(tr.selection.$from.parent.type.spec.code && tr.selection.$to.parent.type.spec.code),
    );
    if (inCodeBlock) {
      if (text) editor.pasteText(text);
      return true;
    }

    if (types.includes("vscode-editor-data") && text) {
      const language = codeLanguageFor(vscodeMode(get("vscode-editor-data")));
      const html = `<pre><code class="language-${language}">${escapeHtml(text.replace(/\r\n?/g, "\n"))}</code></pre>`;
      pasteSanitised(editor, html, false);
      return true;
    }

    const internalHtml = get("blocknote/html");
    if (internalHtml) {
      try {
        pasteHtml(editor, internalHtml, true, onSanitised, text);
        return true;
      } catch {
        // A malformed (forged) editor payload that ProseMirror cannot parse: paste the other types instead.
      }
    }
    const html = get("text/html");
    if (!html) {
      if (!types.includes("Files")) return plainText();
      // "Files" without HTML: files never become blocks. Keep the text if there is some (none for an image copy).
      if (text) editor.pasteText(text);
      return true;
    }
    pasteHtml(editor, html, false, onSanitised, text);
    return true;
  };
}

// --- Drops ------------------------------------------------------------------------------------------------------

type DropData = Pick<DataTransfer, "types" | "getData"> & Partial<Pick<DataTransfer, "files">>;

/**
 * True for a drop of files or `file:` URIs (Finder), which must insert nothing. `internalDrag` is true while a drag
 * that started in an editor is dropped (`view.dragging`): its `text/plain` is the dragged text, which may start with
 * `file://` without being a Finder drop.
 */
export function isFileDrop(data: DropData | null | undefined, internalDrag = false): boolean {
  if (!data) return false;
  const types = Array.from(data.types);
  if (types.includes("Files")) return true;
  const uris = types.includes("text/uri-list") ? data.getData("text/uri-list") : "";
  const text = !internalDrag && types.includes("text/plain") ? data.getData("text/plain") : "";
  // text/plain only counts as a file drop when it is a `file://` URI, not any text starting with "file:".
  // Line by line, not `/^\s*file:/im`: `\s*` also eats newlines, which makes that regex quadratic on a forged list.
  const fileUri = uris.split(/\r?\n/).some((line) => line.trimStart().toLowerCase().startsWith("file:"));
  return fileUri || /^\s*file:\/\//i.test(text);
}

/** Live editor views, to reach `view.dragging` from DOM listeners (an extension's `mount` has no view). */
const liveViews = new Set<EditorView>();

/** True while a drag that started in one of this window's editors is in progress. */
function editorDragInProgress(): boolean {
  for (const view of liveViews) if (view.dragging) return true;
  return false;
}

function isInternalDrag(dom: HTMLElement): boolean {
  for (const view of liveViews) if (dom.contains(view.dom) && view.dragging) return true;
  return false;
}

/** True when `node` is inside one of this window's editors. */
function isInAnyEditor(node: Node): boolean {
  for (const view of liveViews) if (view.dom.contains(node)) return true;
  return false;
}

/** A `blocknote/html` drop no editor of this window started: another app put that type on the drag. */
export function isForeignEditorDrop(data: DropData | null | undefined): boolean {
  return Boolean(data && Array.from(data.types).includes("blocknote/html") && !editorDragInProgress());
}

/**
 * Dispatched (bubbling) on the editor DOM when a drop is cancelled, with a {@link DropBlocked} detail, so a screen can
 * tell the user (#79/#80) or a test can count it.
 */
export const DROP_BLOCKED_EVENT = "harvey:drop-blocked";

/** What may be known of a cancelled drop: its `DataTransfer` types and file count, never a name, path or text. */
export type DropBlocked = { types: string[]; files: number };

function describeTransfer(transfer: DataTransfer | null | undefined): DropBlocked {
  return { types: Array.from(transfer?.types ?? []), files: transfer?.files?.length ?? 0 };
}

/** Cancels a drop: no default (WebKit would navigate to a file), no other handler, and tells the page. */
function blockDrop(event: DragEvent, dom: HTMLElement): void {
  event.preventDefault();
  event.stopPropagation();
  announceBlockedDrop(event, dom);
}

function announceBlockedDrop(event: DragEvent, dom: HTMLElement): void {
  dom.dispatchEvent(
    new CustomEvent(DROP_BLOCKED_EVENT, { detail: describeTransfer(event.dataTransfer), bubbles: true }),
  );
}

/** The live editor view whose DOM contains `node`. */
function viewContaining(node: Node): EditorView | undefined {
  for (const view of liveViews) if (view.dom.contains(node)) return view;
  return undefined;
}

const windowGuards = new WeakMap<Window, { refs: number; stop: AbortController }>();

/**
 * One set of window listeners per window, shared by every mounted editor (reference counted; the last editor to go
 * removes them). With Tauri's native drop handler off, a Finder file dropped outside an editor reaches WebKit, whose
 * default navigates the view to the file; and BlockNote's side menu listens on the document, so a foreign
 * `blocknote/html` payload has to be stopped before it.
 */
function guardWindow(win: Window, editorGone: AbortSignal): void {
  let guard = windowGuards.get(win);
  if (guard) {
    guard.refs++;
  } else {
    const stop = new AbortController();
    guard = { refs: 1, stop };
    windowGuards.set(win, guard);
    const { signal } = stop;
    // `drop` only fires on a target whose `dragover` was cancelled.
    win.addEventListener(
      "dragover",
      (event) => {
        if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
      },
      { capture: true, signal },
    );
    // A foreign editor payload dropped on an editor: stopped first, announced on the editor it was dropped on. A file
    // dropped on an editor is that editor's own listener's (it knows whether the drag is internal).
    win.addEventListener(
      "drop",
      (event) => {
        if (event.defaultPrevented || !(event.target instanceof Node)) return;
        const view = viewContaining(event.target);
        if (view && isForeignEditorDrop(event.dataTransfer)) blockDrop(event, view.dom);
      },
      { capture: true, signal },
    );
    // A file dropped outside every editor: bubble phase, after the page's own drop zones (#79/#80) had their turn, and
    // only the default action is cancelled (never the other handlers). Announced on the first editor of the window.
    win.addEventListener(
      "drop",
      (event) => {
        if (event.defaultPrevented || !isFileDrop(event.dataTransfer)) return;
        if (event.target instanceof Node && isInAnyEditor(event.target)) return;
        event.preventDefault();
        const first = [...liveViews.values()].find((view) => view.dom.ownerDocument.defaultView === win);
        if (first) announceBlockedDrop(event, first.dom);
      },
      { signal },
    );
  }
  editorGone.addEventListener(
    "abort",
    () => {
      const current = windowGuards.get(win);
      if (!current || --current.refs > 0) return;
      current.stop.abort();
      windowGuards.delete(win);
    },
    { once: true },
  );
}

/**
 * Editor extension: sanitises HTML drops from other apps and cancels file drops and foreign `blocknote/html` drops.
 * `onSanitised` gets what a sanitised drop removed.
 */
export function createPasteGuard(onSanitised: OnSanitised = () => {}) {
  return createExtension({
    key: "harveyPasteGuard",
    mount: ({ dom, signal }) => {
      // Capture phase: before ProseMirror's and BlockNote's drop handlers (BlockNote's returns early on "Files"
      // without cancelling the browser's default action).
      dom.addEventListener(
        "drop",
        (event) => {
          if (isFileDrop(event.dataTransfer, isInternalDrag(dom)) || isForeignEditorDrop(event.dataTransfer)) {
            blockDrop(event, dom);
          }
        },
        { capture: true, signal },
      );
      const win = dom.ownerDocument.defaultView;
      if (win) guardWindow(win, signal);
    },
    prosemirrorPlugins: [
      new Plugin({
        key: new PluginKey("harveyPasteGuard"),
        view: (view) => {
          liveViews.add(view);
          return { destroy: () => liveViews.delete(view) };
        },
        props: {
          transformPastedHTML: (html, view) => {
            if (pastingSanitised || view.dragging) return html;
            const result = sanitisePastedHtml(html);
            onSanitised(result.removed);
            return result.html;
          },
        },
      }),
    ],
  });
}
