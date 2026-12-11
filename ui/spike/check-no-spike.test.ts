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

  it("passes a clean build and flags spike assets and BlockNote/ProseMirror strings", () => {
    dir = mkdtempSync(join(tmpdir(), "check-no-spike-"));
    write("index.html", "<div id=root></div>");
    write("assets/index.js", "console.log('app')");
    write("assets/font.woff2", "blocknote in a binary is not scanned");
    expect(findSpikeLeaks(dir)).toEqual([]);

    write("spike/editor.html", "<div></div>");
    write("assets/chunk.js", "class ProseMirrorView {}");
    write("assets/style.css", ".bn-container{} /* @blocknote/core */");
    expect(findSpikeLeaks(dir).sort()).toEqual([
      'assets/chunk.js: contains "ProseMirror"',
      'assets/style.css: contains "blocknote"',
      "spike/editor.html: spike asset",
    ]);
  });
});
