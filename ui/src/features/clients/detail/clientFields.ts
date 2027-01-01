/** The follow-up fields of a client or a prospect, for `useFieldAutosave`; named as the server names them. */
import type { QueryClient } from "@tanstack/react-query";
import type { ClientPatch_Deserialize } from "@/bindings";
import { type MessageKey, t } from "@/i18n";
import type { FieldAutosaveConfig, FieldDefinitions } from "../../contacts/autosave/fieldAutosave";
import { dateText, dateValue, isBadDate } from "../../contacts/dateText";
import type { Client } from "../../contacts/keys";
import { saveFields } from "../../contacts/saveFields";
import { clientRef, explainMissing } from "../writes";

export const CLIENT_FIELD_LABELS = {
  prospect_status_id: "clients.field.status",
  client_status_id: "clients.field.status",
  lost_reason: "clients.field.lost_reason",
  expected_area_id: "clients.field.area",
  source_id: "clients.field.source",
  first_contact_date: "clients.field.first_contact",
  short_code: "clients.field.short_code",
} as const satisfies Record<string, MessageKey>;

export type ClientField = keyof typeof CLIENT_FIELD_LABELS;

const STORED: Record<ClientField, (client: Client) => string | null | undefined> = {
  prospect_status_id: (client) => client.prospect_status?.id,
  client_status_id: (client) => client.client_status?.id,
  lost_reason: (client) => client.lost_reason,
  expected_area_id: (client) => client.expected_area?.id,
  source_id: (client) => client.source?.id,
  first_contact_date: (client) => client.first_contact_date,
  short_code: (client) => client.short_code,
};

export const clientFields: FieldDefinitions<Client, ClientField> = {
  groups: (Object.keys(CLIENT_FIELD_LABELS) as ClientField[]).map((field) => [field]),
  onBlurOnly: ["lost_reason", "first_contact_date", "short_code"],
  stored: (client, field) => STORED[field](client) ?? "",
  normalize: (field, text) => {
    if (field === "first_contact_date") return dateValue(text);
    return field === "short_code" ? text.trim().toUpperCase() : text.trim();
  },
  display: (field, value) => (field === "first_contact_date" ? dateText(value) : value),
  check: (field, text) => {
    if (field === "first_contact_date" && isBadDate(text)) return t("validation.client.first_contact_date_invalid");
    if (field === "lost_reason" && text.trim() === "") return t("validation.prospect.lost_reason_required");
    return undefined;
  },
};

/** The fields whose value is one of a reference list. */
const REFERENCES = ["prospect_status_id", "client_status_id", "expected_area_id", "source_id"] as const;

export function saveClientFields(client: QueryClient, id: string): FieldAutosaveConfig<Client, ClientField>["save"] {
  // The keys are those of the patch, and `""` clears.
  const save = saveFields<"client", ClientField>(client, clientRef(id), (values) => values as ClientPatch_Deserialize);
  return (values, guard) =>
    save(values, guard).catch(async (error) => {
      const chosen = REFERENCES.find((field) => values[field]);
      throw chosen ? await explainMissing(client, id, chosen, error) : error;
    });
}
