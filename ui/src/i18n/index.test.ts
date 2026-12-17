import { describe, expect, it } from "vitest";
import { catalogDiff, catalogs, type MessageKey, t, tn } from "@/i18n";
import fr from "@/i18n/fr.json";

describe("t", () => {
  it("returns the French text", () => {
    expect(t("nav.dashboard")).toBe("Tableau de bord");
  });

  it("fills {name} placeholders, numbers included, every occurrence", () => {
    expect(t("shortcuts.go", { section: "Clients" })).toBe("Aller à Clients");
    expect(t("page.title_suffix", { page: "Dossiers" })).toBe("Dossiers · Harvey");
    expect(t("a11y.search_trigger", { chord: "⌘K" })).toBe("Rechercher (⌘K)");
  });

  it("keeps a placeholder with no value, and ignores extra params", () => {
    expect(t("shortcuts.go")).toBe("Aller à {section}");
    expect(t("shortcuts.go", { other: 1 })).toBe("Aller à {section}");
    expect(t("nav.agenda", { other: 1 })).toBe("Agenda");
  });

  it("uses non-breaking spaces before the colon in the timer copy", () => {
    expect(t("toolbar.timer.running", { label: "2026-0001", time: "00:42:07" })).toBe(
      "Chrono en cours\u00a0: 2026-0001, 00:42:07",
    );
  });
});

describe("tn", () => {
  it("is singular for 0 and 1, plural from 2 (fr-FR)", () => {
    expect(tn("toolbar.approvals.pending", 0)).toBe("0 validation en attente");
    expect(tn("toolbar.approvals.pending", 1)).toBe("1 validation en attente");
    expect(tn("toolbar.approvals.pending", 3)).toBe("3 validations en attente");
  });
});

describe("catalogs", () => {
  it("has flat sorted keys with no empty text", () => {
    const keys = Object.keys(fr);
    expect(keys).toEqual([...keys].sort());
    for (const text of Object.values(fr)) expect(text.trim()).not.toBe("");
  });

  it("has every locale on exactly the keys of fr", () => {
    for (const catalog of Object.values(catalogs)) {
      expect(catalogDiff(fr, catalog)).toEqual({ missing: [], extra: [] });
    }
  });

  it("reports missing and extra keys", () => {
    expect(catalogDiff({ a: "1", b: "2" }, { b: "2", c: "3" })).toEqual({ missing: ["a"], extra: ["c"] });
  });

  it("has a one and an other for every plural, and no stray .one/.other", () => {
    const keys = Object.keys(fr) as MessageKey[];
    for (const key of keys) {
      if (key.endsWith(".one")) expect(keys).toContain(`${key.slice(0, -4)}.other`);
      if (key.endsWith(".other")) expect(keys).toContain(`${key.slice(0, -6)}.one`);
    }
  });
});
