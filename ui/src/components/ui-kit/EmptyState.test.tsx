// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ILLUSTRATIONS, maskUrl } from "./EmptyState";

const DIR = fileURLToPath(new URL("../../../../brand/empty-states/", import.meta.url));
const files = readdirSync(DIR).filter((name) => name.endsWith(".svg"));

describe("brand/empty-states and the EmptyIllustration union", () => {
  it("the file names are exactly the union's members", () => {
    expect(files.map((f) => f.replace(/\.svg$/, "")).sort()).toEqual(Object.keys(ILLUSTRATIONS).sort());
  });

  it("every name resolves to a file URL (or data URI) for the mask", () => {
    for (const url of Object.values(ILLUSTRATIONS)) expect(url).toMatch(/\.svg|^data:image\/svg\+xml/);
  });

  it("the mask url() is quoted, so an inlined data URI with single quotes survives", () => {
    expect(maskUrl("clients")).toBe(`url("${ILLUSTRATIONS.clients}")`);
    expect(maskUrl("clients")).toMatch(/^url\(".*"\)$/);
  });

  it.each(files)("%s follows the README format", (name) => {
    const svg = readFileSync(`${DIR}${name}`, "utf8");
    const root = /<svg\b([^>]*)>/.exec(svg)?.[1] ?? "";
    expect(root).toContain('viewBox="0 0 128 128"');
    expect(root).toContain('fill="none"');
    expect(root).not.toMatch(/(?<![-\w])(width|height)=/);
    expect(svg.match(/<path\b/g)).toHaveLength(1);
    expect(svg).not.toMatch(/<(style|text|image|g|defs)\b|\bid=|\bclass=/);
  });
});
