import { describe, expect, it } from "vitest";
import { clipboardData, pasteFixtures } from "../fixtures/paste";
import { dispatchTransfer, makeEditor } from "../test-utils";
import { analyse, pasteFailures } from "./analyse";

// Same pipeline and pass rules as the in-app self-test, in jsdom: each fixture goes through the editor's paste path.
describe("paste fixtures through the editor", () => {
  it.each(pasteFixtures().map((f) => [f.source, f] as const))("%s", (_source, fixture) => {
    const editor = makeEditor();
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
