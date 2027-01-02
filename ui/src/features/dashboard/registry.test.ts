import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  compareDefs,
  DASHBOARD_ORDER,
  groupByRegion,
  REGIONS,
  registerDashboardCard,
  useDashboardDefs,
} from "./registry";
import { fixtureDef } from "./testing";

describe("registry", () => {
  it("orders by region, then order, then id", () => {
    const defs = [
      fixtureDef("reminders", "cards", 60),
      fixtureDef("agenda", "cards", 60),
      fixtureDef("backup", "status", 100),
      fixtureDef("time_totals", "time", 30),
      fixtureDef("running_timer", "time", 20),
    ];
    expect([...defs].sort(compareDefs).map((d) => d.id)).toEqual([
      "backup",
      "running_timer",
      "time_totals",
      "agenda",
      "reminders",
    ]);
    const groups = groupByRegion(defs);
    expect(Object.keys(groups)).toEqual([...REGIONS]);
    expect(groups.banner).toEqual([]);
    expect(groups.cards.map((d) => d.id)).toEqual(["agenda", "reminders"]);
  });

  it("compares equal definitions as equal, in both directions", () => {
    const a = fixtureDef("agenda", "cards", 50);
    const b = fixtureDef("reminders", "cards", 50);
    expect(compareDefs(a, a)).toBe(0);
    expect(compareDefs(b, a)).toBeGreaterThan(0);
  });

  it("adds and removes an entry", () => {
    const { result, rerender } = renderHook(() => useDashboardDefs());
    const before = result.current.length;
    let remove = () => {};
    act(() => {
      remove = registerDashboardCard(fixtureDef("agenda", "cards", 50));
    });
    rerender();
    expect(result.current).toHaveLength(before + 1);
    act(remove);
    rerender();
    expect(result.current).toHaveLength(before);
  });

  it("reserves every section name with gaps of 10", () => {
    expect(Object.values(DASHBOARD_ORDER)).toEqual(Array.from({ length: 13 }, (_, i) => i * 10));
  });
});
