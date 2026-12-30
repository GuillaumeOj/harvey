/** The plain fields of a company, for `useFieldAutosave`. */
import type { QueryClient } from "@tanstack/react-query";
import type { FieldAutosaveConfig, FieldDefinitions } from "./autosave/fieldAutosave";
import { ChangedElsewhere } from "./errors";
import type { Company } from "./keys";
import { writeRecord } from "./writes";

export const COMPANY_FIELDS = ["name", "legal_form", "siren", "siret", "vat_number", "website"] as const;

export type CompanyField = (typeof COMPANY_FIELDS)[number];

/** Checked together by the server, so saved together. */
const IDENTIFIERS: readonly CompanyField[] = ["siren", "siret", "vat_number"];

/** Groups of digits, joined by no-break spaces so a number never wraps. */
const group = (text: string, sizes: readonly number[]): string => {
  let at = 0;
  const parts = sizes.map((size) => {
    const part = text.slice(at, at + size);
    at += size;
    return part;
  });
  return parts.join("\u00a0");
};

function normalize(field: CompanyField, text: string): string {
  if (IDENTIFIERS.includes(field)) {
    const compact = text.replace(/\s/gu, "");
    return field === "vat_number" ? compact.toUpperCase() : compact;
  }
  const trimmed = text.trim();
  // A website typed without a scheme gets `https://` (decision 19); another scheme is left for the server to refuse.
  if (field !== "website" || trimmed === "" || /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export const companyFields: FieldDefinitions<Company, CompanyField> = {
  groups: [["name"], ["legal_form"], IDENTIFIERS, ["website"]],
  // A half-typed address is accepted by the server.
  onBlurOnly: ["website"],
  stored: (company, field) => company[field] ?? "",
  normalize,
  display: (field, value) => {
    if (field === "siren" && /^\d{9}$/.test(value)) return group(value, [3, 3, 3]);
    if (field === "siret" && /^\d{14}$/.test(value)) return group(value, [3, 3, 3, 5]);
    if (field === "vat_number" && /^FR\d{11}$/.test(value)) return group(value, [4, 3, 3, 3]);
    return value;
  },
};

export function saveCompanyFields(client: QueryClient, id: string): FieldAutosaveConfig<Company, CompanyField>["save"] {
  return (values, guard) =>
    writeRecord(client, { entity: "company", id }, (current) => {
      const changed = guard(current);
      if (changed.length > 0) throw new ChangedElsewhere(changed);
      // `""` clears a text.
      return { ...values };
    });
}
