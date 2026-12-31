import { describe, expect, it } from "vitest";
import { clientRecord, clientRow, STATUSES, status, tag } from "@/test/clients";
import { type BoardColumn, boardColumns, cardAfterKey, neighbourOf, targetOf } from "./board";

const row = (id: string, status = "new", first: string | null = null, name = id) =>
  clientRow(clientRecord({ id, prospect_status: tag(status), first_contact_date: first }), { list_name: name });

const shape = (columns: BoardColumn[]) =>
  Object.fromEntries(columns.map((c) => [c.status?.id ?? "others", c.cards.map((card) => card.row.id)]));

describe("boardColumns", () => {
  it("has one column per active status, by position", () => {
    const columns = boardColumns([...STATUSES].reverse(), []);
    expect(columns.map((c) => c.status?.id)).toEqual(["new", "met", "won", "signed", "lost", "dropped"]);
  });

  it("orders cards by first contact, latest first, undated last, then by name", () => {
    const rows = [
      row("undated-z", "new", null, "Zoé"),
      row("old", "new", "2026-01-01"),
      row("undated-e", "new", null, "Émile"),
      row("recent-b", "new", "2026-05-01", "B"),
      row("recent-a", "new", "2026-05-01", "A"),
    ];
    expect(shape(boardColumns(STATUSES, rows)).new).toEqual(["recent-a", "recent-b", "old", "undated-e", "undated-z"]);
  });

  it("adds « Autres statuts » for deactivated or unknown statuses only", () => {
    expect(shape(boardColumns(STATUSES, [row("a")]))).not.toHaveProperty("others");
    const columns = boardColumns(STATUSES, [row("a", "old"), row("b", "unknown")]);
    expect(shape(columns).others).toEqual(["a", "b"]);
    expect(columns.at(-1)?.status).toBeNull();
  });

  it("leaves archived prospects and clients out", () => {
    const rows = [
      clientRow(clientRecord({ id: "gone", archived_at: "2026-12-01T00:00:00.000Z" })),
      clientRow(clientRecord({ id: "client", stage: "client", client_status: tag("new") })),
    ];
    expect(Object.values(shape(boardColumns(STATUSES, rows))).flat()).toEqual([]);
  });

  it("shows a pending card where it goes, locked, and a converting one where it is", () => {
    const columns = boardColumns(
      STATUSES,
      [row("moving"), row("converting"), row("still")],
      new Map([
        ["moving", { id: "met", semantic: "open" }],
        ["converting", { id: "won", semantic: "converted" }],
      ]),
    );
    expect(shape(columns)).toMatchObject({ met: ["moving"], won: [], new: ["converting", "still"] });
    expect(
      columns
        .flatMap((c) => c.cards)
        .filter((c) => c.pending)
        .map((c) => c.row.id),
    ).toEqual(["converting", "moving"]);
  });
});

describe("the focus on the board", () => {
  const columns = boardColumns(STATUSES, [
    row("a"),
    row("b"),
    row("c"),
    row("m", "met"),
    row("x", "lost"),
    row("y", "lost"),
  ]);
  const without = (...ids: string[]) =>
    columns.map((column) => ({ ...column, cards: column.cards.filter((card) => !ids.includes(card.row.id)) }));

  it.each([
    ["a", "ArrowDown", "b"],
    ["a", "ArrowUp", null],
    ["c", "ArrowDown", null],
    ["b", "End", "c"],
    ["b", "Home", "a"],
    ["a", "ArrowLeft", null],
    ["c", "ArrowRight", "m"],
    ["m", "ArrowRight", "x"],
    ["y", "ArrowLeft", "m"],
    ["y", "ArrowRight", null],
    ["a", "Enter", null],
    ["unknown", "ArrowDown", null],
  ])("%s, %s: %s", (id, key, to) => {
    expect(cardAfterKey(columns, id, key)).toBe(to);
  });

  it.each([
    ["the next card", ["b"], "b", "c"],
    ["the previous one", ["c"], "c", "b"],
    ["one still there", ["a", "b"], "a", "c"],
    ["the nearest column", ["m"], "m", "a"],
    ["the nearest column with cards", ["a", "b", "c", "m"], "a", "x"],
    ["the first card, for one never seen", [], "unknown", "a"],
    ["none on an empty board", ["a", "b", "c", "m", "x", "y"], "a", null],
  ])("goes to %s", (_, gone, id, to) => {
    expect(neighbourOf(columns, without(...gone), id)).toBe(to);
  });
});

it("can only move a card to an open, lost or converted status", () => {
  expect(targetOf(null)).toBeNull();
  expect(targetOf(status("odd", "active", 0))).toBeNull();
  expect(targetOf(status("won", "converted", 0))).toEqual({ id: "won", semantic: "converted" });
});
