import { codeBlockOptions } from "@blocknote/code-block";
import { createInlineContentSpec } from "@blocknote/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeEditor, unmountEditors } from "@/test/editor";
import { isCalloutVariant } from "./blocks/callout";
import { registeredInternalAttributes } from "./paste/sanitise";
import {
  CODE_LANGUAGES,
  createHarveySchema,
  HARVEY_BLOCK_TYPES,
  harveySchema,
  hasCodeBlock,
  loadCodeHighlighting,
} from "./schema";

afterEach(unmountEditors);

describe("harveySchema", () => {
  it("has exactly the ADR-006 block set: no media, no page break", () => {
    expect(HARVEY_BLOCK_TYPES).toEqual([
      "paragraph",
      "heading",
      "bulletListItem",
      "numberedListItem",
      "checkListItem",
      "toggleListItem",
      "quote",
      "callout",
      "codeBlock",
      "table",
      "divider",
    ]);
    expect(Object.keys(harveySchema.blockSchema).sort()).toEqual([...HARVEY_BLOCK_TYPES].sort());
    for (const removed of ["image", "video", "audio", "file", "pageBreak"]) {
      expect(harveySchema.blockSchema).not.toHaveProperty(removed);
    }
  });

  it("has text and link inline content only, and BlockNote's styles", () => {
    expect(Object.keys(harveySchema.inlineContentSchema).sort()).toEqual(["link", "text"]);
    expect(Object.keys(harveySchema.styleSchema).sort()).toEqual(
      ["backgroundColor", "bold", "code", "italic", "strike", "textColor", "underline"].sort(),
    );
  });

  it("headings go from 1 to 3 and are never toggleable", () => {
    const heading = harveySchema.blockSchema.heading.propSchema;
    expect(heading.level.values).toEqual([1, 2, 3]);
    expect(heading).not.toHaveProperty("isToggleable");
  });

  it("renders every block type from JSON, callout variants and code language included", () => {
    const editor = makeEditor({}, [
      { type: "paragraph", content: "p" },
      { type: "heading", props: { level: 3 }, content: "h" },
      { type: "bulletListItem", content: "b", children: [{ type: "numberedListItem", content: "n" }] },
      { type: "checkListItem", props: { checked: true }, content: "c" },
      { type: "toggleListItem", content: "t" },
      { type: "quote", content: "q" },
      { type: "callout", props: { variant: "warning" }, content: "w" },
      { type: "codeBlock", props: { language: "rust" }, content: "fn main() {}" },
      { type: "table", content: { type: "tableContent", rows: [{ cells: ["a", "b"] }] } },
      { type: "divider" },
    ]);
    expect(editor.document.map((block) => block.type)).toEqual([
      "paragraph",
      "heading",
      "bulletListItem",
      "checkListItem",
      "toggleListItem",
      "quote",
      "callout",
      "codeBlock",
      "table",
      "divider",
    ]);
    const callout = editor.document[6];
    expect(callout?.props).toMatchObject({ variant: "warning" });
    const dom = editor.prosemirrorView?.dom;
    expect(dom?.querySelector('.harvey-callout[data-variant="warning"] .harvey-callout-content')?.textContent).toBe(
      "w",
    );
    expect(editor.document[7]?.props).toMatchObject({ language: "rust" });
  });

  it("parses a callout from its own HTML", () => {
    const editor = makeEditor();
    const parse = (html: string) => editor.tryParseHTMLToBlocks(html);
    expect(parse('<div class="harvey-callout" data-variant="error">x</div>')[0]).toMatchObject({
      type: "callout",
      props: { variant: "error" },
    });
    // A variant outside the list is the callout's own parse's job here; in the editor, the prop guard resets it.
    expect(parse('<div class="harvey-callout">x</div>')[0]?.props).toMatchObject({ variant: "info" });
    expect(parse("<div>x</div>")[0]?.type).toBe("paragraph");
    expect(isCalloutVariant("success")).toBe(true);
    expect(isCalloutVariant(3)).toBe(false);
  });

  it("a callout defaults to info", () => {
    const editor = makeEditor({}, [{ type: "callout", content: "x" }]);
    expect(editor.document[0]?.props).toMatchObject({ variant: "info" });
  });

  it("the code block defaults to text and its languages follow @blocknote/code-block", () => {
    expect(harveySchema.blockSchema.codeBlock.propSchema.language.default).toBe("text");
    expect(Object.keys(CODE_LANGUAGES).sort()).toEqual(Object.keys(codeBlockOptions.supportedLanguages).sort());
    for (const [key, language] of Object.entries(CODE_LANGUAGES)) {
      const upstream = (codeBlockOptions.supportedLanguages as Record<string, { aliases?: string[] }>)[key];
      expect(language.aliases, key).toEqual(upstream?.aliases);
    }
    expect(CODE_LANGUAGES.text?.name).toBe("Texte brut");
  });

  it("registers the data-* attributes of its blocks' props with the internal paste variant", () => {
    const registered = registeredInternalAttributes();
    for (const name of [
      "data-variant",
      "data-level",
      "data-checked",
      "data-language",
      "data-start",
      "data-text-color",
      "data-background-color",
      "data-text-alignment",
    ]) {
      expect(registered, name).toContain(name);
    }
  });
});

describe("createHarveySchema", () => {
  it("adds extra inline content and its props' attributes, and extra internal attributes (#51 slot)", () => {
    const mention = createInlineContentSpec(
      { type: "mention", propSchema: { entityKind: { default: "person" }, label: { default: "" } }, content: "none" },
      {
        render: (inline) => {
          const dom = document.createElement("span");
          dom.textContent = `@${inline.props.label}`;
          return { dom };
        },
      },
    );
    const schema = createHarveySchema({
      inlineContentSpecs: { mention },
      internalAttributes: ["data-mention-extra"],
    });
    expect(Object.keys(schema.inlineContentSchema).sort()).toEqual(["link", "mention", "text"]);
    expect(Object.keys(schema.blockSchema)).toEqual(HARVEY_BLOCK_TYPES);
    const registered = registeredInternalAttributes();
    expect(registered).toContain("data-entity-kind");
    expect(registered).toContain("data-mention-extra");
  });
});

describe("loadCodeHighlighting", () => {
  it("registers the syntax highlighter once per editor", async () => {
    const editor = makeEditor();
    const spy = vi.spyOn(editor, "registerExtension");
    await loadCodeHighlighting(editor);
    await loadCodeHighlighting(editor);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("hasCodeBlock", () => {
  it("finds a code block at the top level or among children, and nothing else", () => {
    expect(hasCodeBlock([])).toBe(false);
    expect(hasCodeBlock([{ type: "paragraph", children: [] }, { type: "quote" }])).toBe(false);
    expect(hasCodeBlock([{ type: "paragraph" }, { type: "codeBlock" }])).toBe(true);
    expect(
      hasCodeBlock([{ type: "bulletListItem", children: [{ type: "paragraph", children: [{ type: "codeBlock" }] }] }]),
    ).toBe(true);
  });
});
