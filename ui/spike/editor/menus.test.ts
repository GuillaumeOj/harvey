import { describe, expect, it } from "vitest";
import { makeEditor } from "../test-utils";
import { slashMenuItems } from "./menus";

describe("slashMenuItems", () => {
  it("puts the callout after the last basic block, in that block's group, found by key", () => {
    const items = slashMenuItems(makeEditor(), "");
    const titles = items.map((item) => item.title);
    const callout = titles.indexOf("Encadré");
    expect(callout).toBeGreaterThan(0);
    expect(titles[callout - 1]).toBe("Diviseur");
    expect(items[callout]?.group).toBe(items[callout - 1]?.group);
  });

  it("finds the callout by its alias", () => {
    expect(slashMenuItems(makeEditor(), "alerte").map((item) => item.title)).toEqual(["Encadré"]);
  });
});
