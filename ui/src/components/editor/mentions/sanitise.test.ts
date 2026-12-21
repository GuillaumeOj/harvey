import { describe, expect, it, vi } from "vitest";
import { sanitizeLoadedDocument } from "../load";
import { registeredInternalAttributes } from "../paste/sanitise";
import { MENTION_INTERNAL_ATTRIBUTES } from "./attributes";
import { sanitizeDocumentMentions } from "./sanitise";
import "../schema";

const ID = "0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b";
const text = (value: string) => ({ type: "text", text: value, styles: {} });
const mention = (props: Record<string, unknown>) => ({ type: "mention", props });
const para = (...content: unknown[]) => ({ type: "paragraph", props: {}, content, children: [] });
const contentOf = (doc: unknown[]) => (doc[0] as { content: unknown[] }).content;

describe("sanitizeDocumentMentions", () => {
  it("returns the same array for a valid document", () => {
    const doc = [
      para(text("a "), mention({ entity: "person", id: ID, label: "Jean" }), {
        type: "date",
        props: { date: "2026-11-27" },
      }),
    ];
    expect(sanitizeDocumentMentions(doc)).toBe(doc);
  });

  it.each([
    ["an unknown entity", { entity: "robot", id: ID, label: "Jean" }],
    ["a bad uuid", { entity: "person", id: "xyz", label: "Jean" }],
    ["a v4 uuid", { entity: "person", id: "550e8400-e29b-41d4-a716-446655440000", label: "Jean" }],
    ["a missing id", { entity: "person", label: "Jean" }],
    ["a non-string id", { entity: "person", id: 42, label: "Jean" }],
  ])("turns %s into the text @label", (_, props) => {
    expect(contentOf(sanitizeDocumentMentions([para(mention(props))]))).toEqual([text("@Jean")]);
  });

  it("drops a mention with an empty, missing or over-long label", () => {
    expect(
      contentOf(sanitizeDocumentMentions([para(text("a"), mention({ entity: "person", id: ID, label: "" }))])),
    ).toEqual([text("a")]);
    expect(contentOf(sanitizeDocumentMentions([para(mention({ entity: "person", id: ID }))]))).toEqual([]);
    const long = "é".repeat(201);
    expect(contentOf(sanitizeDocumentMentions([para(mention({ entity: "person", id: ID, label: long }))]))).toEqual([
      text(`@${long}`),
    ]);
    const ok = para(mention({ entity: "person", id: ID, label: "é".repeat(200) }));
    expect(sanitizeDocumentMentions([ok])[0]).toBe(ok);
  });

  it("judges the label as Rust does, after control characters are cleaned", () => {
    const only = para(text("a"), mention({ entity: "person", id: ID, label: "\u0001\u0007" }));
    expect(contentOf(sanitizeDocumentMentions([only]))).toEqual([text("a")]);
    const mixed = para(mention({ entity: "person", id: ID, label: "Je\u0001an" }));
    expect(sanitizeDocumentMentions([mixed])[0]).toBe(mixed);
    const long = para(mention({ entity: "person", id: "xyz", label: "Je\u0001an\nX" }));
    expect(contentOf(sanitizeDocumentMentions([long]))).toEqual([text("@Jean X")]);
  });

  it("lowercases an uppercase id", () => {
    const out = contentOf(
      sanitizeDocumentMentions([para(mention({ entity: "person", id: ID.toUpperCase(), label: "Jean" }))]),
    );
    expect(out).toEqual([mention({ entity: "person", id: ID, label: "Jean" })]);
  });

  it("drops an invalid date, whatever the shape", () => {
    for (const props of [{ date: "2026-02-30" }, { date: "0000-01-01" }, { date: "27/11/2026" }, { date: 5 }, {}]) {
      expect(contentOf(sanitizeDocumentMentions([para(text("a"), { type: "date", props })]))).toEqual([text("a")]);
    }
    expect(contentOf(sanitizeDocumentMentions([para({ type: "date" })]))).toEqual([]);
  });

  it("reaches children and table cells, in both cell shapes", () => {
    const bad = mention({ entity: "person", id: "x", label: "Jean" });
    const table = {
      type: "table",
      props: {},
      content: {
        type: "tableContent",
        rows: [
          { cells: [[bad], { type: "tableCell", content: [bad], props: {} }, { type: "tableCell" }, "plain"] },
          { notCells: 1 },
          "junk",
        ],
      },
      children: [],
    };
    const doc = [{ ...para(), children: [para(bad)] }, table];
    const [first, tbl] = sanitizeDocumentMentions(doc) as unknown as [
      { children: { content: unknown[] }[] },
      { content: { rows: { cells: unknown[] }[] } },
    ];
    expect(first.children[0]?.content).toEqual([text("@Jean")]);
    const cells = tbl.content.rows[0]?.cells;
    expect(cells?.[0]).toEqual([text("@Jean")]);
    expect(cells?.[1]).toMatchObject({ content: [text("@Jean")] });
    expect(cells?.[2]).toEqual({ type: "tableCell" });
    expect(cells?.[3]).toBe("plain");
  });

  it("leaves non-block entries, other inline items and divider blocks alone", () => {
    const doc = [
      para(text("a"), { type: "link", href: "https://x.test", content: [text("l")] }, "raw"),
      { type: "divider", props: {} },
      7,
    ];
    expect(sanitizeDocumentMentions(doc)).toBe(doc);
  });

  it("does not mutate its input and never logs", () => {
    const spies = (["error", "warn", "log", "info", "debug"] as const).map((m) => vi.spyOn(console, m));
    const doc = [para(mention({ entity: "robot", id: "x", label: "Secret" }))];
    sanitizeDocumentMentions(doc);
    expect(JSON.stringify(doc)).toContain("robot");
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });
});

describe("sanitizeLoadedDocument with mentions", () => {
  it("applies the mention rules before the schema filter", () => {
    const out = sanitizeLoadedDocument([para(text("a "), mention({ entity: "robot", id: "x", label: "Jean" }))]);
    expect(contentOf(out)).toEqual([text("a "), text("@Jean")]);
  });
});

describe("internal paste attributes", () => {
  it("registers the chips' data attributes", () => {
    for (const name of MENTION_INTERNAL_ATTRIBUTES) expect(registeredInternalAttributes()).toContain(name);
  });
});
