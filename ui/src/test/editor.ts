// Test helpers for the editor core: a headless-DOM editor with the production options, and clipboard / drop events.
import { BlockNoteEditor } from "@blocknote/core";
import { act } from "@testing-library/react";
import { Selection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { createEditorOptions, type EditorOptionsHandlers } from "@/components/editor/editor-options";
import type { HarveyEditor, HarveyPartialBlock } from "@/components/editor/schema";

// jsdom has no ClipboardEvent; ProseMirror's pasteText / pasteHTML construct one.
if (!("ClipboardEvent" in globalThis)) {
  Object.assign(globalThis, {
    ClipboardEvent: class extends Event {
      clipboardData: DataTransfer | null = null;
    },
  });
}

const mounted: { editor: HarveyEditor; host: HTMLElement }[] = [];

/** An editor with the production options, mounted in a detached `div`. Unmount with `unmountEditors()`. */
export function makeEditor(handlers: EditorOptionsHandlers = {}, initialContent?: HarveyPartialBlock[]): HarveyEditor {
  const editor = BlockNoteEditor.create({
    ...createEditorOptions(handlers),
    ...(initialContent ? { initialContent } : {}),
  }) as unknown as HarveyEditor;
  const host = document.createElement("div");
  document.body.append(host);
  editor.mount(host);
  mounted.push({ editor, host });
  return editor;
}

/** ProseMirror's DOM observer flushes on a timer: unmount every editor before the environment goes away. */
export function unmountEditors(): void {
  for (const { editor, host } of mounted.splice(0)) {
    editor.unmount();
    host.remove();
  }
}

export type Transfer = { types: string[]; getData: (type: string) => string; files: File[] };

export function transfer(data: Record<string, string>, extraTypes: string[] = []): Transfer {
  return { types: [...extraTypes, ...Object.keys(data)], getData: (t) => data[t] ?? "", files: [] };
}

/** Fires `type` with a `DataTransfer`-like payload on `target` (an editor's DOM by default); returns the event. */
export function dispatchTransfer(
  target: HarveyEditor | Element | Window,
  type: "paste" | "drop" | "dragover",
  data: Record<string, string>,
  extraTypes: string[] = [],
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, type === "paste" ? "clipboardData" : "dataTransfer", {
    value: transfer(data, extraTypes),
  });
  const node = target instanceof Element || target instanceof Window ? target : target.prosemirrorView?.dom;
  node?.dispatchEvent(event);
  return event;
}

/** Puts the caret at the end of the editor's first block. */
export function caretInFirstBlock(editor: HarveyEditor): void {
  const first = editor.document[0];
  if (first) editor.setTextCursorPosition(first, "end");
}

/** The ProseMirror view behind a rendered editor's textbox (tiptap keeps its editor on the DOM node). */
export function viewOf(box: HTMLElement): EditorView {
  return (box as unknown as { editor: { view: EditorView } }).editor.view;
}

/** Inserts `text` at the end of a rendered editor's document, as one transaction. */
export function typeAtEnd(box: HTMLElement, text: string): void {
  const view = viewOf(box);
  act(() => {
    view.dispatch(view.state.tr.insertText(text, Selection.atEnd(view.state.doc).from));
  });
}
