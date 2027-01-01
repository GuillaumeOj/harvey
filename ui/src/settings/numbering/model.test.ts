import { describe, expect, it } from "vitest";
import type { NumberingPreview_Serialize as NumberingPreview } from "@/lib/ipc";
import { PRESETS, refused, seedAreas } from "@/test/numbering";
import { fieldErrors, formOf, isSchemeValid, resetNeeds, schemeFormSchema, scopeNeeds, viewOf } from "./model";
import { readPattern } from "./pattern";

const input = {
  target: "matter",
  pattern: "{AREA}{SEQ:3}",
  reset: "never",
  scope: "global",
  practice_area_id: null,
  client_short_code: null,
  start_at: null,
} as const;

describe("formOf", () => {
  it("is a preset only when the three values match it", () => {
    const year = { pattern: "{YYYY}-{SEQ:4}", reset: "yearly", scope: "global" } as const;
    expect(formOf(year, PRESETS).choice).toBe("year");
    expect(formOf({ ...year, reset: "never" }, PRESETS).choice).toBe("custom");
    expect(formOf({ ...year, pattern: "{YYYY}-{SEQ:5}" }, PRESETS).choice).toBe("custom");
  });
});

describe("schemeFormSchema", () => {
  const form = (pattern: string) => ({ choice: "custom", pattern, reset: "never", scope: "global" });

  it("counts characters of the trimmed pattern, as the server does", () => {
    expect(schemeFormSchema.safeParse(form(` ${"😀".repeat(100)} `)).success).toBe(true);
    expect(schemeFormSchema.safeParse(form("a".repeat(101))).success).toBe(false);
  });
});

describe("what an option needs", () => {
  const needs = (pattern: string) => {
    const segments = readPattern(pattern);
    return [resetNeeds("yearly", segments), resetNeeds("monthly", segments), scopeNeeds("practice_area", segments)];
  };

  it("names what the pattern lacks", () => {
    const area = "Ajoutez le domaine d’activité au modèle.";
    const year = "Ajoutez l’année au modèle.";
    expect(needs("{SEQ:3}")).toEqual([year, "Ajoutez le mois et l’année au modèle.", area]);
    expect(needs("{MM}{SEQ:3}")).toEqual([year, year, area]);
    expect(needs("{YY}{SEQ:3}")).toEqual([undefined, "Ajoutez le mois au modèle.", area]);
    expect(needs("{YYYY}{MM}{AREA}{SEQ:3}")).toEqual([undefined, undefined, undefined]);
  });

  it("does not take an escaped token for a token", () => {
    expect(needs("{{YYYY}{SEQ:3}")[0]).toBe("Ajoutez l’année au modèle.");
  });

  it("never holds back « Jamais » and « Globale »", () => {
    expect(resetNeeds("never", [])).toBeUndefined();
    expect(scopeNeeds("global", [])).toBeUndefined();
  });
});

describe("the errors of a preview", () => {
  it("keeps the server's order per field, with a fallback for an unknown key", () => {
    const preview = refused(
      ["pattern", "numbering.pattern.unknown_token"],
      ["reset", "numbering.reset.requires_year"],
      ["pattern", "numbering.pattern.brand_new"],
    );
    expect(fieldErrors(preview, "pattern")).toEqual([
      "Un élément entre accolades n’est pas reconnu. Remplacez-le à l’aide des boutons.",
      "Certaines informations ne sont pas valides.",
    ]);
    expect(fieldErrors(preview, "scope")).toEqual([]);
  });

  it("blocks for the scheme, not for the sample", () => {
    expect(isSchemeValid(refused(["scope", "numbering.scope.requires_area"]))).toBe(false);
    expect(isSchemeValid(refused(["practice_area_id", "numbering.area_code_missing"]))).toBe(true);
    expect(isSchemeValid(refused(["client.short_code", "numbering.client_short_code_missing"]))).toBe(true);
  });
});

describe("viewOf", () => {
  const view = (preview: NumberingPreview, patch = {}) =>
    viewOf({ kind: "answered", input: { ...input, ...patch }, preview }, seedAreas());

  it("shows the reference, and says when the client code is a sample", () => {
    const preview = { reference: "FAM001", next_value: 1, errors: [] };
    expect(view(preview)).toEqual({ kind: "reference", reference: "FAM001", clientSample: false });
    expect(view(preview, { client_short_code: "DUPONT" })).toMatchObject({ clientSample: true });
  });

  it("warns about the area asked for, or about having none", () => {
    const id = seedAreas().find(({ code }) => !code)?.id;
    expect(view(refused(["practice_area_id", "numbering.area_code_missing"]), { practice_area_id: id })).toEqual({
      kind: "area",
      message: "Le domaine «\u00a0Droit social\u00a0» n’a pas de code. Ses dossiers ne pourront pas être numérotés.",
    });
    expect(view(refused(["practice_area_id", "numbering.area_required"]))).toEqual({
      kind: "area",
      message: "Aucun domaine d’activité n’est actif.",
    });
  });
});
