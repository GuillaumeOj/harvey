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
