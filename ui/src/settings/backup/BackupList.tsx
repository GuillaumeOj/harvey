import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, CloudDownloadIcon, CloudIcon } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import type { BackupFile } from "@/bindings";
import { ROW, ROW_BUTTON, SMALL } from "@/components/backup/lines";
import { Button } from "@/components/ui/button";
import { SECONDARY_BUTTON, TEXT_BUTTON, WRAPPING_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { BACKUP_KEY } from "@/lib/backup/status";
import { formatWhenDate } from "@/lib/backup/when";
import { ICON_14 } from "@/lib/controlClasses";
import { useLostFocus } from "@/lib/focus";
import { formatFileSize, formatInteger } from "@/lib/format";
import { commands, type IpcError, unwrap } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { useMaintenanceContext } from "../context";
import { useReadError } from "../loading";
import { SettingGroup } from "../SettingGroup";
import { useBackup } from "./BackupProvider";
import { ReadErrorRow } from "./ReadErrorRow";
import { visibleStep } from "./restore/machine";

const BACKUP_LIST_KEY = ["backup", "list"] as const;

/** The section shows the newest ones; the restore wizard lists them all. */
const SHOWN = 5;

/** `backup_list`, newest first. Refreshed with the status, by the same events (`useBackupRefresh`). */
export function useBackupList({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery<BackupFile[], IpcError>({
    enabled,
    queryKey: BACKUP_LIST_KEY,
    queryFn: () => unwrap(commands.backupList()),
  });
}

/** « 12,4 Mo · Vérifiée · Dans iCloud, à télécharger »: a « · » ends the item before it, so that no line starts with one. */
export function BackupDetails({ file }: { file: BackupFile }) {
  const items: { key: string; icon?: ReactNode; text: string }[] = [
    { key: "size", text: formatFileSize(file.size) },
    file.verified
      ? {
          key: "verified",
          icon: <CheckIcon className={cn(ICON_14, "text-statut-succes")} strokeWidth={1.5} aria-hidden="true" />,
          text: t("settings.backup.list.verified"),
        }
      : { key: "verified", text: t("settings.backup.list.unverified") },
  ];
  if (file.download !== "local") {
    const Icon = file.download === "evicted" ? CloudIcon : CloudDownloadIcon;
    items.push({
      key: "download",
      icon: <Icon className={ICON_14} strokeWidth={1.5} aria-hidden="true" />,
      text: t(`settings.backup.list.${file.download}`),
    });
  }
  return (
    <p className={cn(SMALL, "mt-0.5 flex flex-wrap gap-x-1 text-muted-foreground")}>
      {items.map((item, index) => (
        <span key={item.key} className="inline-flex items-start gap-1">
          {item.icon && <span className="mt-px">{item.icon}</span>}
          <span>
            {item.text}
            {index < items.length - 1 && " ·"}
          </span>
        </span>
      ))}
    </p>
  );
}

export function SkeletonRows() {
  return (
    <div aria-busy="true" className="divide-y divide-border">
      <span className="sr-only">{t("settings.a11y.loading")}</span>
      {[0, 1, 2].map((row) => (
        <div key={row} aria-hidden="true" className={cn(ROW, "space-y-2 motion-safe:animate-pulse")}>
          <div className="h-[0.8125rem] w-[8.75rem] max-w-full rounded bg-surface-separateur" />
          <div className="h-[0.625rem] w-[13rem] max-w-full rounded bg-surface-separateur" />
        </div>
      ))}
    </div>
  );
}

/** « Sauvegardes »: the newest backups of the folder. Its errors are its own: the rest of the section still works. */
export function BackupList() {
  const client = useQueryClient();
  const { openRestore, restore } = useBackup();
  const maintenance = useMaintenanceContext();
  const query = useBackupList();
  const title = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const lostFocus = useLostFocus(root);
  const error = useReadError(query);
  const files = query.data;

  // A restore from a row opens the wizard only if it lasts: until then, the row says it is busy.
  const { state } = restore;
  const opening = state.name === "prepare" && visibleStep(state) === null ? state.chosen.source : null;

  // The focused backup was deleted.
  useLayoutEffect(() => {
    if (lostFocus()) title.current?.focus();
  });

  return (
    <SettingGroup title={t("settings.backup.list.title")} titleRef={title} className="wrap-anywhere">
      <div ref={root} className="divide-y divide-border">
        {error ? (
          <ReadErrorRow
            error={error}
            retrying={query.isFetching}
            // The folder may be back: the status says so too.
            onRetry={() => void client.invalidateQueries({ queryKey: BACKUP_KEY })}
          />
        ) : !files ? (
          <SkeletonRows />
        ) : files.length === 0 ? (
          <p className={cn(ROW, "corps text-foreground")}>{t("settings.backup.list.empty")}</p>
        ) : (
          <>
            <ul className="divide-y divide-border">
              {files.slice(0, SHOWN).map((file) => {
                const when = formatWhenDate(file.created_at);
                const busy = opening?.kind === "listed" && opening.id === file.id;
                return (
                  <li key={file.id} className={cn(ROW, "flex flex-wrap items-center gap-x-4 gap-y-2")}>
                    <div className="min-w-0 flex-1 @max-[18rem]:basis-full">
                      <p className="corps-fort text-foreground tabular-nums">{when}</p>
                      <BackupDetails file={file} />
                    </div>
                    <Button
                      variant="outline"
                      className={cn(SECONDARY_BUTTON, ROW_BUTTON)}
                      disabled={maintenance.active}
                      aria-disabled={busy || undefined}
                      aria-busy={busy || undefined}
                      aria-label={t("settings.backup.restore.open_label", { when })}
                      onClick={(event) => openRestore(event.currentTarget, file)}
                    >
                      {t("settings.backup.restore.open")}
                    </Button>
                  </li>
                );
              })}
            </ul>
            {files.length > SHOWN && (
              <div className={ROW}>
                <button
                  type="button"
                  className={cn(TEXT_BUTTON, WRAPPING_BUTTON, "-ml-1 min-h-0 py-0 text-left disabled:opacity-50")}
                  disabled={maintenance.active}
                  onClick={(event) => openRestore(event.currentTarget)}
                >
                  {t("settings.backup.list.all", { count: formatInteger(files.length) })}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </SettingGroup>
  );
}
