import { useQueryClient } from "@tanstack/react-query";
import { toastError, toastUndo } from "@/components/ui-kit";
import { t } from "@/i18n";
import { putBackContactPoint, removeContactPoint } from "../../contactPoints";
import type { RecordRef } from "../../keys";

type RemovedMessage = "contacts.point.removed" | "contacts.head_office.removed";

/** Removes a point at once, with « Annuler »; `then` runs once it is gone. */
export function useRemovePoint(ref: RecordRef) {
  const client = useQueryClient();
  return (id: string, then: () => void, message: RemovedMessage = "contacts.point.removed") => {
    removeContactPoint(client, ref, id).then((removed) => {
      then();
      // `null`: it was deleted elsewhere, and is not this window's to put back.
      if (!removed) return;
      toastUndo({
        message: t(message),
        undoneMessage: t("contacts.point.undone"),
        onUndo: () => putBackContactPoint(client, ref, removed),
      });
    }, toastError);
  };
}
