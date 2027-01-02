/** The header fields of a matter, for `useFieldAutosave`; named as the server names them. */
import type { QueryClient } from "@tanstack/react-query";
import type { MatterPatch_Deserialize } from "@/bindings";
import { type MessageKey, t } from "@/i18n";
import { appErrorOf } from "@/lib/errors";
import type { FieldAutosaveConfig, FieldDefinitions } from "../contacts/autosave/fieldAutosave";
import { dateText, dateValue, isBadDate } from "../contacts/dateText";
import type { Matter } from "../contacts/keys";
import { saveFields } from "../contacts/saveFields";
import { matterRef } from "./writes";

export const TITLE_MAX_LENGTH = 200;
export const REFERENCE_MAX_LENGTH = 200;

/** A creation or a change refused because another matter has the reference. */
export const isReferenceTaken = (error: unknown): boolean => {
  const refused = appErrorOf(error);
  return refused?.kind === "conflict" && refused.key === "matter.reference_taken";
};

export const MATTER_FIELD_LABELS = {
  title: "matters.column.title",
  status_id: "clients.field.status",
  practice_area_id: "clients.column.area",
  opened_date: "matters.column.opened",
} as const satisfies Record<string, MessageKey>;

export type MatterField = keyof typeof MATTER_FIELD_LABELS;

const STORED: Record<MatterField, (matter: Matter) => string | undefined> = {
  title: (matter) => matter.title,
  status_id: (matter) => matter.status.id,
  practice_area_id: (matter) => matter.practice_area?.id,
  opened_date: (matter) => matter.opened_date,
};

export const matterFields: FieldDefinitions<Matter, MatterField> = {
  groups: (Object.keys(MATTER_FIELD_LABELS) as MatterField[]).map((field) => [field]),
  // A half-typed title would show in every list; leaving the page still saves it.
  onBlurOnly: ["title", "opened_date"],
  stored: (matter, field) => STORED[field](matter) ?? "",
  normalize: (field, text) => (field === "opened_date" ? dateValue(text) : text.trim()),
  display: (field, value) => (field === "opened_date" ? dateText(value) : value),
  check: (field, text) => {
    const empty = text.trim() === "";
    if (field === "title" && empty) return t("validation.matter.title_required");
    if (field === "opened_date" && (empty || isBadDate(text))) return t("validation.matter.opened_date_invalid");
    return undefined;
  },
};

export function saveMatterFields(client: QueryClient, id: string): FieldAutosaveConfig<Matter, MatterField>["save"] {
  // The keys are those of the patch, and `""` clears the practice area.
  return saveFields<"matter", MatterField>(client, matterRef(id), (values): MatterPatch_Deserialize => values, [
    "status_id",
    "practice_area_id",
  ]);
}
