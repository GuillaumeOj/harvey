import { describe, expect, it } from "vitest";
import { formatDate, type SerialisableBlock, toJson, toPlainText } from "./serialise";

const t = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text" as const, text, styles });
const block = (type: string, text: string, extra: Partial<SerialisableBlock> = {}): SerialisableBlock => ({
  type,
  props: {},
  content: [t(text)],
  children: [],
  ...extra,
});

describe("toPlainText", () => {
  it("writes one line per block with list prefixes", () => {
    const doc = [
      block("heading", "Titre", { props: { level: 1 } }),
      block("paragraph", "Texte"),
      block("bulletListItem", "puce"),
      block("numberedListItem", "un"),
      block("numberedListItem", "deux"),
      block("checkListItem", "fait", { props: { checked: true } }),
      block("checkListItem", "à faire", { props: { checked: false } }),
      block("quote", "citation"),
      block("callout", "attention", { props: { variant: "warning" } }),
      block("toggleListItem", "repli"),
      { type: "divider", props: {}, children: [] },
    ];
    expect(toPlainText(doc)).toBe(
      [
        "Titre",
        "Texte",
        "- puce",
        "1. un",
        "2. deux",
        "[x] fait",
        "[ ] à faire",
        "citation",
        "attention",
        "repli",
        "---",
      ].join("\n"),
    );
  });

  it("restarts numbering after another block and honours start", () => {
    const doc = [
      block("numberedListItem", "a"),
      block("paragraph", "coupure"),
      block("numberedListItem", "b", { props: { start: 4 } }),
      block("numberedListItem", "c"),
    ];
    expect(toPlainText(doc)).toBe("1. a\ncoupure\n4. b\n5. c");
  });

  it("indents nested children by two spaces per level, numbering each level on its own", () => {
    const doc = [
      block("bulletListItem", "parent", {
        children: [
          block("numberedListItem", "enfant", { children: [block("checkListItem", "petit-enfant")] }),
          block("numberedListItem", "enfant 2"),
        ],
      }),
    ];
    expect(toPlainText(doc)).toBe("- parent\n  1. enfant\n    [ ] petit-enfant\n  2. enfant 2");
  });

  it("joins text, links, mentions and dates", () => {
    const doc: SerialisableBlock[] = [
      {
        type: "paragraph",
        content: [
          t("Voir ", { bold: true }),
          { type: "link", href: "https://exemple.test", content: [t("le lien")] },
          t(" avec "),
          {
            type: "mention",
            props: { entity: "person", id: "00000000-0000-4000-8000-000000000001", label: "Camille" },
          },
          t(" le "),
          { type: "date", props: { date: "2027-03-12" } },
        ],
      },
    ];
    expect(toPlainText(doc)).toBe("Voir le lien avec @Camille le 12/03/2027");
  });

  it("writes table rows as lines with tab-separated cells (both cell shapes)", () => {
    const doc: SerialisableBlock[] = [
      {
        type: "table",
        content: {
          type: "tableContent",
          rows: [
            { cells: [[t("a")], [t("b")]] },
            {
              cells: [
                { type: "tableCell", content: [t("c")] },
                { type: "tableCell", content: [] },
              ],
            },
          ],
        },
      },
    ];
    expect(toPlainText(doc)).toBe("a\tb\nc\t");
  });

  it("keeps a table row on one line when a cell holds a line break", () => {
    const doc: SerialisableBlock[] = [
      {
        type: "table",
        content: {
          type: "tableContent",
          rows: [{ cells: [[t("c1\nc2")], [t("d")]] }, { cells: [[t("e")], [t("f")]] }],
        },
      },
    ];
    expect(toPlainText(doc)).toBe("c1 c2\td\ne\tf");
  });

  it("keeps code verbatim, indenting every line with its block", () => {
    const doc = [
      block("codeBlock", "if (x) {\n  y();\n}", { props: { language: "ts" } }),
      block("bulletListItem", "liste", { children: [block("codeBlock", "a\nb")] }),
    ];
    expect(toPlainText(doc)).toBe("if (x) {\n  y();\n}\n- liste\n  a\n  b");
  });

  it("continues a line break inside a list item under its text, at the item's depth", () => {
    const doc = [block("bulletListItem", "parent", { children: [block("checkListItem", "un\ndeux")] })];
    expect(toPlainText(doc)).toBe("- parent\n  [ ] un\n      deux");
  });

  it("returns an empty string for an empty document", () => {
    expect(toPlainText([])).toBe("");
  });
});

describe("formatDate", () => {
  it("formats ISO dates as jj/mm/aaaa and leaves other strings alone", () => {
    expect(formatDate("2026-12-01")).toBe("01/12/2026");
    expect(formatDate("demain")).toBe("demain");
  });
});

describe("toJson", () => {
  it("is the document as is", () => {
    const doc = [block("paragraph", "x")];
    expect(JSON.parse(toJson(doc))).toEqual(doc);
  });
});
