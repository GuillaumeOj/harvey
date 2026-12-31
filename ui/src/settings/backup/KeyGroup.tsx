import { useQueryClient } from "@tanstack/react-query";
import { CheckIcon, TriangleAlertIcon } from "lucide-react";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { commands, type RecoveryKeyImport } from "@/bindings";
import { DoneLine, ErrorLine } from "@/components/backup/lines";
import { Button } from "@/components/ui/button";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { ConfirmDialog } from "@/components/ui-kit/ConfirmDialog";
import { t } from "@/i18n";
import { useBackupCommands } from "@/lib/backup/commands";
import { backupErrorMessage } from "@/lib/backup/messages";
import { BACKUP_STATUS_KEY, type BackupStatus } from "@/lib/backup/status";
import { ICON, ICON_SLOT } from "@/lib/controlClasses";
import { appErrorOf } from "@/lib/errors";
import { useLostFocus } from "@/lib/focus";
import { asUtcInstant, formatDate } from "@/lib/format";
import { unwrap } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { useAnnounce, useMaintenanceContext } from "../context";
import { SettingGroup } from "../SettingGroup";
import { useBackup } from "./BackupProvider";
import { EnterKeyDialog } from "./EnterKeyDialog";
import { KeyDialog } from "./KeyDialog";
import { focusFirst } from "./KeyModal";
import { ROW, ROW_BUTTON } from "./StatusGroup";
import { type KeyMark, type KeyState, keyStateOf } from "./status";

export interface KeyActions {
  state: KeyState;
  dialog: "show" | "enter" | "replace" | null;
  open: (dialog: "show" | "enter" | "replace") => void;
  /** Closes this dialog, if it is still the one on screen. */
  close: (dialog: "show" | "enter" | "replace") => void;
  /** Under the text of the group: what the last command did, or why it failed. */
  message: { kind: "done" | "note" | "error"; text: string } | null;
  busy: boolean;
  saveFile: () => Promise<void>;
  replace: () => Promise<void>;
  imported: (result: RecoveryKeyImport) => void;
  confirmed: () => void;
  alreadyConfirmed: () => void;
  unavailable: () => void;
  available: () => void;
  /** The first button of the group, whatever its state. */
  buttonRef: RefObject<HTMLButtonElement | null>;
  returnFocus: () => void;
}

/** The recovery key of Réglages: its state, and what its buttons do (backup-ux.md §4.1). */
export function useKeyActions(status: BackupStatus): KeyActions {
  const client = useQueryClient();
  const { keyExport } = useBackupCommands();
  const { keyMark, setKeyMark, start } = useBackup();
  const announce = useAnnounce();
  const maintenance = useMaintenanceContext();
  const [dialog, setDialog] = useState<KeyActions["dialog"]>(null);
  const [message, setMessage] = useState<KeyActions["message"]>(null);
  const [busy, setBusy] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  const mark = (state: KeyMark["state"]) => setKeyMark({ state, attemptAt: status.last_attempt?.at ?? null });
  /** The key answers again: the next backup proves it. */
  const restored = () => {
    mark("restored");
    if (status.folder_configured) start({ afterChange: true });
  };
  const fail = (error: unknown, action?: "key_file") => {
    if (appErrorOf(error)?.kind === "maintenance") maintenance.markActive();
    else setMessage({ kind: "error", text: backupErrorMessage(error, action) });
  };

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  return {
    state: keyStateOf(status, keyMark),
    dialog,
    open: (next) => {
      const active = document.activeElement;
      // WebKit does not focus a clicked button.
      opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
      setMessage(null);
      setDialog(next);
    },
    close: (closed) => setDialog((shown) => (shown === closed ? null : shown)),
    message,
    busy,
    saveFile: () =>
      run(async () => {
        try {
          const result = await unwrap(keyExport("file"));
          if (result.kind !== "saved") return;
          setMessage({ kind: "done", text: t("backup.key.file_done") });
          announce(t("backup.key.file_done"));
        } catch (error) {
          if (appErrorOf(error)?.kind === "permission_denied") mark("unavailable");
          else fail(error, "key_file");
        }
      }),
    // Never rejects: what went wrong is told in the group, and the dialog closes.
    replace: () =>
      run(async () => {
        try {
          await unwrap(commands.backupKeyReplace());
          restored();
          setDialog("show");
        } catch (error) {
          setDialog(null);
          const app = appErrorOf(error);
          if (app?.kind === "permission_denied") return mark("refused");
          if (app?.kind === "conflict" && app.key === "backup.key_present") restored();
          fail(error);
        }
      }),
    imported: ({ active }) => {
      setDialog(null);
      announce(t("settings.backup.key.imported"));
      if (!active) setMessage({ kind: "note", text: t("settings.backup.key.imported_old") });
      restored();
    },
    confirmed: () => {
      if (keyMark?.state === "unavailable") mark("restored");
      opener.current = null;
      setDialog(null);
      announce(t("backup.key.confirmed"));
    },
    alreadyConfirmed: () => {
      opener.current = null;
      setDialog(null);
      setMessage({ kind: "error", text: t("conflict.backup.recovery_key_already_saved") });
      // The status that offered to show the key is old.
      void client.invalidateQueries({ queryKey: BACKUP_STATUS_KEY });
    },
    unavailable: () => mark("unavailable"),
    // The Keychain refused, then answered.
    available: () => {
      if (keyMark?.state === "unavailable") mark("restored");
    },
    buttonRef,
    returnFocus: () => focusFirst(opener.current, buttonRef),
  };
}

const COPY = {
  unconfirmed: ["backup.status.key.title", "backup.status.key.body"],
  unavailable: ["settings.backup.key.unavailable.title", "settings.backup.key.unavailable.body"],
  refused: ["settings.backup.key.unavailable.title", "settings.backup.key.refused.body"],
} as const;

/** « Clé de secours »: whether the key is kept, and the way back when it is lost. */
export function KeyGroup({ status, keys }: { status: BackupStatus; keys: KeyActions }) {
  const maintenance = useMaintenanceContext();
  const root = useRef<HTMLDivElement>(null);
  const lostFocus = useLostFocus(root);
  const { state, buttonRef } = keys;
  const confirmedAt = state === "confirmed" ? status.recovery_key_saved_at : null;

  // Another state, other buttons: the focus stays in the group.
  useLayoutEffect(() => {
    if (lostFocus()) buttonRef.current?.focus();
  });

  const button = { disabled: maintenance.active, "aria-disabled": keys.busy || undefined };
  const secondary = cn(SECONDARY_BUTTON, ROW_BUTTON);
  const Icon = state === "confirmed" ? CheckIcon : TriangleAlertIcon;

  return (
    <SettingGroup title={t("settings.backup.key.title")} className="wrap-anywhere">
      <div ref={root} className={cn(ROW, "flex items-start gap-2 text-foreground")}>
        <span className={ICON_SLOT}>
          <Icon
            className={cn(ICON, state === "confirmed" ? "text-statut-succes" : "text-statut-attention")}
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </span>
        <div className="min-w-0 flex-1">
          {state === "confirmed" ? (
            <>
              <p className="corps-fort">
                {confirmedAt &&
                  t("settings.backup.key.confirmed.title", { date: formatDate(asUtcInstant(confirmedAt)) })}
              </p>
              <p className="corps mt-0.5">{t("settings.backup.key.confirmed.body")}</p>
            </>
          ) : (
            <>
              <p className="corps-fort">{t(COPY[state][0])}</p>
              <p className="corps mt-0.5">{t(COPY[state][1])}</p>
            </>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {/* Keyed: a focused button that changes its job must not keep the focus silently. */}
            {state === "confirmed" && (
              <Button
                key="file"
                ref={buttonRef}
                variant="outline"
                className={secondary}
                {...button}
                onClick={() => void keys.saveFile()}
              >
                {t("backup.key.file")}
              </Button>
            )}
            {state === "unconfirmed" && (
              <Button
                key="show"
                ref={buttonRef}
                variant="outline"
                className={secondary}
                {...button}
                onClick={() => keys.busy || keys.open("show")}
              >
                {t("backup.key.show")}
              </Button>
            )}
            {state === "unavailable" && (
              <>
                <Button
                  key="enter"
                  ref={buttonRef}
                  className={cn(PRIMARY_BUTTON, ROW_BUTTON)}
                  {...button}
                  onClick={() => keys.busy || keys.open("enter")}
                >
                  {t("settings.backup.key.enter")}
                </Button>
                <Button
                  key="replace"
                  variant="outline"
                  className={secondary}
                  {...button}
                  onClick={() => keys.busy || keys.open("replace")}
                >
                  {t("settings.backup.key.replace")}
                </Button>
              </>
            )}
            {state === "refused" && (
              <Button
                key="retry"
                ref={buttonRef}
                variant="outline"
                className={secondary}
                disabled={maintenance.active}
                aria-disabled={keys.busy || undefined}
                onClick={() => void keys.replace()}
              >
                {t("settings.error.retry")}
              </Button>
            )}
          </div>
          {keys.message?.kind === "error" && <ErrorLine className="mt-2">{keys.message.text}</ErrorLine>}
          {keys.message?.kind === "done" && <DoneLine className="mt-2">{keys.message.text}</DoneLine>}
          {keys.message?.kind === "note" && <p className="corps mt-2 text-muted-foreground">{keys.message.text}</p>}
        </div>
      </div>
      <KeyDialog
        open={keys.dialog === "show"}
        onClose={() => keys.close("show")}
        onConfirmed={keys.confirmed}
        onAlreadyConfirmed={keys.alreadyConfirmed}
        onUnavailable={keys.unavailable}
        onAvailable={keys.available}
        onReturnFocus={keys.returnFocus}
      />
      <EnterKeyDialog
        open={keys.dialog === "enter"}
        onClose={() => keys.close("enter")}
        onImported={keys.imported}
        onReturnFocus={keys.returnFocus}
      />
      <ConfirmDialog
        open={keys.dialog === "replace"}
        // Called after `onConfirm` too, which may have opened the key.
        onOpenChange={(open) => open || keys.close("replace")}
        title={t("settings.backup.key.replace.title")}
        consequences={<p>{t("settings.backup.key.replace.body")}</p>}
        confirmLabel={t("settings.backup.key.replace.action")}
        onConfirm={keys.replace}
        onReturnFocus={() => keys.dialog === null && keys.returnFocus()}
      />
    </SettingGroup>
  );
}
