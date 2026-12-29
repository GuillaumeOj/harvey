import { LockOpenIcon } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/radio-group";
import { PRIMARY_BUTTON, WRAPPING_BUTTON } from "@/components/ui-kit/buttons";
import { ConfirmDialog } from "@/components/ui-kit/ConfirmDialog";
import { RadioOptions } from "@/components/ui-kit/form/RadioGroupField";
import { t } from "@/i18n";
import type { ExportFormat } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { useMaintenanceContext } from "../context";
import { SettingGroup } from "../SettingGroup";
import { type ConfirmReason, useExport } from "./ExportProvider";
import { ICON_SLOT, ResultArea } from "./ResultArea";

const ROW = "px-4 py-(--reglages-ligne-padding-y)";

const CONFIRM_COPY = {
  icloud: ["settings.backup.export.confirm.icloud.title", "settings.backup.export.confirm.icloud.body"],
  synced_folder: ["settings.backup.export.confirm.synced.title", "settings.backup.export.confirm.synced.body"],
} as const satisfies Record<ConfirmReason, readonly [string, string]>;

/** « Exporter toutes les données » (FR-129): the format, the warning that exports are not encrypted, and the result. */
export function ExportBlock() {
  const { format, setFormat, running, progress, result, confirm, dismissConfirm, settled, start } = useExport();
  const maintenance = useMaintenanceContext();
  const id = useId();
  const formatId = `${id}-format`;
  const noteId = `${id}-note`;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  // Kept while the dialog closes, so that its text does not change under the eyes.
  const reason = useRef<ConfirmReason>("icloud");
  if (confirm) reason.current = confirm;
  const [titleKey, bodyKey] = CONFIRM_COPY[reason.current];

  // Only what changes while the block is shown scrolls or moves focus: coming back to the section does neither.
  const seen = useRef(settled);
  useEffect(() => {
    if (seen.current === settled) return;
    seen.current = settled;
    // WebKit does not focus a clicked button, and may not give focus back after the native panel.
    if (document.activeElement === document.body) buttonRef.current?.focus();
    resultRef.current?.scrollIntoView({ block: "nearest" });
  }, [settled]);

  const inProgress = progress !== null;
  const shown = useRef(inProgress);
  useEffect(() => {
    if (inProgress && !shown.current) resultRef.current?.scrollIntoView({ block: "nearest" });
    shown.current = inProgress;
  }, [inProgress]);

  // While a command is in flight the controls are inert, not `disabled` (which would drop focus); they dim only once
  // the progress shows, so that a short export and the open panel do not flash.
  const dimmed = inProgress && "opacity-50";

  return (
    <>
      <SettingGroup title={t("settings.backup.export.title")} className="wrap-anywhere">
        <p className={cn(ROW, "corps text-foreground")}>{t("settings.backup.export.intro")}</p>
        <div className={ROW}>
          <p id={formatId} className="corps-fort mb-2 text-foreground">
            {t("settings.backup.export.format.label")}
          </p>
          <RadioGroup
            aria-labelledby={formatId}
            aria-disabled={running || undefined}
            disabled={maintenance.active}
            value={format}
            onValueChange={(next) => !running && setFormat(next as ExportFormat)}
            className="gap-2"
          >
            <RadioOptions
              id={formatId}
              itemClassName={dimmed || undefined}
              options={(["json", "csv"] as const).map((value) => ({
                value,
                label: t(`settings.backup.export.format.${value}.label`),
                help: t(`settings.backup.export.format.${value}.help`),
              }))}
            />
          </RadioGroup>
        </div>
        <div className={cn(ROW, "flex items-start gap-2")}>
          <span className={ICON_SLOT}>
            <LockOpenIcon className="size-[1rem] text-statut-attention" strokeWidth={1.5} aria-hidden="true" />
          </span>
          <p id={noteId} className="corps min-w-0 text-foreground">
            {t("settings.backup.export.unencrypted")}
          </p>
        </div>
        <div className={cn(ROW, "flex justify-end")}>
          <Button
            ref={buttonRef}
            className={cn(PRIMARY_BUTTON, WRAPPING_BUTTON, "@max-[18rem]:w-full", dimmed)}
            disabled={maintenance.active}
            aria-disabled={running || undefined}
            aria-describedby={noteId}
            onClick={() => void start(false)}
          >
            {t("settings.backup.export.button")}
          </Button>
        </div>
        {(progress || result) && <ResultArea ref={resultRef} />}
      </SettingGroup>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && dismissConfirm()}
        title={t(titleKey)}
        consequences={
          <div className="flex flex-col gap-2">
            <p>{t(bodyKey)}</p>
            <p>{t("settings.backup.export.confirm.secrecy")}</p>
          </div>
        }
        alternative={{
          label: t("settings.backup.export.confirm.other_location"),
          onSelect: () => void start(false),
        }}
        confirmLabel={t("settings.backup.export.confirm.anyway")}
        onConfirm={() => void start(true)}
        returnFocusRef={buttonRef}
      />
    </>
  );
}
