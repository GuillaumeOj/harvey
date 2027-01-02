/**
 * « Archiver » on a client or a prospect (matters-ux.md §12): at once without an open matter, else a dialog that offers to
 * archive them too. « Annuler » of the toast restores what was archived.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ClientStage } from "@/bindings";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { ConfirmDialog, toastError, toastUndo } from "@/components/ui-kit";
import { t, tn } from "@/i18n";
import type { Client } from "../../contacts/keys";
import { detailKey } from "../../contacts/keys";
import { fetchMatterCount } from "../../matters/queries";
import { archiveClient, clientRef, restoreClient } from "../writes";

interface ClientArchiveProps {
  stage: ClientStage;
  id: string;
  name: string;
  archived: boolean;
  onReturnFocus: () => void;
}

export function useClientArchive({ stage, id, name, archived, onReturnFocus }: ClientArchiveProps) {
  const client = useQueryClient();
  /** `count`: the open matters it asks about, kept while it closes, so its words do not change on the way out. */
  const [shown, setShown] = useState({ open: false, count: 0 });
  const [checked, setChecked] = useState(false);
  const asking = useRef(false);
  const reading = useRef(false);
  const checkboxId = useId();
  const helpId = useId();

  /** Opens the dialog on `count` open matters; without one, closes it. */
  const show = useCallback((count?: number) => {
    asking.current = count !== undefined;
    setShown((last) => (count === undefined ? { ...last, open: false } : { open: true, count }));
  }, []);
  // Archived elsewhere: there is nothing left to ask.
  useEffect(() => {
    if (archived) show();
  }, [archived, show]);
  /** As the cache has it now, which may be ahead of this render. */
  const isArchived = () => client.getQueryData<Client>(detailKey(clientRef(id)))?.archived_at != null;

  const run = async (withMatters: boolean) => {
    const { matter_ids } = await archiveClient(client, id, withMatters);
    const matters = matter_ids.length;
    toastUndo({
      message: matters ? tn(`clients.archived_with.${stage}`, matters) : t(`clients.archived.${stage}`),
      undoneMessage: matters ? tn(`clients.unarchived_with.${stage}`, matters) : t("contacts.archive.undone"),
      onUndo: async () => void (await restoreClient(client, id, matter_ids)),
    });
  };

  /** Rejects when the client could not be archived; a count that cannot be read is said here, and nothing is done. */
  const request = async () => {
    if (reading.current || isArchived()) return;
    reading.current = true;
    try {
      let open: number;
      try {
        open = await fetchMatterCount(client, { clientId: id, semantics: ["open"] });
      } catch (error) {
        toastError(error);
        return;
      }
      if (isArchived()) return;
      if (open === 0) return await run(false);
      setChecked(false);
      show(open);
    } finally {
      reading.current = false;
    }
  };

  const dialog = (
    <ConfirmDialog
      open={shown.open && !archived}
      onOpenChange={(open) => !open && show()}
      tone="neutral"
      title={t(`clients.archive.title.${stage}`)}
      consequences={<p>{t("clients.archive.text", { name })}</p>}
      extra={(busy) => (
        <div className="flex items-start gap-2">
          <Checkbox
            id={checkboxId}
            className="mt-0.5"
            checked={checked}
            aria-disabled={busy || undefined}
            aria-describedby={helpId}
            onCheckedChange={(next) => !busy && setChecked(next === true)}
          />
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={checkboxId} className="corps">
              {tn("clients.archive.matters", shown.count)}
            </Label>
            <p id={helpId} className="corps text-muted-foreground">
              {t("clients.archive.matters_help")}
            </p>
          </div>
        </div>
      )}
      confirmLabel={t("contacts.action.archive")}
      onConfirm={() => run(checked)}
      onReturnFocus={onReturnFocus}
    />
  );

  return { request, dialog, asking: () => asking.current };
}
