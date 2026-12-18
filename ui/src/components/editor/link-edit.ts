/**
 * The logic of the link popover (ux-notes §5), without UI: what the field's value becomes, which link the caret is in,
 * and the three edits (create, change the URL, remove). In ProseMirror a BlockNote link is a mark (`link`, with an `href`
 * attribute, not inclusive) on the text; in the JSON it is inline content.
 */
import { TextSelection } from "prosemirror-state";
import { isAllowedHref } from "./links";
import type { HarveyEditor } from "./schema";

export type LinkInput = { href: string } | { error: "empty" | "notAllowed" };

/**
 * What the field's text means. A scheme is kept as typed; without one, `a@exemple.fr` (an `@`, no `/`) is a `mailto:` and
 * any other host-like value is `https://`. Never `https://` + an address with `@` (that reads as a login in the URL).
 */
export function normaliseLinkInput(value: string): LinkInput {
  const text = value.trim();
  if (!text) return { error: "empty" };
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(text)
    ? text
    : text.includes("@") && !text.includes("/")
      ? `mailto:${text}`
      : `https://${text}`;
  return isAllowedHref(candidate) ? { href: candidate } : { error: "notAllowed" };
}

export type LinkAt = { from: number; to: number; href: string };

/** The link the caret (or a selection starting) is in, as the run of text that carries the same link mark, or null. */
export function linkAt(editor: HarveyEditor): LinkAt | null {
  const { $from, $to } = editor.prosemirrorState.selection;
  const mark = $from.marks().find((m) => m.type.name === "link");
  if (!mark || typeof mark.attrs.href !== "string") return null;
  if ($to.parent !== $from.parent) return null;
  // Runs of consecutive children that carry this very link; the one holding the caret (its ends included) is the link.
  const runs: { from: number; to: number }[] = [];
  let offset = $from.start();
  $from.parent.forEach((child) => {
    const end = offset + child.nodeSize;
    const last = runs.at(-1);
    if (mark.isInSet(child.marks)) {
      if (last && last.to === offset) last.to = end;
      else runs.push({ from: offset, to: end });
    }
    offset = end;
  });
  const run = runs.find((r) => $from.pos >= r.from && $to.pos <= r.to);
  return run ? { ...run, href: mark.attrs.href } : null;
}

/** Links the selection with `href`; an empty selection inserts the URL as the link text. */
export function createLink(editor: HarveyEditor, href: string): void {
  const empty = editor.prosemirrorState.selection.empty;
  if (empty) editor.createLink(href, href);
  else editor.createLink(href);
}

/** Changes the URL of the link at `range`. */
export function changeLink(editor: HarveyEditor, range: LinkAt, href: string): void {
  editor.transact((tr) => {
    const type = tr.doc.type.schema.marks.link;
    if (!type) return;
    tr.removeMark(range.from, range.to, type);
    tr.addMark(range.from, range.to, type.create({ href }));
  });
}

/** Removes the link at `range`, keeps the text and selects it. */
export function removeLink(editor: HarveyEditor, range: LinkAt): void {
  editor.transact((tr) => {
    const type = tr.doc.type.schema.marks.link;
    if (!type) return;
    tr.removeMark(range.from, range.to, type);
    tr.setSelection(TextSelection.create(tr.doc, range.from, range.to));
  });
}
