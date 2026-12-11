import { describe, expect, it } from "vitest";
import type { SerialisableBlock } from "../editor/serialise";
import { toPlainText } from "../editor/serialise";
import { countBlocks, FIXTURE_TABLES, generateFixture, seededRandom } from "./generate";

function types(blocks: readonly SerialisableBlock[], out = new Map<string, number>()): Map<string, number> {
  for (const block of blocks) {
    out.set(block.type, (out.get(block.type) ?? 0) + 1);
    types(block.children ?? [], out);
  }
  return out;
}

describe("generateFixture", () => {
  const fixture = generateFixture();

  it("is deterministic for a seed", () => {
    expect(generateFixture()).toEqual(fixture);
    expect(generateFixture(30).blocks).not.toEqual(fixture.blocks);
    expect(seededRandom(1)()).toBe(seededRandom(1)());
  });

  it("has about 25 000 words, counted like the plain text", () => {
    expect(fixture.words).toBeGreaterThanOrEqual(25_000);
    expect(fixture.words).toBeLessThan(27_000);
    const plainWords = toPlainText(fixture.blocks).split(/\s+/).filter(Boolean).length;
    expect(Math.abs(plainWords - fixture.words) / fixture.words).toBeLessThan(0.1);
  });

  it("mixes every block type, with 20 tables", () => {
    const counts = types(fixture.blocks);
    for (const type of [
      "heading",
      "paragraph",
      "bulletListItem",
      "numberedListItem",
      "checkListItem",
      "toggleListItem",
      "quote",
      "callout",
      "codeBlock",
      "table",
    ]) {
      expect(counts.get(type), type).toBeGreaterThan(0);
    }
    expect(counts.get("table")).toBe(FIXTURE_TABLES);
    expect(countBlocks(fixture.blocks)).toBe([...counts.values()].reduce((a, b) => a + b, 0));
  });

  it("contains mentions and dates", () => {
    const json = JSON.stringify(fixture.blocks);
    expect(json).toContain('"type":"mention"');
    expect(json).toContain('"type":"date"');
  });
});
