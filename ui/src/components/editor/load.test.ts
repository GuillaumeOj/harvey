import { describe, expect, it } from "vitest";
import { sanitizeLoadedDocument } from "./load";

const text = (value: string) => ({ type: "text", text: value, styles: {} });

describe("sanitizeLoadedDocument", () => {
  it("returns the same array when nothing has to change", () => {
    const doc = [
      { type: "paragraph", props: {}, content: [text("a")], children: [] },
      { type: "codeBlock", props: { language: "typescript" }, content: [text("x")], children: [] },
      { type: "callout", props: { variant: "warning" }, content: [], children: [] },
    ];
    expect(sanitizeLoadedDocument(doc)).toBe(doc);
  });

  it("turns refused links into text", () => {
    const doc = [
      {
        type: "paragraph",
        content: [{ type: "link", href: "javascript:alert(1)", content: [text("piège")] }],
        children: [],
      },
    ];
    expect(sanitizeLoadedDocument(doc)[0]).toMatchObject({ content: [text("piège")] });
  });

  it("resets an unknown code language, an unknown callout variant and a heading level out of range, children included", () => {
    const doc = [
      {
        type: "codeBlock",
        props: { language: "pirate" },
        content: [text("x")],
        children: [
          { type: "callout", props: { variant: "pirate", textColor: "red" }, content: [], children: [] },
          { type: "heading", props: { level: 9 }, content: [], children: [] },
        ],
      },
    ];
    const [out] = sanitizeLoadedDocument(doc) as unknown as { props: unknown; children: { props: unknown }[] }[];
    expect(out?.props).toEqual({ language: "text" });
    expect(out?.children[0]?.props).toEqual({ variant: "info" });
    expect(out?.children[1]?.props).toEqual({ level: 1 });
    // The input is not mutated.
    expect(JSON.stringify(doc)).toContain("pirate");
  });

  it("leaves a block without props, content or children as it is", () => {
    const doc = [{ type: "paragraph" }, { type: "divider", props: {} }];
    expect(sanitizeLoadedDocument(doc)).toBe(doc);
    expect(sanitizeLoadedDocument([{ type: "constructor", props: { language: "x" } }])).toEqual([]);
  });

  describe("unknown block types", () => {
    it("turns one with text into a paragraph, keeping its content (links sanitised), children and valid props", () => {
      const doc = [
        {
          type: "image",
          props: { url: "https://x.test/a.png", textColor: "red", level: 2 },
          content: [text("légende"), { type: "link", href: "javascript:alert(1)", content: [text("piège")] }],
          children: [{ type: "paragraph", content: [text("enfant")], children: [] }],
        },
      ];
      expect(sanitizeLoadedDocument(doc)).toEqual([
        {
          type: "paragraph",
          props: { textColor: "red" },
          content: [text("légende"), text("piège")],
          children: [{ type: "paragraph", content: [text("enfant")], children: [] }],
        },
      ]);
    });

    it("drops one without text, and its children take its place", () => {
      const doc = [
        { type: "paragraph", content: [text("avant")], children: [] },
        {
          type: "image",
          props: { url: "https://x.test/a.png" },
          content: [],
          children: [{ type: "paragraph", content: [text("gardé")], children: [] }],
        },
        { type: "video", props: {} },
        { type: "paragraph", content: [text("après")], children: [] },
      ];
      expect(sanitizeLoadedDocument(doc).map((block) => (block as { content?: unknown[] }).content)).toEqual([
        [text("avant")],
        [text("gardé")],
        [text("après")],
      ]);
    });

    it("applies at any depth, and to a string content", () => {
      const doc = [
        {
          type: "bulletListItem",
          content: [text("a")],
          children: [
            { type: "mystery", content: "texte brut", children: [{ type: "page", children: [] }] },
            { type: "callout", props: { variant: "info" }, content: [], children: [{ type: "image" }] },
          ],
        },
      ];
      const [out] = sanitizeLoadedDocument(doc) as unknown as { children: { type: string; content: unknown }[] }[];
      expect(out?.children.map((child) => child.type)).toEqual(["paragraph", "callout"]);
      expect(out?.children[0]?.content).toBe("texte brut");
      expect((out?.children[1] as unknown as { children: unknown[] } | undefined)?.children).toEqual([]);
    });

    it("drops what is not a block, and a block without a string type or text", () => {
      const doc = ["oops", null, 3, [], { props: {} }, { type: 7, content: [text("x")] }, { type: "paragraph" }];
      expect(sanitizeLoadedDocument(doc)).toEqual([{ type: "paragraph", content: [text("x")] }, { type: "paragraph" }]);
    });

    it("does not read inherited names as block types", () => {
      expect(sanitizeLoadedDocument([{ type: "toString", content: [text("x")] }])).toEqual([
        { type: "paragraph", content: [text("x")] },
      ]);
    });
  });

  it("drops the props a known block does not have, and keeps the ones it has", () => {
    const doc = [
      { type: "paragraph", props: { textColor: "red", url: "https://x.test", __proto: 1 }, content: [], children: [] },
      { type: "codeBlock", props: { language: "ts", wrap: true }, content: [text("x")], children: [] },
    ];
    const out = sanitizeLoadedDocument(doc) as unknown as { props: Record<string, unknown> }[];
    expect(out[0]?.props).toEqual({ textColor: "red" });
    expect(out[1]?.props).toEqual({ language: "text" });
  });

  it("drops inline content outside the schema, keeping text, strings and links", () => {
    const doc = [
      {
        type: "paragraph",
        content: [
          text("a"),
          { type: "mention", props: { id: "1" } },
          "b",
          { type: "link", href: "https://x.test", content: [text("c")] },
          null,
        ],
        children: [],
      },
    ];
    const [out] = sanitizeLoadedDocument(doc) as unknown as { content: unknown[] }[];
    expect(out?.content).toHaveLength(3);
  });
});
