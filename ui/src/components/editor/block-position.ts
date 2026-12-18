import type { HarveyEditor } from "./schema";

/** The 1-based position of the block with the caret among its siblings, and how many there are. */
export function blockPosition(editor: HarveyEditor): { position: number; total: number } | null {
  const block = editor.getTextCursorPosition().block;
  const siblings = editor.getParentBlock(block)?.children ?? editor.document;
  const index = siblings.findIndex((sibling) => sibling.id === block.id);
  return index < 0 ? null : { position: index + 1, total: siblings.length };
}

/** `⌘⇧↑` / `⌘⇧↓` (`Ctrl` elsewhere): BlockNote's keyboard move of the current block. */
export function isMoveBlockKey(event: KeyboardEvent): boolean {
  return (
    event.shiftKey &&
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    (event.key === "ArrowUp" || event.key === "ArrowDown")
  );
}
