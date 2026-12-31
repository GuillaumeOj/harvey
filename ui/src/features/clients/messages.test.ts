import { describe, expect, it } from "vitest";
import { catalogs } from "@/i18n";
import { formatAppError, keyMessage } from "@/lib/errors";

/** Every error key of the contracts of #57 and #59; those of persons and companies are tested with them. */
const VALIDATION = [
  "client.contact_required",
  "client.cannot_revert_to_prospect",
  "prospect.convert_required",
  "client.status_wrong_stage",
  "ref.wrong_list",
  "ref.inactive",
  "prospect.status_not_converted",
  "prospect.lost_reason_required",
  "client.too_long",
  "client.first_contact_date_invalid",
  "client.short_code_invalid",
  "client.country_invalid",
  "client.siren_invalid",
  "client.vat_number_invalid",
  "client.vat_siren_mismatch",
  "client.professional_requires_siren",
  "client.professional_requires_vat",
  "client.limit_invalid",
];

const CONFLICT = [
  "client.already_exists",
  "client.already_converted",
  "client.short_code_taken",
  "client.has_linked_data",
  "person.has_linked_data",
  "company.has_linked_data",
];

describe("error messages of clients", () => {
  it.each(VALIDATION)("has a French message for validation %s", (key) => {
    expect(keyMessage("validation", key)).toBeTruthy();
  });

  it.each(CONFLICT)("has a French message for conflict %s", (key) => {
    expect(keyMessage("conflict", key)).toBeTruthy();
    expect(formatAppError({ kind: "conflict", key })).toBe(keyMessage("conflict", key));
  });

  it("shows a stale write as a conflict", () => {
    expect(formatAppError({ kind: "conflict", key: "conflict.stale" })).toBe(catalogs.fr["error.conflict"]);
  });
});
