import { NodeSelection } from "prosemirror-state";
import { useEffect, useState } from "react";
import type { HarveyEditor } from "../schema";

export type ChipSelection = "node" | "range" | null;

/**
 * How the editor's selection touches the chip at `getPos()`: `node` when the chip itself is node-selected (keyboard
 * focus: the ring), `range` when a text selection runs across it (the selection outer shadow), else `null`.
 */
export function useChipSelection(editor: HarveyEditor, getPos: () => number | undefined): ChipSelection {
  const [state, setState] = useState<ChipSelection>(null);
  useEffect(() => {
    const check = () => {
      const pos = getPos();
      const selection = editor.prosemirrorState?.selection;
      if (pos === undefined || !selection) return setState(null);
      if (selection instanceof NodeSelection) return setState(selection.from === pos ? "node" : null);
      setState(!selection.empty && selection.from <= pos && selection.to > pos ? "range" : null);
    };
    check();
    return editor.onSelectionChange(check);
  }, [editor, getPos]);
  return state;
}
