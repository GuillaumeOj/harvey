import { FolderPicker } from "@/components/backup/FolderPicker";
import { useAnnounce } from "@/components/ui-kit/announce";
import { SettingGroup } from "@/components/ui-kit/SettingGroup";
import { t } from "@/i18n";
import { useBackupCommands } from "@/lib/backup/commands";
import { type BackupStatus, useBackupStatus } from "@/lib/backup/status";
import { BackupList } from "../backup/BackupList";
import { useBackup } from "../backup/BackupProvider";
import { ExportBlock } from "../backup/ExportBlock";
import { KeyGroup, useKeyActions } from "../backup/KeyGroup";
import { RetentionGroup, ScheduleGroup } from "../backup/ScheduleGroups";
import { StatusGroup } from "../backup/StatusGroup";
import { useMaintenanceContext } from "../context";
import { useReadError } from "../loading";
import { SkeletonRow } from "../SettingRow";
import { ReadError } from "./ReadError";

/** État, Dossier and Clé de secours: what `backup_status` says. */
function StatusGroups({ status, readAt }: { status: BackupStatus; readAt: number }) {
  const { pickFolder } = useBackupCommands();
  const { start } = useBackup();
  const announce = useAnnounce();
  const maintenance = useMaintenanceContext();
  const keys = useKeyActions(status);
  return (
    <>
      <StatusGroup
        status={status}
        readAt={readAt}
        keyState={keys.state}
        onShowKey={(opener) => keys.open("show", opener)}
      />
      <SettingGroup title={t("settings.backup.folder.title")} card={false} className="wrap-anywhere">
        <FolderPicker
          status={status}
          readAt={readAt}
          pickFolder={pickFolder}
          announce={announce}
          onChosen={() => start({ afterChange: true })}
          onMaintenance={maintenance.markActive}
          disabled={maintenance.active}
        />
      </SettingGroup>
      <KeyGroup status={status} keys={keys} />
    </>
  );
}

const LOADING = ["settings.backup.status.title", "settings.backup.folder.title", "settings.backup.key.title"] as const;

/**
 * Settings › Sauvegarde (#66). Each part has its own errors: an unreachable folder or a status that cannot be read
 * leaves the others working. The export (#67) is the last group.
 */
export function Backup() {
  const status = useBackupStatus();
  const error = useReadError(status);
  const { data } = status;
  return (
    <>
      {error ? (
        // Even over an older status: « sauvegardées » may not be true any more.
        <ReadError error={error} onRetry={() => void status.refetch()} />
      ) : data ? (
        <StatusGroups status={data} readAt={status.dataUpdatedAt} />
      ) : (
        LOADING.map((title) => (
          <SettingGroup key={title} title={t(title)}>
            <SkeletonRow />
          </SettingGroup>
        ))
      )}
      {data?.folder_state !== "not_set" && <BackupList />}
      <ScheduleGroup />
      <RetentionGroup />
      <ExportBlock />
    </>
  );
}
