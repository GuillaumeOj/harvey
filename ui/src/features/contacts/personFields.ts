/** The plain fields of a person, for `useFieldAutosave`. */
import type { QueryClient } from "@tanstack/react-query";
import type { PersonPatch_Deserialize } from "@/bindings";
import { t } from "@/i18n";
import { asLocalDate, formatDate, isRealDate } from "@/lib/format";
import { parseLocalDate } from "@/lib/parse";
import type { FieldAutosaveConfig, FieldDefinitions } from "./autosave/fieldAutosave";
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

/** « 04/09/1978 » → `1978-09-04`; a text that is not a date stays as it is, for `check` to refuse. */
function normalize(field: PersonField, text: string): string {
  const trimmed = text.trim();
  if (field !== "birth_date") return trimmed;
  const date = parseLocalDate(trimmed);
  return date.ok ? date.value : trimmed;
}

function display(field: PersonField, value: string): string {
  const iso = field === "birth_date" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  return iso && isRealDate(Number(iso[1]), Number(iso[2]), Number(iso[3])) ? formatDate(asLocalDate(value)) : value;
}

export const personFields: FieldDefinitions<Person, PersonField> = {
  groups: PERSON_FIELDS.map((field) => [field]),
  // A half-typed date must not be saved, nor refused while it is typed.
  onBlurOnly: ["birth_date"],
  stored: (person, field) => person[field] ?? "",
  normalize,
  display,
  check: (field, text) =>
    field === "birth_date" && text.trim() !== "" && !parseLocalDate(text).ok
      ? t("validation.person.birth_date_invalid")
      : undefined,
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
