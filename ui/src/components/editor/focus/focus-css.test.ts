// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(fileURLToPath(new URL("./focus.css", import.meta.url)), "utf8");

describe("focus.css", () => {
  it("fades the bar with opacity only, and instantly under reduced motion", () => {
    expect(css).toMatch(/transition: opacity var\(--duree\) ease-out/);
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.harvey-focus-bar\s*\{\s*transition: none;/);
    // Hidden stays in the tab order and the accessibility tree: no display / visibility change.
    expect(css).toMatch(/\[data-hidden\]\s*\{\s*opacity: 0;\s*pointer-events: none;\s*\}/);
    expect(css).not.toMatch(/display: none|visibility: hidden/);
  });

  it("sizes the column in ch of the note font and lets it follow the text size", () => {
    expect(css).toContain("width: min(50ch, 100% - 2 * var(--espace-8))");
    expect(css).toContain("--texte-note-corps-largeur-max: none");
    expect(css).toContain("--focus-barre-hauteur: 3.25rem");
  });
});
