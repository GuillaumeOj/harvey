/** The plain fields of a company, for `useFieldAutosave`. */
import type { QueryClient } from "@tanstack/react-query";
import { compactIdentifier, formatIdentifier } from "@/lib/identifiers";
import type { FieldAutosaveConfig, FieldDefinitions } from "./autosave/fieldAutosave";
import type { Company } from "./keys";
import { saveFields } from "./saveFields";

export const COMPANY_FIELDS = ["name", "legal_form", "siren", "siret", "vat_number", "website"] as const;

export type CompanyField = (typeof COMPANY_FIELDS)[number];

/** Propositions of the legal-form combobox: names, not catalog strings (ux §6). */
export const LEGAL_FORMS = ["SARL", "SAS", "SASU", "SA", "SCI", "EURL", "SELARL", "SNC", "Association", "EI"];

/** Checked together by the server, so saved together. */
const IDENTIFIERS = ["siren", "siret", "vat_number"] as const satisfies readonly CompanyField[];

const isIdentifier = (field: CompanyField): field is (typeof IDENTIFIERS)[number] =>
  (IDENTIFIERS as readonly CompanyField[]).includes(field);

function normalize(field: CompanyField, text: string): string {
  if (isIdentifier(field)) return compactIdentifier(field, text);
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
  display: (field, value) => (isIdentifier(field) ? formatIdentifier(field, value) : value),
};

export function saveCompanyFields(client: QueryClient, id: string): FieldAutosaveConfig<Company, CompanyField>["save"] {
  // `""` clears a text.
  return saveFields(client, { entity: "company", id }, (values) => ({ ...values }));
}
