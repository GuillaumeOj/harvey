/** The plain fields of a person, for `useFieldAutosave`. */
import type { QueryClient } from "@tanstack/react-query";
import type { PersonPatch_Deserialize } from "@/bindings";
import { t } from "@/i18n";
import type { FieldAutosaveConfig, FieldDefinitions } from "./autosave/fieldAutosave";
import { dateText, dateValue, isBadDate } from "./dateText";
import type { Person } from "./keys";
import { saveFields } from "./saveFields";

export const PERSON_FIELDS = [
  "civility",
  "first_name",
  "last_name",
  "profession",
  "birth_date",
  "birth_place",
  "nationality",
] as const;

export type PersonField = (typeof PERSON_FIELDS)[number];

export const personFields: FieldDefinitions<Person, PersonField> = {
  groups: PERSON_FIELDS.map((field) => [field]),
  // A half-typed date must not be saved, nor refused while it is typed.
  onBlurOnly: ["birth_date"],
  stored: (person, field) => person[field] ?? "",
  normalize: (field, text) => (field === "birth_date" ? dateValue(text) : text.trim()),
  display: (field, value) => (field === "birth_date" ? dateText(value) : value),
  check: (field, text) =>
    field === "birth_date" && isBadDate(text) ? t("validation.person.birth_date_invalid") : undefined,
};

function patchOf(values: Partial<Record<PersonField, string>>): PersonPatch_Deserialize {
  // `""` clears a text or the birth date; the civility is cleared by `"none"`.
  return {
    ...values,
    ...(values.civility !== undefined && { civility: values.civility === "" ? "none" : values.civility }),
  } as PersonPatch_Deserialize;
}

export function savePersonFields(client: QueryClient, id: string): FieldAutosaveConfig<Person, PersonField>["save"] {
  return saveFields(client, { entity: "person", id }, patchOf);
}
