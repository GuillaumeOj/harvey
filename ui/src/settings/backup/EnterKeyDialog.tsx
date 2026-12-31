import { useRef, useState } from "react";
import { commands, type RecoveryKeyImport } from "@/bindings";
import { Button } from "@/components/ui/button";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { backupErrorMessage } from "@/lib/backup/messages";
import { unwrap } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { KeyField } from "./KeyField";
import { FOOTER_BUTTON, KeyModal, KeyModalLayout } from "./KeyModal";

function Content({
  busy,
  setBusy,
  onClose,
  onImported,
}: {
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onClose: () => void;
  onImported: (result: RecoveryKeyImport) => void;
}) {
  // The key lives here only: not in a form, a query or a mutation, whose state would outlive the dialog.
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const refuse = (message: string) => {
    setError(message);
    field.current?.focus();
  };

  const submit = async () => {
    if (busy) return;
    if (text.trim() === "") return refuse(t("form.required"));
    setBusy(true);
    setError(null);
    try {
      onImported(await unwrap(commands.backupRecoveryKeyImport(text)));
    } catch (reason) {
      refuse(backupErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyModalLayout
      title={t("settings.backup.restore.key.title")}
      footer={
        <>
          <Button
            variant="outline"
            className={cn(SECONDARY_BUTTON, FOOTER_BUTTON)}
            aria-disabled={busy || undefined}
            onClick={() => busy || onClose()}
          >
            {t("confirm.cancel")}
          </Button>
          <Button
            className={cn(PRIMARY_BUTTON, FOOTER_BUTTON, "aria-disabled:opacity-50")}
            aria-disabled={busy || undefined}
            aria-busy={busy || undefined}
            onClick={() => void submit()}
          >
            {t("settings.backup.restore.continue")}
          </Button>
        </>
      }
    >
      <KeyField
        ref={field}
        text={text}
        error={error}
        busy={busy}
        onChange={(next) => {
          setText(next);
          setError(null);
        }}
        onSubmit={() => void submit()}
      />
    </KeyModalLayout>
  );
}

/** « Saisir ma clé… » (backup-ux.md §4.1): gives this Mac its key back, or a key that opens older backups. */
export function EnterKeyDialog({
  open,
  onClose,
  onImported,
  onReturnFocus,
}: {
  open: boolean;
  onClose: () => void;
  onImported: (result: RecoveryKeyImport) => void;
  onReturnFocus: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <KeyModal open={open} onClose={() => busy || onClose()} onReturnFocus={onReturnFocus}>
      <Content busy={busy} setBusy={setBusy} onClose={onClose} onImported={onImported} />
    </KeyModal>
  );
}
