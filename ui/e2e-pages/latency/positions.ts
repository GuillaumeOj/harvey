/** Where the latency spec types (#53): the end of a text block in the middle of the document, or of the last one. */
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

export type LatencyPosition = "middle" | "end";
export const LATENCY_POSITIONS: readonly LatencyPosition[] = ["middle", "end"];

/** Puts the caret at the end of the middle or last text block (code blocks and table cells excepted). */
export function placeCursor(view: EditorView, position: LatencyPosition): boolean {
  const { doc } = view.state;
  const ends: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "table") return false;
    if (node.isTextblock) {
      if (node.type.name !== "codeBlock") ends.push(pos + node.nodeSize - 1);
      return false;
    }
    return true;
  });
  const target = position === "middle" ? ends[Math.floor(ends.length / 2)] : ends.at(-1);
  if (target === undefined) return false;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, target)).scrollIntoView());
  view.focus();
  return true;
}

/** Where the caret is, as a fraction of the document (0 = start, 1 = end): the spec checks it typed where it meant. */
export function caretRatio(view: EditorView): number {
  return view.state.selection.from / Math.max(1, view.state.doc.content.size);
}
