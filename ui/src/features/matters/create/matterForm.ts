/** The form of « Nouveau dossier » (matters-ux.md §2): its values, its rules, what it sends. */
import { z } from "zod";
import type { ClientStage, ContactKind, MatterCreate_Deserialize, RefValue_Serialize } from "@/bindings";
import { localDateSchema } from "@/components/ui-kit/form/schemas";
import { todayLocalDate } from "@/lib/format";
import { type ReferenceDraft, sentReference } from "./reference";

/** A client or a prospect as the search or the page that opens the modal gives it. */
export type ClientChoice = { id: string; name: string; stage: ClientStage; kind: ContactKind };

/** Each field is named as the one the server puts its errors on. */
export const matterSchema = z.object({
  client_id: z.custom<ClientChoice | null>((value) => value !== null && value !== undefined, "form.required"),
  title: z.string().trim().min(1, "validation.matter.title_required"),
  /** `""` for none. */
  practice_area_id: z.string(),
  /** `""` until the user picks: the form shows `defaultStatus`, which the server takes too. */
  status_id: z.string(),
  opened_date: z.custom<string | null>().pipe(localDateSchema),
  reference: z.custom<ReferenceDraft>(),
});
export type MatterValues = z.input<typeof matterSchema>;

export const initialValues = (client: ClientChoice | null): MatterValues => ({
  client_id: client,
  title: "",
  practice_area_id: "",
  status_id: "",
  opened_date: todayLocalDate(),
  reference: { mode: "automatic" },
});

/** The status of a new matter (decision 10): the default of the list if it is `open`, else the first active `open` one. */
export function defaultStatus(statuses: readonly RefValue_Serialize[]): RefValue_Serialize | undefined {
  const open = statuses.filter(({ active, semantic }) => active && semantic === "open");
  return open.find((status) => status.is_default) ?? open[0];
}

/** What `matter_create` gets, the empty fields left out. */
export function matterInput(values: MatterValues & { client_id: ClientChoice }): MatterCreate_Deserialize {
  const reference = sentReference(values.reference);
  return {
    client_id: values.client_id.id,
    title: values.title.trim(),
    ...(values.practice_area_id && { practice_area_id: values.practice_area_id }),
    ...(values.status_id && { status_id: values.status_id }),
    ...(values.opened_date && { opened_date: values.opened_date }),
    ...(reference !== undefined && { reference }),
  };
}
