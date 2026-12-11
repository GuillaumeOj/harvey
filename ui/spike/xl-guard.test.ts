import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Spec §2.1: the `@blocknote/xl-*` packages are not MPL-2.0 (GPL-3.0 / commercial) and are forbidden.
const read = (path: string) => readFileSync(new URL(path, `file://${process.cwd()}/`), "utf8");

describe("no @blocknote/xl- package", () => {
  it.each(["package.json", "../bun.lock"])("%s has no @blocknote/xl- name", (path) => {
    expect(read(path)).not.toContain("@blocknote/xl-");
  });

  it("the guard really reads the files", () => {
    expect(read("package.json")).toContain('"@blocknote/core"');
    expect(read("../bun.lock")).toContain('"@blocknote/core"');
  });
});
