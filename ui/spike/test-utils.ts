// Test helpers for the spike: the app's own editor options, mounted in jsdom, and a paste through its real path.
import { BlockNoteEditor } from "@blocknote/core";
import { type EditorHandlers, editorOptions } from "./editor/options";

// jsdom has no ClipboardEvent; ProseMirror's pasteText/pasteHTML construct one.
if (!("ClipboardEvent" in globalThis)) {
  Object.assign(globalThis, {
    ClipboardEvent: class extends Event {
      clipboardData: DataTransfer | null = null;
    },
  });
}

export function makeEditor(handlers: Partial<EditorHandlers> = {}) {
  const editor = BlockNoteEditor.create(
    editorOptions({
      onClipboard: handlers.onClipboard ?? (() => {}),
      onLinkRejected: handlers.onLinkRejected ?? (() => {}),
    }),
  );
  editor.mount(document.createElement("div"));
  return editor;
}

export type TestEditor = ReturnType<typeof makeEditor>;

/** Fires `type` (paste or drop) on the editor with a `DataTransfer`-like payload; returns the event. */
export function dispatchTransfer(
  editor: TestEditor,
  type: "paste" | "drop",
  data: Record<string, string>,
  extraTypes: string[] = [],
): Event {
  const transfer = { types: [...extraTypes, ...Object.keys(data)], getData: (t: string) => data[t] ?? "" };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, type === "paste" ? "clipboardData" : "dataTransfer", { value: transfer });
  editor.prosemirrorView?.dom.dispatchEvent(event);
  return event;
}
