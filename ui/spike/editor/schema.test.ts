import { describe, expect, it } from "vitest";
import { REMOVED_BLOCK_TYPES, schema } from "./schema";

describe("schema", () => {
  const types = Object.keys(schema.blockSpecs);

  it("has no image, video, audio, file or page-break block", () => {
    for (const removed of REMOVED_BLOCK_TYPES) expect(types).not.toContain(removed);
  });

  it("has the FR-41 block set", () => {
    expect(types.sort()).toEqual(
      [
        "bulletListItem",
        "callout",
        "checkListItem",
        "codeBlock",
        "divider",
        "heading",
        "numberedListItem",
        "paragraph",
        "quote",
        "table",
        "toggleListItem",
      ].sort(),
    );
  });

  it("limits headings to levels 1–3", () => {
    expect(schema.blockSpecs.heading.config.propSchema.level.values).toEqual([1, 2, 3]);
  });

  it("declares the mention and date inline content", () => {
    expect(Object.keys(schema.inlineContentSpecs)).toEqual(expect.arrayContaining(["text", "link", "mention", "date"]));
    expect(schema.inlineContentSpecs.mention?.config).toMatchObject({ type: "mention", content: "none" });
    expect(schema.inlineContentSpecs.date?.config).toMatchObject({ type: "date", content: "none" });
  });
});
