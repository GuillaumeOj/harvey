import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findSpikeLeaks, SPIKE_MARKERS } from "../scripts/check-no-spike";

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
}

describe("check-no-spike", () => {
  let dir = "";
  const write = (path: string, content: string) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), content);
  };
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("passes a build with the production editor (BlockNote, ProseMirror) and flags spike assets and code", () => {
    dir = mkdtempSync(join(tmpdir(), "check-no-spike-"));
    write("index.html", "<div id=root></div>");
    write("assets/index.js", "console.log('app')");
    // #50 ships the editor: BlockNote and ProseMirror names (even the `blocknote/html` MIME type) are allowed.
    write("assets/editor.js", 'class ProseMirrorView {} const t = "blocknote/html";');
    write("assets/editor.css", ".bn-container{} /* @blocknote/core */");
    write("assets/font.woff2", "spike-editor in a binary is not scanned");
    expect(findSpikeLeaks(dir)).toEqual([]);

    write("spike/editor.html", "<div></div>");
    write("assets/chunk.js", 'el.dataset.testid = "spike-editor"');
    write("assets/panel.js", 'h("h2", "Presse-papiers")');
    expect(findSpikeLeaks(dir).sort()).toEqual([
      'assets/chunk.js: contains "spike-editor"',
      'assets/panel.js: contains "Presse-papiers"',
      "spike/editor.html: spike asset",
    ]);
  });

  it("uses markers that the spike has and the production sources do not", () => {
    const read = (root: string) =>
      Array.from(files(root))
        .filter((path) => /\.(ts|tsx|css|html)$/.test(path) && !path.endsWith("check-no-spike.test.ts"))
        .map((path) => readFileSync(path, "utf8"))
        .join("\n");
    const spike = read("spike");
    const src = read("src");
    for (const marker of SPIKE_MARKERS) {
      expect(spike, marker).toContain(marker);
      expect(src, marker).not.toContain(marker);
    }
  });
});
