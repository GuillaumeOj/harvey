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

/**
 * Fires `type` (paste or drop) with a `DataTransfer`-like payload (no files) on the editor, or on any element such as
 * the editor DOM of a mounted screen; returns the event.
 */
export function dispatchTransfer(
  target: TestEditor | Element,
  type: "paste" | "drop",
  data: Record<string, string>,
  extraTypes: string[] = [],
): Event {
  const transfer = { types: [...extraTypes, ...Object.keys(data)], getData: (t: string) => data[t] ?? "", files: [] };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, type === "paste" ? "clipboardData" : "dataTransfer", { value: transfer });
  (target instanceof Element ? target : target.prosemirrorView?.dom)?.dispatchEvent(event);
  return event;
}
