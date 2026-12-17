import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildLongNoteJson, LONG_NOTE_PATH } from "../scripts/gen-long-note";

// Regenerate with: UPDATE_LONG_NOTE=1 bun run --cwd ui test tests/long-note.test.ts   (or: bun run --cwd ui gen:long-note)
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type Block = { id: string; type: string; props?: Record<string, unknown>; children: Block[] };

function walk(blocks: Block[], visit: (block: Block) => void): void {
  for (const block of blocks) {
    visit(block);
    walk(block.children, visit);
  }
}

describe("long-note-50p.json", () => {
  const json = buildLongNoteJson();

  it("is what the generator writes, byte for byte", () => {
    if (process.env.UPDATE_LONG_NOTE || !existsSync(LONG_NOTE_PATH)) writeFileSync(LONG_NOTE_PATH, json);
    expect(readFileSync(LONG_NOTE_PATH, "utf8")).toBe(json);
  });

  it("is deterministic and compact, with a trailing newline", () => {
    expect(buildLongNoteJson()).toBe(json);
    expect(json.endsWith("}]\n")).toBe(true);
    expect(json.slice(0, -1)).not.toContain("\n");
  });

  it("has unique UUID v4 block ids", () => {
    const ids: string[] = [];
    walk(JSON.parse(json), (block) => ids.push(block.id));
    expect(ids.length).toBeGreaterThan(2_000);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(UUID_V4);
  });

  it("covers every block type, heading level, callout variant and inline type", () => {
    const types = new Set<string>();
    const levels = new Set<unknown>();
    const variants = new Set<unknown>();
    const checked = new Set<unknown>();
    walk(JSON.parse(json), (block) => {
      types.add(block.type);
      if (block.type === "heading") levels.add(block.props?.level);
      if (block.type === "callout") variants.add(block.props?.variant);
      if (block.type === "checkListItem") checked.add(block.props?.checked);
    });
    for (const type of [
      "paragraph",
      "heading",
      "bulletListItem",
      "numberedListItem",
      "checkListItem",
      "toggleListItem",
      "quote",
      "callout",
      "codeBlock",
      "table",
      "divider",
    ])
      expect(types, type).toContain(type);
    expect([...levels].sort()).toEqual([1, 2, 3]);
    expect([...variants].sort()).toEqual(["error", "info", "success", "warning"]);
    expect([...checked].sort()).toEqual([false, true]);
    for (const inline of ["link", "mention", "date"]) expect(json).toContain(`"type":"${inline}"`);
    for (const entity of ["person", "company", "matter"]) expect(json).toContain(`"entity":"${entity}"`);
    expect(json).not.toMatch(/"href":"(?!https:\/\/)/);
  });
});
