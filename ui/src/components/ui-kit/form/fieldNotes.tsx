import { t } from "@/i18n";
import { ConflictNotice } from "./ConflictNotice";
import { HeldNote } from "./HeldNote";

/** Why a field keeps a value that is not saved: held after a failed group save or by maintenance, or a conflict. */
export type FieldNote = "held" | "maintenance" | "conflict";

/** The `notes` of the `Field` of an autosaved field (general-ux.md §6). `onRetry` saves the typed value again. */
export function fieldNotes(
  note: FieldNote,
  id: string,
  { disabled, onRetry }: { disabled: boolean; onRetry: () => void },
) {
  return {
    ids: [id],
    content:
      note === "conflict" ? (
        <ConflictNotice
          id={id}
          message={t("error.conflict")}
          held={t("firm.conflict.held")}
          retryLabel={t("firm.conflict.retry")}
          disabled={disabled}
          onRetry={onRetry}
        />
      ) : (
        <HeldNote id={id}>{t(note === "maintenance" ? "firm.held.maintenance" : "firm.held")}</HeldNote>
      ),
  };
}
