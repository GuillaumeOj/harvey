import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast, toastUndo } from "@/components/ui-kit";
import { t } from "@/i18n";
import { formatAppError } from "@/lib/errors";
import { putBackContactPoint, removeContactPoint } from "../../contactPoints";
import type { ContactEntity, RecordRef } from "../../keys";

type RemovedMessage = "contacts.point.removed" | "contacts.head_office.removed";

/** Removes a point at once, with « Annuler »; `then` runs once it is gone. */
export function useRemovePoint({ entity, id: recordId }: RecordRef) {
  const client = useQueryClient();
  return useCallback(
    (id: string, then: () => void, message: RemovedMessage = "contacts.point.removed") => {
      const ref: RecordRef<ContactEntity> = { entity, id: recordId };
      removeContactPoint(client, ref, id).then(
        (removed) => {
          then();
          // `null`: it was deleted elsewhere, and is not this window's to put back.
          if (!removed) return;
          toastUndo({
            message: t(message),
            undoneMessage: t("contacts.point.undone"),
            onUndo: () => putBackContactPoint(client, ref, removed),
          });
        },
        (error) => void toast.error(formatAppError(error)),
      );
    },
    [client, entity, recordId],
  );
}
