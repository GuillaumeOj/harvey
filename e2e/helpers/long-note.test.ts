import { expect, test } from "bun:test";
import { type Block, longNote, noteOf, uniform } from "./long-note.ts";

const text = (value: string) => ({ type: "text", text: value, styles: {} });

test("headings keep their level, and every other block is a paragraph, children after their parent", () => {
  const blocks: Block[] = [
    { type: "heading", props: { level: 2 }, content: [text("Faits")] },
    { type: "divider" },
    {
      type: "bulletListItem",
      content: [text("Un")],
      children: [{ type: "checkListItem", content: [text("Deux")] }],
    },
    { type: "paragraph", content: [] },
    { type: "quote", content: [text("Trois")] },
  ];
  expect(noteOf(blocks)).toEqual({
    html: "<h2>Faits</h2><p>Un</p><p>Deux</p><p>Trois</p>",
    text: "Faits Un Deux Trois",
    lastParagraph: "Trois",
  });
});

test("links, mentions, dates and table cells give their text", () => {
  const blocks: Block[] = [
    {
      type: "paragraph",
      content: [
        text("Voir "),
        { type: "link", content: [text("la pièce")] },
        text(" de "),
        { type: "mention", props: { label: "Camille Fictive" } },
        text(" du "),
        { type: "date", props: { date: "2027-01-07" } },
      ],
    },
    { type: "table", content: { rows: [{ cells: [{ content: [text("A")] }, { content: [text("B")] }] }] } },
  ];
  expect(noteOf(blocks).text).toBe("Voir la pièce de Camille Fictive du 2027-01-07 A B");
});

test("the HTML is escaped, and white space is made uniform", () => {
  const { html, text: plain } = noteOf([{ type: "codeBlock", content: [text("if (a < b) {\n  c &&\u00a0d;\n}")] }]);
  expect(html).toBe("<p>if (a &lt; b) { c &amp;&amp; d; }</p>");
  expect(plain).toBe("if (a < b) { c && d; }");
});

test("an unknown content is an error, not a hole in the text", () => {
  expect(() => noteOf([{ type: "paragraph", content: [{ type: "formula" }] }])).toThrow("formula");
});

test("the fixture: 50 pages, in one script that the driver takes", () => {
  const { html, text: plain, lastParagraph } = longNote();
  expect(html.match(/<(h[1-3]|p)>/g)?.length).toBeGreaterThan(1_600);
  expect(plain.length).toBeGreaterThan(150_000);
  expect(plain.endsWith(lastParagraph)).toBe(true);
  expect(uniform(plain)).toBe(plain);
  // The WebDriver plugin refuses a request over 2 MiB (the default limit of axum).
  expect(Buffer.byteLength(JSON.stringify(html))).toBeLessThan(1_000_000);
});
