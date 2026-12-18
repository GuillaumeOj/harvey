import { describe, expect, it } from "vitest";
import type { SettingsSection } from "@/bindings";
import { t } from "@/i18n";
import { DEFAULT_SECTION, SECTIONS, sectionById } from "./sections";

/** `satisfies Record<SettingsSection, …>`: a variant added to or removed from the enum stops this from compiling. */
const LABELS = {
  general: "Général",
  reference_lists: "Listes de référence",
  numbering: "Numérotation",
  calendar: "Agenda & rappels",
  time_billing: "Temps & facturation",
  backup: "Sauvegarde",
  claude_connector: "Connecteur Claude",
  widget_menu_bar: "Widget & barre de menus",
  startup: "Démarrage",
  about: "À propos",
} satisfies Record<SettingsSection, string>;

describe("the sections registry", () => {
  it("has the ten sections in display order, with their exact French labels", () => {
    expect(SECTIONS.map((s) => s.id)).toEqual(Object.keys(LABELS));
    expect(SECTIONS.map((s) => t(s.labelKey))).toEqual(Object.values(LABELS));
  });

  it("finds a section by id and falls back to the default for an unknown or missing one", () => {
    expect(sectionById("about").id).toBe("about");
    expect(sectionById("from_the_future").id).toBe(DEFAULT_SECTION);
    expect(sectionById(undefined).id).toBe(DEFAULT_SECTION);
  });
});
