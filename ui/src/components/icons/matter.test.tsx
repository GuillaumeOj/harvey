import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MatterIcon } from "./matter";

const drawn = (root: ParentNode) => [...root.querySelectorAll("path")].map((path) => path.getAttribute("d"));

describe("the matter glyph", () => {
  it("draws the paths of brand/glyphs/matter.svg", () => {
    const source = readFileSync(join(__dirname, "../../../../brand/glyphs/matter.svg"), "utf8");
    const glyph = new DOMParser().parseFromString(source, "image/svg+xml");
    const { container } = render(<MatterIcon />);
    expect(drawn(container)).toHaveLength(5);
    expect(drawn(container)).toEqual(drawn(glyph));
  });
});
