import { useRef } from "react";
import { ConfirmDialog } from "@/components/ui-kit/ConfirmDialog";
import { t } from "@/i18n";
import { type ConfirmReason, useExport } from "./ExportProvider";

const CONFIRM_COPY = {
  icloud: ["settings.backup.export.confirm.icloud.title", "settings.backup.export.confirm.icloud.body"],
  synced_folder: ["settings.backup.export.confirm.synced.title", "settings.backup.export.confirm.synced.body"],
} as const satisfies Record<ConfirmReason, readonly [string, string]>;

/**
 * The warning before an export to iCloud. It is shown whatever the section: the shortcuts can change it while the dialog
 * or the native panel is open, and `settings_navigate` while the panel is (a section asked for waits for the dialog).
 */
export function ExportConfirm({ focusSection }: { focusSection: () => void }) {
  const { confirm, dismissConfirm, start, buttonRef } = useExport();
  // Kept while the dialog closes, so that its text does not change under the eyes.
  const reason = useRef<ConfirmReason>("icloud");
  if (confirm) reason.current = confirm;
  const [titleKey, bodyKey] = CONFIRM_COPY[reason.current];

  return (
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
      // « Exporter… », or the selected section of the list when another section is shown or maintenance disables it.
      onReturnFocus={() => {
        const button = buttonRef.current;
        if (button && !button.disabled) button.focus();
        else focusSection();
      }}
    />
  );
}
