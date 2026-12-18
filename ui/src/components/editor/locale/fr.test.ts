import { en } from "@blocknote/core/locales";
import { describe, expect, it } from "vitest";
import { blockNoteFr, harveyFr, pasteNoticeText, SAME_AS_ENGLISH } from "./fr";

/** Flattens a dictionary to `path → value`; `aliases` arrays are one leaf each (their entries are not 1:1). */
function flatten(value: unknown, path = "", out = new Map<string, unknown>()): Map<string, unknown> {
  if (Array.isArray(value) || typeof value !== "object" || value === null) {
    out.set(path, value);
    return out;
  }
  for (const [key, child] of Object.entries(value)) flatten(child, path ? `${path}.${key}` : key, out);
  return out;
}

describe("blockNoteFr: completeness against BlockNote's en", () => {
  const english = flatten(en);
  const french = flatten(blockNoteFr);
  english.delete("locale");

  it("has every key of en", () => {
    const missing = [...english.keys()].filter((key) => !french.has(key));
    expect(missing).toEqual([]);
  });

  it("translates every string, outside the commented exception list", () => {
    const untranslated = [...english.entries()]
      .filter(([key, value]) => typeof value === "string" && value !== "" && french.get(key) === value)
      .map(([key]) => key)
      .filter((key) => !(key in SAME_AS_ENGLISH));
    expect(untranslated).toEqual([]);
  });

  it("every exception is still needed (the strings are still identical)", () => {
    for (const key of Object.keys(SAME_AS_ENGLISH)) {
      expect(french.get(key), key).toBe(english.get(key));
    }
  });

  it("never keeps an alias list identical to English", () => {
    const same = [...english.entries()]
      .filter(([key, value]) => Array.isArray(value) && JSON.stringify(french.get(key)) === JSON.stringify(value))
      .map(([key]) => key);
    expect(same).toEqual([]);
  });

  it("carries Harvey's placeholder and the ADR-006 gaps", () => {
    expect(blockNoteFr.placeholders.default).toBe("Saisissez « / » pour les commandes…");
    expect(blockNoteFr.placeholders.emptyDocument).toBe(harveyFr.placeholder);
    expect(blockNoteFr.slash_menu.divider.title).toBe("Séparateur");
    expect(blockNoteFr.color_picker.colors.default).toBe("Par défaut");
    expect(blockNoteFr.formatting_toolbar.code.secondary_tooltip).toBe("Mod+E");
    expect(blockNoteFr.formatting_toolbar.strike.secondary_tooltip).toBe("Mod+Shift+S");
  });
});

describe("Harvey strings", () => {
  it("callout variants, link errors and announcements are French", () => {
    expect(harveyFr.callout.variants).toEqual({
      info: "Information",
      warning: "Attention",
      success: "Succès",
      error: "Erreur",
    });
    expect(harveyFr.callout.typeLabel("Attention")).toBe("Type d'encadré : Attention");
    expect(harveyFr.callout.changed("Erreur")).toBe("Encadré : Erreur");
    expect(harveyFr.link.notAllowed).toBe("Lien non autorisé");
    expect(harveyFr.blockTypes.heading1).toBe("Titre 1");
    expect(harveyFr.blockTypes.bulletListItem).toBe("Liste à puces");
    expect(harveyFr.announcements.blockMoved(2, 5)).toBe("Bloc déplacé, position 2 sur 5");
  });

  it("pasteNoticeText: media, links (singular / plural), both, or nothing", () => {
    expect(pasteNoticeText({ media: 0, links: 0 })).toBeNull();
    expect(pasteNoticeText({ media: 3, links: 0 })).toBe("Images distantes retirées");
    expect(pasteNoticeText({ media: 0, links: 1 })).toBe("1 lien non autorisé retiré");
    expect(pasteNoticeText({ media: 1, links: 2 })).toBe("Images distantes retirées · 2 liens non autorisés retirés");
  });
});
