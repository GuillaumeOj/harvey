import { describe, expect, it } from "vitest";
import { clientRecord, clientRow, STATUSES, tag } from "@/test/clients";
import { type BoardColumn, boardColumns } from "./board";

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
