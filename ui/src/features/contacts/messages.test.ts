import { describe, expect, it } from "vitest";
import { catalogs } from "@/i18n";
import { formatAppError, keyMessage } from "@/lib/errors";

/** Every error key of the contracts of #54, #55 and #56 (with the `rich_text.*` and `ref.*` they pass through). */
const VALIDATION = [
  "person.last_name_required",
  "person.too_long",
  "person.birth_date_invalid",
  "person.birth_date_future",
  "person.limit_invalid",
  "contact_point.too_many",
  "contact_point.duplicate_id",
  "contact_point.too_long",
  "contact_point.value_required",
  "contact_point.email_invalid",
  "contact_point.phone_invalid",
  "contact_point.address_required",
  "contact_point.country_invalid",
  "contact_point.multiple_primary",
  "company.name_required",
  "company.too_long",
  "company.siren_invalid",
  "company.siret_invalid",
  "company.siret_siren_mismatch",
  "company.vat_number_invalid",
  "company.vat_siren_mismatch",
  "company.website_invalid",
  "company.limit_invalid",
  "affiliation.date_invalid",
  "affiliation.end_before_start",
  "ref.wrong_list",
  "ref.inactive",
  "rich_text.invalid_json",
  "rich_text.too_large",
  "rich_text.too_deep",
  "rich_text.unsupported_block",
  "rich_text.unsupported_inline",
  "rich_text.invalid_block_id",
  "rich_text.invalid_heading_level",
  "rich_text.invalid_props",
  "rich_text.invalid_table",
  "rich_text.table_too_large",
  "rich_text.invalid_mention",
  "rich_text.invalid_date",
];

const CONFLICT = [
  "person.has_linked_data",
  "company.has_linked_data",
  "affiliation.duplicate",
  "affiliation.overlap",
  "ref.in_use",
];

describe("error messages", () => {
  it.each(VALIDATION)("has a French message for validation %s", (key) => {
    expect(keyMessage("validation", key)).toBeTruthy();
  });

  it.each(CONFLICT)("has a French message for conflict %s", (key) => {
    expect(keyMessage("conflict", key)).toBeTruthy();
    expect(formatAppError({ kind: "conflict", key })).toBe(keyMessage("conflict", key));
  });

  // A stale write has no text of its own: the kind's one (ux §12.9).
  it("shows a stale write as a conflict", () => {
    expect(formatAppError({ kind: "conflict", key: "conflict.stale" })).toBe(catalogs.fr["error.conflict"]);
  });
});
