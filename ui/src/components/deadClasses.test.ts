// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * globals.css resets `--text-*` and `--font-weight-*`, so Tailwind's `text-xs`, `text-sm`, `text-base` and
 * `font-medium|semibold|normal` emit no CSS: the text silently inherits. The brand utilities (`corps`, `corps-fort`,
 * `libelle`, `etiquette`, ...) are the type scale.
 */
const ROOTS = ["../components", "../app"].map((dir) => fileURLToPath(new URL(dir, import.meta.url)));
const DEAD = /(?<![\w-])(?:[a-z-]+:)*(?:text-(?:xs|sm|base)|font-(?:medium|semibold|normal))(?![\w-])/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe("dead type utilities", () => {
  it("the matcher catches the classes and variants it should, and nothing else", () => {
    const hits = (text: string) => text.match(DEAD) ?? [];
    expect(hits('className="text-sm font-medium"')).toEqual(["text-sm", "font-medium"]);
    expect(hits('"dark:text-xs hover:font-semibold text-base font-normal"')).toEqual([
      "dark:text-xs",
      "hover:font-semibold",
      "text-base",
      "font-normal",
    ]);
    expect(hits('"text-foreground text-muted-foreground text-[0.6875rem] corps-fort font-mono"')).toEqual([]);
  });

  it("no component or shell source uses text-xs, text-sm, text-base, font-medium, font-semibold or font-normal", () => {
    const found = ROOTS.flatMap((root) =>
      sourceFiles(root).flatMap((path) =>
        readFileSync(path, "utf8")
          .split("\n")
          .flatMap((line, index) =>
            (line.match(DEAD) ?? []).map((cls) => `${relative(root, path)}:${index + 1} ${cls}`),
          ),
      ),
    );
    expect(found).toEqual([]);
  });
});
