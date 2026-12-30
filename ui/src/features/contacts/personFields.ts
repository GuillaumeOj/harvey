/** The plain fields of a person, for `useFieldAutosave`. */
import type { QueryClient } from "@tanstack/react-query";
import type { PersonPatch_Deserialize } from "@/bindings";
import type { FieldAutosaveConfig, FieldDefinitions } from "./autosave/fieldAutosave";
import { ChangedElsewhere } from "./errors";
import type { Person } from "./keys";
import { writeRecord } from "./writes";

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
  stored: (person, field) => person[field] ?? "",
  normalize: (_, text) => text.trim(),
  display: (_, value) => value,
};

function patchOf(values: Partial<Record<PersonField, string>>): PersonPatch_Deserialize {
  // `""` clears a text or the birth date; the civility is cleared by `"none"`.
  return {
    ...values,
    ...(values.civility !== undefined && { civility: values.civility === "" ? "none" : values.civility }),
  } as PersonPatch_Deserialize;
}

export function savePersonFields(client: QueryClient, id: string): FieldAutosaveConfig<Person, PersonField>["save"] {
  return (values, guard) =>
    writeRecord(client, { entity: "person", id }, (current) => {
      const changed = guard(current);
      if (changed.length > 0) throw new ChangedElsewhere(changed);
      return patchOf(values);
    });
}
