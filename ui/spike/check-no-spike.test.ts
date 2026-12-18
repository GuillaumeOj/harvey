import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findSpikeLeaks } from "../scripts/check-no-spike";

describe("check-no-spike", () => {
  let dir = "";
  const write = (path: string, content: string) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), content);
  };
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("passes a build with the production editor and any product copy, and flags spike assets", () => {
    dir = mkdtempSync(join(tmpdir(), "check-no-spike-"));
    write("index.html", "<div id=root></div>");
    write("assets/index.js", "console.log('app')");
    // #50 ships the editor: BlockNote and ProseMirror names (even the `blocknote/html` MIME type) are allowed, and so
    // is any French copy: the module graph is checked at build time (forbid-spike-modules), not by strings.
    write("assets/editor.js", 'class ProseMirrorView {} const t = "blocknote/html"; const l = "Presse-papiers";');
    write("assets/editor.css", ".bn-container{} /* @blocknote/core */");
    expect(findSpikeLeaks(dir)).toEqual([]);

    write("spike/editor.html", "<div></div>");
    write("assets/spike-chunk.js", "x");
    expect(findSpikeLeaks(dir).sort()).toEqual([
      "assets/spike-chunk.js: spike asset",
      "spike/editor.html: spike asset",
    ]);

    write("playground/editor.html", "<div></div>");
    expect(findSpikeLeaks(dir)).toContain("playground/editor.html: spike asset");
  });
});
