import { useBlockNoteEditor, useEditorDOMElement } from "@blocknote/react";
import { NodeSelection } from "prosemirror-state";
import { useEffect } from "react";
import { asLocalDate } from "@/lib/format";
import { harveyFr } from "../locale/fr";
import type { HarveyEditor } from "../schema";
import { announce } from "./announce";
import { useDatePicker } from "./DatePickerContext";
import { longDateLabel } from "./dates";
import { openMention } from "./open-mention";
import type { MentionEntity } from "./provider";

/**
 * ↩ on a node-selected chip (how the keyboard focuses an atom): a mention opens its entity, a date chip opens the picker
 * on its date (edit mode only; a deleted mention is node-selectable but does nothing, a read-only date neither).
 * Renders nothing; mounted once per editor, inside the editor's contexts.
 */
export function ChipKeyboard() {
  const editor = useBlockNoteEditor() as unknown as HarveyEditor;
  const picker = useDatePicker();

  // The editor's DOM element appears when the view mounts, which can be after this component's first render.
  const dom = useEditorDOMElement();

  useEffect(() => {
    if (!dom) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.isComposing) return;
      const view = editor.prosemirrorView;
      const selection = view?.state.selection;
      if (!view || !(selection instanceof NodeSelection)) return;
      const { node, from } = selection;
      if (node.type.name === "mention") {
        event.preventDefault();
        if (isDeleted(view.nodeDOM(from))) return;
        void openMention({ entity: node.attrs.entity as MentionEntity, id: String(node.attrs.id) });
      } else if (node.type.name === "date" && editor.isEditable) {
        event.preventDefault();
        const chip = view.nodeDOM(from);
        if (!(chip instanceof Element)) return;
        let date: ReturnType<typeof asLocalDate>;
        try {
          date = asLocalDate(String(node.attrs.date));
        } catch {
          return;
        }
        picker.open({
          anchor: chip,
          date,
          onPick: (next) => {
            // The note may have changed while the picker was open: find the chip again (nodes are shared, not copied).
            let at = -1;
            editor.prosemirrorView?.state.doc.descendants((candidate, pos) => {
              if (at < 0 && candidate === node) at = pos;
            });
            if (at < 0) return;
            editor.transact((tr) => tr.setNodeMarkup(at, undefined, { ...node.attrs, date: next }));
            announce(editor, harveyFr.mentions.announce.dateChanged(longDateLabel(next)));
          },
          restoreFocus: () => editor.focus(),
        });
      }
    };
    dom.addEventListener("keydown", onKeyDown, true);
    return () => dom.removeEventListener("keydown", onKeyDown, true);
  }, [dom, editor, picker]);

  return null;
}

const isDeleted = (node: Node | null | undefined): boolean =>
  node instanceof Element && node.querySelector('[data-state="deleted"]') !== null;
