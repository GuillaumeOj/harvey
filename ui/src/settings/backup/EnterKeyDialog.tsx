import { useId, useRef, useState } from "react";
import { commands, type RecoveryKeyImport } from "@/bindings";
import { ErrorLine } from "@/components/backup/lines";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { backupErrorMessage } from "@/lib/backup/messages";
import { unwrap } from "@/lib/ipc";
import { cn } from "@/lib/utils";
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
  const id = useId();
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
      <label htmlFor={id} className="corps-fort mb-1 block text-foreground">
        {t("backup.key.block_label")}
      </label>
      <Textarea
        ref={field}
        id={id}
        data-initial-focus
        rows={3}
        value={text}
        readOnly={busy}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-invalid={error !== null || undefined}
        aria-describedby={error ? `${id}-help ${id}-error` : `${id}-help`}
        className="min-h-0 resize-none font-mono read-only:border-input read-only:bg-card"
        onChange={(event) => {
          setText(event.target.value);
          setError(null);
        }}
        onKeyDown={(event) => {
          // A pasted line break stays harmless: only the key press validates.
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void submit();
        }}
      />
      <p id={`${id}-help`} className="corps mt-1 text-muted-foreground">
        {t("settings.backup.restore.key.help")}
      </p>
      {error && (
        <ErrorLine id={`${id}-error`} className="mt-2">
          {error}
        </ErrorLine>
      )}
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
