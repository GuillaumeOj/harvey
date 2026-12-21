import { describe, expect, it } from "vitest";
import { activeKey, buildMenu, dateOfEntry, type GroupState, matchDateEntries, moveActive } from "./menu-logic";
import type { MentionCandidate, MentionEntity } from "./provider";

const NOW = new Date(2026, 11, 19, 10, 0); // Saturday
const cand = (entity: MentionEntity, id: string, label: string, archived = false): MentionCandidate => ({
  entity,
  id,
  label,
  archived,
});
const ready = (...candidates: MentionCandidate[]): GroupState => ({ status: "ready", candidates });

describe("matchDateEntries", () => {
  const all = ["today", "tomorrow", "nextMonday", "pick"];
  it.each([
    ["", all],
    ["   ", all],
    ["date", all],
    ["dat", all],
    ["DATE", all],
    ["aujourd'hui", ["today", "pick"]],
    ["Aujourd’hui", ["today", "pick"]],
    ["auj", ["today", "pick"]],
    ["aujourd", ["today", "pick"]],
    ["demain", ["tomorrow", "pick"]],
    ["dem", ["tomorrow", "pick"]],
    ["lundi", ["nextMonday", "pick"]],
    ["lun", ["nextMonday", "pick"]],
    ["lundi prochain", ["nextMonday", "pick"]],
    ["dateXYZ", all],
    ["DÉM", ["tomorrow", "pick"]],
  ])("%j", (query, expected) => expect(matchDateEntries(query)).toEqual(expected));

  it.each(["d", "de", "au", "lu", "dup", "delphine", "mardi", "dé", "x"])("offers no date for %j", (query) =>
    expect(matchDateEntries(query)).toEqual([]),
  );
});

describe("dateOfEntry", () => {
  it("computes each entry from the clock it is given", () => {
    expect(dateOfEntry("today", NOW)).toBe("2026-12-19");
    expect(dateOfEntry("tomorrow", NOW)).toBe("2026-12-20");
    expect(dateOfEntry("nextMonday", NOW)).toBe("2026-12-21");
    expect(dateOfEntry("today")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("buildMenu", () => {
  const types: MentionEntity[] = ["person", "company", "matter"];

  it("shows the date entries and the hint for `@` alone, with no search groups", () => {
    const menu = buildMenu({ query: "", types, groups: {}, now: NOW });
    expect(menu.groups.map((g) => g.id)).toEqual(["date"]);
    expect(menu.groups[0]?.rows.map((r) => (r.kind === "date" ? r.hint : null))).toEqual([
      "19/12/2026",
      "20/12/2026",
      "21/12/2026",
      undefined,
    ]);
    expect(menu.hint).toBe(true);
    expect(menu.footer).toBe(true);
    expect(menu.empty).toBe(false);
  });

  it("orders Date, Personnes, Sociétés, Dossiers", () => {
    const menu = buildMenu({
      query: "dat",
      types,
      now: NOW,
      groups: {
        matter: ready(cand("matter", "m1", "Dossier Dat")),
        person: ready(cand("person", "p1", "Datine")),
        company: ready(cand("company", "c1", "Datacorp")),
      },
    });
    expect(menu.groups.map((g) => [g.id, g.title])).toEqual([
      ["date", "Date"],
      ["person", "Personnes"],
      ["company", "Sociétés"],
      ["matter", "Dossiers"],
    ]);
    expect(menu.hint).toBe(false);
  });

  it("hides a type with no source and never searches it", () => {
    const menu = buildMenu({
      query: "dup",
      types: ["person"],
      groups: { person: ready(cand("person", "p1", "Dupont")), company: ready(cand("company", "c1", "Dupont SA")) },
    });
    expect(menu.groups.map((g) => g.id)).toEqual(["person"]);
  });

  it("limits a group to 8 rows, live before archived", () => {
    const many = [
      cand("person", "a0", "Arch", true),
      ...Array.from({ length: 9 }, (_, i) => cand("person", `p${i}`, `Live ${i}`)),
    ];
    const menu = buildMenu({ query: "x", types: ["person"], groups: { person: ready(...many) } });
    const rows = menu.groups[0]?.rows ?? [];
    expect(rows).toHaveLength(8);
    expect(rows.every((r) => r.kind === "candidate" && !r.candidate.archived)).toBe(true);
  });

  it("puts archived candidates after the live ones", () => {
    const menu = buildMenu({
      query: "x",
      types: ["person"],
      groups: { person: ready(cand("person", "a", "A", true), cand("person", "b", "B")) },
    });
    expect(menu.selectable.map((r) => r.key)).toEqual(["person:b", "person:a"]);
  });

  it("drops a group with no hit, with its header", () => {
    const menu = buildMenu({ query: "zzz", types, groups: { person: ready(), company: ready(), matter: ready() } });
    expect(menu.groups).toEqual([]);
    expect(menu.empty).toBe(true);
  });

  it("keeps loading and failing groups, without selectable rows", () => {
    const menu = buildMenu({
      query: "dup",
      types,
      groups: { person: { status: "loading" }, company: { status: "error" }, matter: ready(cand("matter", "m", "M")) },
    });
    expect(menu.groups.map((g) => [g.id, g.status])).toEqual([
      ["person", "loading"],
      ["company", "error"],
      ["matter", "ready"],
    ]);
    expect(menu.selectable.map((r) => r.key)).toEqual(["matter:m"]);
    expect(menu.empty).toBe(false);
  });

  it("treats a missing group state as loading", () => {
    const menu = buildMenu({ query: "dup", types: ["person"], groups: {} });
    expect(menu.groups[0]?.status).toBe("loading");
    expect(menu.empty).toBe(false);
  });

  it("is not empty when only a group failed", () => {
    const menu = buildMenu({ query: "dup", types: ["person"], groups: { person: { status: "error" } } });
    expect(menu.empty).toBe(false);
  });

  describe("M1: no source", () => {
    it("shows only the Date group, no hint and no footer", () => {
      const menu = buildMenu({ query: "", types: [], groups: {}, now: NOW });
      expect(menu.groups.map((g) => g.id)).toEqual(["date"]);
      expect(menu.hint).toBe(false);
      expect(menu.footer).toBe(false);
    });
    it("shows « no result » for a non date query", () => {
      const menu = buildMenu({ query: "dup", types: [], groups: {} });
      expect(menu.empty).toBe(true);
      expect(menu.footer).toBe(false);
    });
  });
});

describe("active row", () => {
  const menu = buildMenu({
    query: "dat",
    types: ["person"],
    now: NOW,
    groups: { person: ready(cand("person", "p1", "Datine")) },
  });
  const keys = menu.selectable.map((r) => r.key);

  it("starts on the first row", () => {
    expect(activeKey(menu, null, false)).toBe("date:today");
    expect(activeKey(menu, "person:p1", false)).toBe("date:today");
  });
  it("keeps the row the user moved to while it exists, else falls back", () => {
    expect(activeKey(menu, "person:p1", true)).toBe("person:p1");
    expect(activeKey(menu, "person:gone", true)).toBe("date:today");
    expect(activeKey(buildMenu({ query: "zz", types: [], groups: {} }), "x", true)).toBeNull();
  });
  it("moves across groups with no wrap-around", () => {
    expect(moveActive(menu, "date:today", 1)).toBe("date:tomorrow");
    expect(moveActive(menu, "date:pick", 1)).toBe("person:p1");
    expect(moveActive(menu, "person:p1", 1)).toBe("person:p1");
    expect(moveActive(menu, "date:today", -1)).toBe("date:today");
    expect(moveActive(menu, "person:p1", -1)).toBe("date:pick");
    expect(moveActive(menu, null, 1)).toBe(keys[0]);
  });
  it("has no active row in an empty menu", () => {
    expect(moveActive(buildMenu({ query: "zz", types: [], groups: {} }), null, 1)).toBeNull();
  });
});
