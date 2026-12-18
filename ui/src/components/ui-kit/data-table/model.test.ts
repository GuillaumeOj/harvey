import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/lib/format";
import {
  applyQuery,
  fold,
  isFilterActive,
  matchesSearch,
  nextSort,
  pruneSelection,
  sameSort,
  selectRange,
} from "./model";
import { type ColumnDef, EMPTY_QUERY, type FilterDef, type TableQuery } from "./types";

interface Row {
  id: string;
  name: string;
  city: string;
  amount: number | null;
  status: string;
  created: LocalDate;
  archived?: boolean;
  vip?: boolean;
}

const rows: Row[] = [
  { id: "1", name: "Éloïse Martin", city: "Lyon", amount: 300, status: "actif", created: "2026-01-10" as LocalDate },
  {
    id: "2",
    name: "Zoé Durand",
    city: "Paris",
    amount: null,
    status: "inactif",
    created: "2026-02-10" as LocalDate,
    vip: true,
  },
  {
    id: "3",
    name: "Alain Étienne",
    city: "Lyon",
    amount: 100,
    status: "actif",
    created: "2026-03-10" as LocalDate,
    archived: true,
  },
  { id: "4", name: "Émile Zola", city: "Paris", amount: 200, status: "actif", created: "2026-04-10" as LocalDate },
];

const columns: ColumnDef<Row>[] = [
  { id: "name", header: "nav.clients", cell: (r) => r.name, sortValue: (r) => r.name, searchValue: (r) => r.name },
  { id: "city", header: "nav.clients", cell: (r) => r.city, searchValue: (r) => r.city },
  { id: "amount", header: "nav.clients", cell: (r) => r.amount, sortValue: (r) => r.amount },
];

const filters: FilterDef<Row>[] = [
  { id: "status", label: "nav.clients", kind: "multi_select", options: [], match: (r, v) => v.includes(r.status) },
  {
    id: "created",
    label: "nav.clients",
    kind: "date_range",
    match: (r, from, to) => (!from || r.created >= from) && (!to || r.created <= to),
  },
  { id: "vip", label: "nav.clients", kind: "boolean", match: (r, v) => !!r.vip === v },
];

const run = (query: Partial<TableQuery>, isArchived?: (r: Row) => boolean) =>
  applyQuery(rows, columns, filters, { ...EMPTY_QUERY, ...query }, isArchived).map((r) => r.id);

describe("search", () => {
  it("folds case and accents", () => {
    expect(fold("ÉLOÏSE")).toBe("eloise");
    expect(matchesSearch("Éloïse Martin", "eloise")).toBe(true);
  });
  it("matches all words in any order, over the searchable columns", () => {
    expect(run({ search: "martin ELOISE" })).toEqual(["1"]);
    expect(run({ search: "lyon" })).toEqual(["1", "3"]);
    expect(run({ search: "lyon zola" })).toEqual([]);
    expect(run({ search: "   " })).toEqual(["1", "2", "3", "4"]);
  });
});

describe("archived rule", () => {
  it("hides archived rows unless shown; without isArchived nothing is hidden", () => {
    const isArchived = (r: Row) => !!r.archived;
    expect(run({}, isArchived)).toEqual(["1", "2", "4"]);
    expect(run({ showArchived: true }, isArchived)).toEqual(["1", "2", "3", "4"]);
    expect(run({})).toEqual(["1", "2", "3", "4"]);
  });
});

describe("filters", () => {
  it("applies select, range and boolean filters together", () => {
    expect(run({ filters: { status: ["actif"] } })).toEqual(["1", "3", "4"]);
    expect(run({ filters: { status: ["actif"], created: { from: "2026-02-01" as LocalDate, to: null } } })).toEqual([
      "3",
      "4",
    ]);
    expect(run({ filters: { vip: true } })).toEqual(["2"]);
    expect(run({ filters: { vip: false } })).toEqual(["1", "3", "4"]);
  });
  it("ignores empty values and an inverted range", () => {
    expect(run({ filters: { status: [], created: { from: null, to: null } } })).toHaveLength(4);
    expect(
      run({ filters: { created: { from: "2026-04-01" as LocalDate, to: "2026-01-01" as LocalDate } } }),
    ).toHaveLength(4);
  });
  it("needs a match function in client mode", () => {
    const bad: FilterDef<Row>[] = [{ id: "x", label: "nav.clients", kind: "boolean" }];
    expect(() => applyQuery(rows, columns, bad, { ...EMPTY_QUERY, filters: { x: true } })).toThrow(/match/);
  });
  it("tells active from inactive values", () => {
    expect(
      [undefined, [], ["a"], true, false, { from: null, to: null }, { from: "2026-01-01" as LocalDate, to: null }].map(
        isFilterActive,
      ),
    ).toEqual([false, false, true, true, true, false, true]);
  });
});

describe("sort", () => {
  it("sorts strings with the French collator (accents next to their letter)", () => {
    expect(run({ sort: { column: "name", direction: "asc" } })).toEqual(["3", "1", "4", "2"]);
    expect(run({ sort: { column: "name", direction: "desc" } })).toEqual(["2", "4", "1", "3"]);
  });
  it("sorts numbers numerically with null always last", () => {
    expect(run({ sort: { column: "amount", direction: "asc" } })).toEqual(["3", "4", "1", "2"]);
    expect(run({ sort: { column: "amount", direction: "desc" } })).toEqual(["1", "4", "3", "2"]);
  });
  it("keeps the input order for an unsortable or unknown column, and never mutates rows", () => {
    const before = rows.map((r) => r.id);
    expect(run({ sort: { column: "city", direction: "asc" } })).toEqual(before);
    expect(run({ sort: { column: "nope", direction: "asc" } })).toEqual(before);
    expect(rows.map((r) => r.id)).toEqual(before);
  });
});

describe("nextSort", () => {
  const none = null;
  it("cycles unsorted → asc → desc → default", () => {
    const a = nextSort(none, "name", none);
    expect(a).toEqual({ column: "name", direction: "asc" });
    const d = nextSort(a, "name", none);
    expect(d).toEqual({ column: "name", direction: "desc" });
    expect(nextSort(d, "name", none)).toBeNull();
  });
  it("starts from asc on another column, and returns to a non-null default", () => {
    const def = { column: "created", direction: "desc" as const };
    expect(nextSort(def, "name", def)).toEqual({ column: "name", direction: "asc" });
    expect(nextSort({ column: "name", direction: "desc" }, "name", def)).toEqual(def);
  });
  it("an unsorted default column, while another column is sorted, starts at asc", () => {
    const def = { column: "name", direction: "asc" as const };
    expect(nextSort({ column: "city", direction: "desc" }, "name", def)).toEqual({ column: "name", direction: "asc" });
    expect(nextSort(null, "name", def)).toEqual({ column: "name", direction: "desc" });
  });
  it("flips asc/desc only on the default sort's own column", () => {
    const def = { column: "created", direction: "desc" as const };
    const asc = nextSort(def, "created", def);
    expect(asc).toEqual({ column: "created", direction: "asc" });
    expect(nextSort(asc, "created", def)).toEqual(def);
    expect(nextSort({ column: "name", direction: "asc" }, "created", def)).toEqual({
      column: "created",
      direction: "asc",
    });
  });
});

describe("selection helpers", () => {
  it("prunes to visible ids, returning the same set when nothing is dropped", () => {
    const sel = new Set(["1", "2"]);
    expect(pruneSelection(sel, new Set(["1", "2", "3"]))).toBe(sel);
    expect([...pruneSelection(sel, new Set(["2"]))]).toEqual(["2"]);
  });
  it("selects a range in either direction, or just the target when the anchor is gone", () => {
    const ids = ["a", "b", "c", "d"];
    expect(selectRange(ids, "b", "d")).toEqual(["b", "c", "d"]);
    expect(selectRange(ids, "c", "a")).toEqual(["a", "b", "c"]);
    expect(selectRange(ids, "x", "c")).toEqual(["c"]);
  });
});

describe("sameSort", () => {
  it("compares column and direction; two nulls are the same", () => {
    expect(sameSort(null, null)).toBe(true);
    expect(sameSort({ column: "a", direction: "asc" }, { column: "a", direction: "asc" })).toBe(true);
    expect(sameSort({ column: "a", direction: "asc" }, { column: "a", direction: "desc" })).toBe(false);
    expect(sameSort({ column: "a", direction: "asc" }, null)).toBe(false);
  });
});
