import { describe, expect, it } from "vitest";
import { catalogs } from "@/i18n";
import { formatAppError, keyMessage } from "@/lib/errors";

/** Every error key of the contracts of #70, #71 and #74; the `rich_text.*` ones are tested with the contacts. */
const VALIDATION = [
  // #74
  "matter.archived",
  "matter.client_archived",
  "matter.client_immutable",
  "matter.title_required",
  "matter.too_long",
  "matter.reference_required",
  "matter.opened_date_invalid",
  "matter.limit_invalid",
  "ref.wrong_list",
  "ref.inactive",
  "numbering.area_code_missing",
  "numbering.client_short_code_missing",
  "party.owner_required",
  "party.free_name_required",
  "party.too_long",
];

const CONFLICT = [
  "matter.reference_taken",
  "party.duplicate",
  // Raised by `explainPartyMissing`.
  "party.deleted_elsewhere",
];

describe("error messages of matters", () => {
  it.each(VALIDATION)("has a French message for validation %s", (key) => {
    expect(keyMessage("validation", key)).toBeTruthy();
  });

  it.each(CONFLICT)("has a French message for conflict %s", (key) => {
    expect(keyMessage("conflict", key)).toBeTruthy();
    expect(formatAppError({ kind: "conflict", key })).toBe(keyMessage("conflict", key));
  });

  it("says that a reference is taken", () => {
    expect(keyMessage("conflict", "matter.reference_taken")).toBe("Cette référence est déjà utilisée.");
  });

  // Decision 33.
  it.each(["person", "company", "client"] as const)("gives a matter as an example of what holds a %s", (entity) => {
    expect(catalogs.fr[`conflict.${entity}.has_linked_data`]).toContain("un dossier");
  });
});
