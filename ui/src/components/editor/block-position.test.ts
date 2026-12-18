import { afterEach, describe, expect, it } from "vitest";
import { makeEditor, unmountEditors } from "@/test/editor";
import { blockPosition, isMoveBlockKey } from "./block-position";

afterEach(unmountEditors);

describe("blockPosition", () => {
  it("is the position of the caret's block among its siblings, also after BlockNote's move", () => {
    const editor = makeEditor({}, [
      { type: "paragraph", content: "a" },
      { type: "paragraph", content: "b" },
      { type: "paragraph", content: "c" },
    ]);
    editor.setTextCursorPosition(editor.document[2] as never, "end");
    expect(blockPosition(editor)).toEqual({ position: 3, total: 3 });
    editor.moveBlocksUp();
    expect(blockPosition(editor)).toEqual({ position: 2, total: 3 });
  });

  it("counts the siblings of a nested block", () => {
    const editor = makeEditor({}, [
      {
        type: "paragraph",
        content: "a",
        children: [
          { type: "paragraph", content: "x" },
          { type: "paragraph", content: "y" },
        ],
      },
    ]);
    editor.setTextCursorPosition(editor.document[0]?.children[1] as never, "end");
    expect(blockPosition(editor)).toEqual({ position: 2, total: 2 });
  });
});

describe("isMoveBlockKey", () => {
  const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);
  it("recognises ⌘⇧↑ / ⌘⇧↓ and Ctrl⇧↑ only", () => {
    expect(isMoveBlockKey(key({ key: "ArrowUp", metaKey: true, shiftKey: true }))).toBe(true);
    expect(isMoveBlockKey(key({ key: "ArrowDown", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(isMoveBlockKey(key({ key: "ArrowUp", metaKey: true }))).toBe(false);
    expect(isMoveBlockKey(key({ key: "ArrowUp", shiftKey: true }))).toBe(false);
    expect(isMoveBlockKey(key({ key: "a", metaKey: true, shiftKey: true }))).toBe(false);
  });
});
