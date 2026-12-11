import { afterEach, describe, expect, it } from "vitest";
import { clipboardData, pasteFixtures } from "../fixtures/paste";
import { dispatchTransfer, makeEditor, type TestEditor } from "../test-utils";
import { analyse, pasteFailures } from "./analyse";

// Same pipeline and pass rules as the in-app self-test, in jsdom: each fixture goes through the editor's paste path.
describe("paste fixtures through the editor", () => {
  // ProseMirror's DOM observer flushes on a timer: unmount each editor so none fires after the test environment is gone.
  const editors: TestEditor[] = [];
  afterEach(() => {
    for (const editor of editors.splice(0)) editor.unmount();
  });

  it.each(pasteFixtures().map((f) => [f.source, f] as const))("%s", (_source, fixture) => {
    const editor = makeEditor();
    editors.push(editor);
    dispatchTransfer(editor, "paste", clipboardData(fixture), fixture.withFiles ? ["Files"] : []);
    expect(pasteFailures(analyse(editor.document), fixture.expect)).toEqual([]);
  });
});

describe("WordCraft paste", () => {
  it("arrives with its headings and its list items as plain paragraphs", () => {
    const fixture = pasteFixtures().find((f) => f.source === "wordcraft");
    if (!fixture) throw new Error("wordcraft fixture missing");
    const editor = makeEditor();
    try {
      dispatchTransfer(editor, "paste", clipboardData(fixture));
      const stats = analyse(editor.document);
      expect(stats.blockTypes.heading).toBeGreaterThanOrEqual(4);
      expect(stats.blockTypes.paragraph).toBeGreaterThan(10);
      // The source carries no list markup: nothing to rebuild, so no list block (documented in ADR-006).
      expect(stats.blockTypes.bulletListItem ?? 0).toBe(0);
      expect(stats.blockTypes.numberedListItem ?? 0).toBe(0);
      expect(JSON.stringify(editor.document)).toContain("Nested numbered list");
    } finally {
      editor.unmount();
    }
  });
});

describe("paste expectations", () => {
  it("fail on a kept colour and on empty paragraphs in a row", () => {
    const stats = analyse([
      { type: "paragraph", content: [{ type: "text", text: "a", styles: { textColor: "red" } }] },
      { type: "paragraph", content: [] },
      { type: "paragraph", content: [] },
    ]);
    expect(pasteFailures(stats, { keptLinks: 0, underline: true })).toEqual([
      "couleur gardée",
      "paragraphes vides à la suite",
      "souligné absent",
    ]);
  });
});
