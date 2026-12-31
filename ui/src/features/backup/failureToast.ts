import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { openSettings } from "@/app/settingsWindow";
import { toast } from "@/components/ui-kit";
import { t } from "@/i18n";
import { useBackupCommands } from "@/lib/backup/commands";
import { failureCause } from "@/lib/backup/messages";
import { BACKUP_STATUS_KEY, type BackupStatus } from "@/lib/backup/status";
import { events, listenWhileActive, unwrap } from "@/lib/ipc";

/**
 * « La sauvegarde a échoué. » (#66 spec decision 7), unless the strip says what is wrong: the status is read after the
 * failure, by a call of its own, since the shared query may be answering a question asked before it.
 */
export function useBackupFailureToast(): void {
  const client = useQueryClient();
  const { status } = useBackupCommands();
  useEffect(() => {
    let active = true;
    const off = listenWhileActive(events.backupFinished, "backup_finished", async ({ outcome }) => {
      if (outcome.kind !== "failed") return;
      // Not readable: what the strip shows is what was last known.
      const fresh = await unwrap(status()).catch(() => client.getQueryData<BackupStatus>(BACKUP_STATUS_KEY));
      if (!active || (fresh && fresh.alert !== null)) return;
      toast.error(t("backup.toast.failed", { cause: failureCause(outcome.key) }), {
        action: { label: t("backup.toast.details"), onAction: () => openSettings("backup") },
      });
    });
    return () => {
      active = false;
      off();
    };
  }, [client, status]);
}
