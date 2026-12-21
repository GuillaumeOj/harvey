/**
 * The chip guard: a `mention` or `date` whose props Rust would refuse (a forged `data-id` in a `blocknote/html` paste,
 * an API call, a label of control characters only) is repaired in whatever a transaction changed, like the load-time
 * sanitiser does for stored content: a bad mention becomes the text `@label`, a bad date goes, an upper-case id is
 * lower-cased. Nothing is logged: props are document content.
 */
import { createExtension } from "@blocknote/core";
import { Plugin, PluginKey } from "prosemirror-state";
import { changedRanges } from "../transaction-ranges";
import { isValidDate, isValidMention, textOf } from "./sanitise";

type Fix = {
  pos: number;
  size: number;
  replacement: "delete" | "text" | "id";
  text?: string;
  attrs?: Record<string, unknown>;
};

export function createChipGuard() {
  return createExtension({
    key: "harveyChipGuard",
    prosemirrorPlugins: [
      new Plugin({
        key: new PluginKey("harveyChipGuard"),
        appendTransaction: (transactions, _old, state) => {
          if (!transactions.some((t) => t.docChanged)) return null;
          const fixes: Fix[] = [];
          for (const [from, to] of changedRanges(transactions, state.doc.content.size)) {
            state.doc.nodesBetween(from, to, (node, pos) => {
              const base = { pos, size: node.nodeSize };
              if (node.type.name === "date") {
                if (!isValidDate(node.attrs.date)) fixes.push({ ...base, replacement: "delete" });
              } else if (node.type.name === "mention") {
                if (!isValidMention(node.attrs)) {
                  const run = textOf(node.attrs.label)[0];
                  fixes.push(
                    run
                      ? { ...base, replacement: "text", text: run.text as string }
                      : { ...base, replacement: "delete" },
                  );
                } else if (typeof node.attrs.id === "string" && node.attrs.id !== node.attrs.id.toLowerCase()) {
                  fixes.push({ ...base, replacement: "id", attrs: { ...node.attrs, id: node.attrs.id.toLowerCase() } });
                }
              }
            });
          }
          if (fixes.length === 0) return null;
          const tr = state.tr;
          // From the end of the document, so the positions still to fix do not move.
          for (const fix of fixes.sort((a, b) => b.pos - a.pos)) {
            if (fix.replacement === "id") tr.setNodeMarkup(fix.pos, undefined, fix.attrs);
            else if (fix.replacement === "text" && fix.text)
              tr.replaceWith(fix.pos, fix.pos + fix.size, state.schema.text(fix.text));
            else tr.delete(fix.pos, fix.pos + fix.size);
          }
          return tr;
        },
      }),
    ],
  });
}
