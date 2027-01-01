import { KeyFlowBody } from "@/components/backup/KeyFlowBody";
import { useKeyFlow } from "@/components/backup/useKeyFlow";
import { Button } from "@/components/ui/button";
import { useAnnounce } from "@/components/ui-kit/announce";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { useBackupCommands } from "@/lib/backup/commands";
import { cn } from "@/lib/utils";
import { FOOTER_BUTTON, KeyModal, KeyModalLayout } from "./KeyModal";

interface Outcomes {
  onClose: () => void;
  onConfirmed: () => void;
  /** Confirmed before, in the other window. */
  onAlreadyConfirmed: () => void;
  onUnavailable: () => void;
  onAvailable: () => void;
}

function Content({ onClose, onConfirmed, onAlreadyConfirmed, onUnavailable, onAvailable }: Outcomes) {
  const announce = useAnnounce();
  const flow = useKeyFlow({ commands: useBackupCommands(), announce, onAlreadyConfirmed, onUnavailable, onAvailable });
  const unreadable = flow.phase.kind === "unreadable";
  const loading = flow.phase.kind === "loading";
  const confirm = async () => {
    if (await flow.confirm()) onConfirmed();
  };
  return (
    <KeyModalLayout
      title={t("backup.key.title")}
      titleFocus
      footer={
        <>
          <Button variant="outline" className={cn(SECONDARY_BUTTON, FOOTER_BUTTON)} onClick={onClose}>
            {t(unreadable ? "a11y.close" : "backup.key.later")}
          </Button>
          {!unreadable && (
            <Button
              className={cn(PRIMARY_BUTTON, FOOTER_BUTTON, "aria-disabled:opacity-50")}
              aria-disabled={loading || flow.busy === "confirm" || undefined}
              aria-busy={flow.busy === "confirm" || undefined}
              onClick={() => void confirm()}
            >
              {t("backup.key.confirm")}
            </Button>
          )}
        </>
      }
    >
      <KeyFlowBody flow={flow} />
    </KeyModalLayout>
  );
}

/** The recovery key flow in a dialog of Réglages (backup-ux.md §4.2). */
export function KeyDialog({
  open,
  onReturnFocus,
  ...outcomes
}: Outcomes & { open: boolean; onReturnFocus: () => void }) {
  return (
    <KeyModal open={open} onClose={outcomes.onClose} onReturnFocus={onReturnFocus}>
      <Content {...outcomes} />
    </KeyModal>
  );
}
