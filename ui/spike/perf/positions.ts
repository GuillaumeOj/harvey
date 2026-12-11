import type { Node as PmNode } from "prosemirror-model";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { LatencyPosition } from "../self-test/report";

const TABLE_CELLS = new Set(["tableCell", "tableHeader"]);

function insideTable(doc: PmNode, pos: number): boolean {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    if (TABLE_CELLS.has($pos.node(depth).type.name)) return true;
  }
  return false;
}

/** Where the cursor is, for the live latency panel: in a table, else the third of the document it is in. */
export function cursorPosition(view: EditorView): LatencyPosition {
  const { doc, selection } = view.state;
  if (insideTable(doc, selection.from)) return "table";
  const ratio = selection.from / Math.max(1, doc.content.size);
  return ratio < 1 / 3 ? "start" : ratio < 2 / 3 ? "middle" : "end";
}

/** Puts the cursor at the end of a text block at the start, middle or end of the document, or in the first table cell. */
export function placeCursor(view: EditorView, position: LatencyPosition): boolean {
  const { doc } = view.state;
  const textBlocks: number[] = [];
  let tableCell: number | undefined;
  doc.descendants((node, pos) => {
    if (TABLE_CELLS.has(node.type.name)) {
      tableCell ??= pos;
      return false;
    }
    if (node.isTextblock) {
      if (node.type.name !== "codeBlock") textBlocks.push(pos + node.nodeSize - 1);
      return false;
    }
    return true;
  });
  let target: number | undefined;
  if (position === "table") {
    target = tableCell === undefined ? undefined : TextSelection.findFrom(doc.resolve(tableCell), 1, true)?.from;
  } else {
    const index =
      position === "start" ? 0 : position === "middle" ? Math.floor(textBlocks.length / 2) : textBlocks.length - 1;
    target = textBlocks[index];
  }
  if (target === undefined) return false;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, target)).scrollIntoView());
  view.focus();
  return true;
}
