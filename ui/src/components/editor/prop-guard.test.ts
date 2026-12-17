import { afterEach, describe, expect, it } from "vitest";
import { caretInFirstBlock, dispatchTransfer, makeEditor, unmountEditors } from "@/test/editor";

afterEach(unmountEditors);

describe("prop guard", () => {
  it("resets a parsed prop outside its values to the default (BlockNote does not check `values`)", () => {
    const editor = makeEditor();
    const parsed = editor.tryParseHTMLToBlocks('<div class="harvey-callout" data-variant="pirate">x</div>');
    expect(parsed[0]?.props).toMatchObject({ variant: "pirate" });
    const first = editor.document[0];
    if (!first) throw new Error("no block");
    editor.insertBlocks(parsed, first, "after");
    expect(editor.document.find((block) => block.type === "callout")?.props).toMatchObject({ variant: "info" });
  });

  it("resets a forged internal-clipboard prop (heading level 9) and keeps valid ones", () => {
    const editor = makeEditor();
    caretInFirstBlock(editor);
    const block = (id: string, inner: string) =>
      `<div class="bn-block-outer" data-node-type="blockOuter" data-id="${id}"><div class="bn-block" data-node-type="blockContainer" data-id="${id}">${inner}</div></div>`;
    const forged =
      '<div class="bn-block-group" data-node-type="blockGroup">' +
      block(
        "a",
        '<div class="bn-block-content" data-content-type="paragraph"><p class="bn-inline-content">p</p></div>',
      ) +
      block(
        "b",
        '<div class="bn-block-content" data-content-type="heading" data-level="9"><h2 class="bn-inline-content">h</h2></div>',
      ) +
      block(
        "c",
        '<div class="bn-block-content" data-content-type="callout" data-variant="error"><div class="bn-inline-content">c</div></div>',
      ) +
      "</div>";
    dispatchTransfer(editor, "paste", { "blocknote/html": forged, "text/plain": "p h c" });
    const heading = editor.document.find((b) => b.type === "heading");
    expect([1, 2, 3]).toContain(heading?.props.level);
    expect(editor.document.find((b) => b.type === "callout")?.props).toMatchObject({ variant: "error" });
  });

  it("resets an API update with an invalid prop, and leaves valid updates alone", () => {
    const editor = makeEditor({}, [{ type: "callout", props: { variant: "warning" }, content: "x" }]);
    const first = editor.document[0];
    if (!first) throw new Error("no block");
    editor.updateBlock(first, { props: { variant: "success" } });
    expect(editor.document[0]?.props).toMatchObject({ variant: "success" });
    const view = editor.prosemirrorView;
    if (!view) throw new Error("no view");
    let pos = -1;
    view.state.doc.descendants((node, p) => {
      if (node.type.name === "callout") pos = p;
    });
    view.dispatch(view.state.tr.setNodeAttribute(pos, "variant", "pirate"));
    expect(editor.document[0]?.props).toMatchObject({ variant: "info" });
  });

  it("resets an unknown code-block language to the default instead of letting the node view throw", () => {
    const editor = makeEditor({}, [{ type: "codeBlock", props: { language: "typescript" }, content: "x" }]);
    const first = editor.document[0];
    if (!first) throw new Error("no block");
    expect(() => editor.updateBlock(first, { props: { language: "pirate" } })).not.toThrow();
    expect(editor.document[0]?.props).toMatchObject({ language: "text" });
    editor.updateBlock(first, { props: { language: "python" } });
    expect(editor.document[0]?.props).toMatchObject({ language: "python" });
  });

  it("an unknown language typed after ``` becomes text", () => {
    const editor = makeEditor();
    caretInFirstBlock(editor);
    const view = editor.prosemirrorView;
    if (!view) throw new Error("no view");
    expect(() => {
      for (const char of "```pirate ") {
        const { from, to } = view.state.selection;
        const handled = view.someProp("handleTextInput", (f) =>
          f(view, from, to, char, () => view.state.tr.insertText(char, from, to)),
        );
        if (!handled) view.dispatch(view.state.tr.insertText(char, from, to));
      }
    }).not.toThrow();
    expect(editor.document[0]).toMatchObject({ type: "codeBlock", props: { language: "text" } });
  });
});
