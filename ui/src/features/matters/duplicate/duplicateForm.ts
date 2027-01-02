/** The form of « Dupliquer le dossier » (duplicate-ux.md §2): its values, its rules, what it sends. */
import { z } from "zod";
import type { MatterDuplicate_Deserialize } from "@/bindings";
import { t } from "@/i18n";
import type { Matter } from "../../contacts/keys";
import type { ClientChoice } from "../create/matterForm";
import type { ReferenceDraft } from "../create/reference";
import { TITLE_MAX_LENGTH } from "../matterFields";

/** Each field is named as the one the server puts its errors on. */
export const duplicateSchema = z.object({
  title: z.string().trim().min(1, "validation.matter.title_required"),
  client_id: z.custom<ClientChoice | null>((value) => value !== null && value !== undefined, "form.required"),
  /** `""` for none. */
  practice_area_id: z.string(),
  /** Never typed here: the reference block needs it. */
  reference: z.custom<ReferenceDraft>(),
  copy_parties: z.boolean(),
});
export type DuplicateValues = z.input<typeof duplicateSchema>;

const copyTitle = (title: string): string => t("matters.duplicate.copy_title", { title });

/**
 * « <title> (copie) », its start cut so that it fits the field, which counts UTF-16 units (the server, which counts code
 * points, then takes it too). `cut`: whether anything was left out.
 */
export function duplicateTitle(source: string): { title: string; cut: boolean } {
  const full = copyTitle(source);
  if (full.length <= TITLE_MAX_LENGTH) return { title: full, cut: false };
  const room = TITLE_MAX_LENGTH - copyTitle("…").length;
  // No half of a surrogate pair, no space before « … ».
  const head = source
    .slice(0, room)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
  return { title: copyTitle(`${head}…`), cut: true };
}

/** What the page's matter prefills: not an archived client, nor a deactivated area. */
export function duplicateValues({ title, client, practice_area }: Matter): DuplicateValues {
  const { id, display_name, stage, kind, archived_at } = client;
  return {
    title: duplicateTitle(title).title,
    client_id: archived_at === null ? { id, name: display_name, stage, kind } : null,
    practice_area_id: practice_area?.active ? practice_area.id : "",
    reference: { mode: "automatic" },
    copy_parties: true,
  };
}

/** What `matter_duplicate` gets. */
export function duplicateInput(values: DuplicateValues & { client_id: ClientChoice }): MatterDuplicate_Deserialize {
  return {
    title: values.title.trim(),
    client_id: values.client_id.id,
    ...(values.practice_area_id && { practice_area_id: values.practice_area_id }),
    copy_parties: values.copy_parties,
  };
}
