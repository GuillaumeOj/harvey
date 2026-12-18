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
    expect(out?.children[0]?.props).toEqual({ variant: "info", textColor: "red" });
    expect(out?.children[1]?.props).toEqual({ level: 1 });
    // The input is not mutated.
    expect(JSON.stringify(doc)).toContain("pirate");
  });

  it("leaves unknown block types, missing props and non-objects alone", () => {
    const doc = [{ type: "mystery", props: { level: 9 } }, { type: "paragraph" }, "oops", null];
    expect(sanitizeLoadedDocument(doc)).toBe(doc);
    expect(sanitizeLoadedDocument([{ type: "constructor", props: { language: "x" } }])[0]).toMatchObject({
      props: { language: "x" },
    });
  });
});
