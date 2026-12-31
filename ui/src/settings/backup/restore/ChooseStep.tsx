import { useQueryClient } from "@tanstack/react-query";
import { CircleAlertIcon, InfoIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import type { BackupFile } from "@/bindings";
import { ErrorLine, ROW } from "@/components/backup/lines";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { SECONDARY_BUTTON, WRAPPING_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { backupErrorMessage } from "@/lib/backup/messages";
import { BACKUP_KEY, useBackupStatus } from "@/lib/backup/status";
import { formatWhenDate } from "@/lib/backup/when";
import { ICON, ICON_SLOT } from "@/lib/controlClasses";
import { appErrorOf } from "@/lib/errors";
import type { IpcError } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { useReadError } from "../../loading";
import { BackupDetails, SkeletonRows, useBackupList } from "../BackupList";
import { type ChooseStep as ChooseState, chosenFile } from "./machine";
import type { RestoreController } from "./useRestore";
import { WizardButton, WizardLayout } from "./WizardLayout";

const CARD = "rounded-(--rayon-moyen) border border-border bg-card";

function Files({
  files,
  selected,
  inert,
  onSelect,
}: {
  files: readonly BackupFile[];
  selected: string;
  inert: boolean;
  onSelect: (id: string) => void;
}) {
  const id = useId();
  return (
    <RadioGroup
      aria-label={t("settings.backup.restore.choose.list_label")}
      aria-disabled={inert || undefined}
      value={selected}
      onValueChange={(next) => inert || onSelect(next)}
      className={cn(CARD, "gap-0 divide-y divide-border")}
    >
      {files.map((file) => {
        const item = `${id}-${file.id}`;
        return (
          <label key={file.id} htmlFor={item} className={cn(ROW, "flex items-start gap-3")}>
            <span className={ICON_SLOT}>
              <RadioGroupItem
                id={item}
                value={file.id}
                aria-labelledby={`${item}-when`}
                aria-describedby={`${item}-details`}
              />
            </span>
            <div className="min-w-0 flex-1">
              <p id={`${item}-when`} className="corps-fort tabular-nums">
                {formatWhenDate(file.created_at)}
              </p>
              <div id={`${item}-details`}>
                <BackupDetails file={file} />
              </div>
            </div>
          </label>
        );
      })}
    </RadioGroup>
  );
}

function Message({ error = false, children }: { error?: boolean; children: ReactNode }) {
  const Icon = error ? CircleAlertIcon : InfoIcon;
  return (
    <div className="flex items-start gap-2">
      <span className={ICON_SLOT}>
        <Icon className={cn(ICON, "text-muted-foreground")} strokeWidth={1.5} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function readMessage({ error }: IpcError): string {
  if (error.kind === "validation" && error.key === "backup.folder_unreachable") {
    return t("settings.backup.restore.choose.unreachable");
  }
  return t(error.kind === "storage" ? "settings.error.read_storage" : "settings.error.read_internal");
}

/** The panel is refused while a restore or another panel holds the place: here, it is a panel. */
function pickMessage(error: unknown): string {
  const app = appErrorOf(error);
  return app?.kind === "conflict" && app.key === "backup.restore_in_progress"
    ? t("conflict.backup.save_panel_open")
    : app?.kind === "storage"
      ? t("error.internal")
      : backupErrorMessage(error);
}

/** The backups of the folder, or a file from anywhere (backup-ux.md §8.2). `busy`: what was chosen is being prepared. */
export function ChooseStep({
  step,
  busy,
  restore,
}: {
  step: ChooseState;
  busy: "list" | "file" | null;
  restore: RestoreController;
}) {
  const client = useQueryClient();
  const { data: status } = useBackupStatus();
  const noFolder = status?.folder_state === "not_set";
  const query = useBackupList({ enabled: !noFolder });
  const error = useReadError(query);
  const files = noFolder || error ? undefined : query.data;

  // Kept by id once it shows: a backup that comes meanwhile is not selected in its place.
  const [picked, setPicked] = useState<string | null>(null);
  const file = files?.find(({ id }) => id === picked) ?? files?.[0];
  const selected = file?.id ?? null;
  useEffect(() => {
    if (selected) setPicked(selected);
  }, [selected]);

  const picking = step.picking !== null || busy === "file";
  const inert = step.picking !== null || busy !== null;
  const proceed = () => {
    if (file && !inert) restore.choose(chosenFile(file));
  };
  const hasList = !noFolder && !error && files?.length !== 0;

  const pickButton = (look: "primary" | "secondary") => (
    <WizardButton look={look} busy={picking} inert={busy === "list"} onClick={restore.pickFile}>
      {t("settings.backup.restore.choose.file")}
    </WizardButton>
  );

  return (
    <WizardLayout
      title={t("settings.backup.restore.choose.title")}
      tall={hasList}
      onEnter={hasList ? proceed : undefined}
      start={hasList && pickButton("secondary")}
      note={step.error !== null && <ErrorLine>{pickMessage(step.error)}</ErrorLine>}
      actions={
        <>
          <WizardButton look="secondary" onClick={restore.close}>
            {t("confirm.cancel")}
          </WizardButton>
          {hasList ? (
            <WizardButton look="primary" busy={busy === "list"} inert={!file || picking} onClick={proceed}>
              {t("settings.backup.restore.continue")}
            </WizardButton>
          ) : (
            pickButton("primary")
          )}
        </>
      }
    >
      {noFolder ? (
        <Message>{t("settings.backup.restore.choose.no_folder")}</Message>
      ) : error ? (
        <Message error>
          <p>{readMessage(error)}</p>
          <Button
            variant="outline"
            className={cn(SECONDARY_BUTTON, WRAPPING_BUTTON, "mt-2")}
            aria-disabled={query.isFetching || undefined}
            onClick={() => query.isFetching || void client.invalidateQueries({ queryKey: BACKUP_KEY })}
          >
            {t("settings.error.retry")}
          </Button>
        </Message>
      ) : files?.length === 0 ? (
        <Message>{t("settings.backup.restore.choose.empty")}</Message>
      ) : (
        <>
          <p>{t("settings.backup.restore.choose.intro")}</p>
          {files && selected ? (
            <Files files={files} selected={selected} inert={inert} onSelect={setPicked} />
          ) : (
            <div className={CARD}>
              <SkeletonRows />
            </div>
          )}
        </>
      )}
    </WizardLayout>
  );
}
