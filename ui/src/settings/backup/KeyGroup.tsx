import { useQueryClient } from "@tanstack/react-query";
import { CheckIcon, TriangleAlertIcon } from "lucide-react";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { commands, type RecoveryKeyImport } from "@/bindings";
import { DoneLine, ErrorLine, ROW, ROW_BUTTON } from "@/components/backup/lines";
import { Button } from "@/components/ui/button";
import { useAnnounce } from "@/components/ui-kit/announce";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { ConfirmDialog } from "@/components/ui-kit/ConfirmDialog";
import { SettingGroup } from "@/components/ui-kit/SettingGroup";
import { t } from "@/i18n";
import { useBackupCommands } from "@/lib/backup/commands";
import { backupErrorMessage } from "@/lib/backup/messages";
import { BACKUP_STATUS_KEY, type BackupStatus } from "@/lib/backup/status";
import { ICON, ICON_SLOT } from "@/lib/controlClasses";
import { appErrorOf } from "@/lib/errors";
import { canFocus, useLostFocus } from "@/lib/focus";
import { asUtcInstant, formatDate } from "@/lib/format";
import { unwrap } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { useMaintenanceContext } from "../context";
import { useBackup } from "./BackupProvider";
import { EnterKeyDialog } from "./EnterKeyDialog";
import { KeyDialog } from "./KeyDialog";
import { type KeyState, keyStateOf } from "./status";

type KeyDialogId = "show" | "enter" | "replace";

export interface KeyActions {
  state: KeyState;
  dialog: KeyDialogId | null;
  /** `from`: the button that gets the focus back (WebKit does not focus a clicked button). */
  open: (dialog: KeyDialogId, from: HTMLElement) => void;
  /** Closes this dialog, if it is still the one on screen. */
  close: (dialog: KeyDialogId) => void;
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
  const { keyMark, markKey, keyRestored } = useBackup();
  const announce = useAnnounce();
  const maintenance = useMaintenanceContext();
  const [dialog, setDialog] = useState<KeyActions["dialog"]>(null);
  const [message, setMessage] = useState<KeyActions["message"]>(null);
  const [busy, setBusy] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  /** The Keychain refused, then answered. */
  const available = () => {
    if (keyMark?.state === "unavailable") markKey("restored");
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
    open: (next, from) => {
      opener.current = from;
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
          if (appErrorOf(error)?.kind === "permission_denied") markKey("unavailable");
          else fail(error, "key_file");
        }
      }),
    // Never rejects: what went wrong is told in the group, and the dialog closes.
    replace: () =>
      run(async () => {
        try {
          await unwrap(commands.backupKeyReplace());
          keyRestored();
          setDialog("show");
        } catch (error) {
          setDialog(null);
          const app = appErrorOf(error);
          if (app?.kind === "permission_denied") return markKey("refused");
          if (app?.kind === "conflict" && app.key === "backup.key_present") keyRestored();
          fail(error);
        }
      }),
    imported: ({ active }) => {
      setDialog(null);
      announce(t("settings.backup.key.imported"));
      if (!active) setMessage({ kind: "note", text: t("settings.backup.key.imported_old") });
      keyRestored();
    },
    confirmed: () => {
      available();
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
    unavailable: () => markKey("unavailable"),
    available,
    buttonRef,
    returnFocus: () => {
      (canFocus(opener.current) ? opener.current : buttonRef.current)?.focus();
    },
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
  const savedAt = status.recovery_key_saved_at;
  const [title, body] =
    state === "confirmed"
      ? [
          savedAt && t("settings.backup.key.confirmed.title", { date: formatDate(asUtcInstant(savedAt)) }),
          t("settings.backup.key.confirmed.body"),
        ]
      : [t(COPY[state][0]), t(COPY[state][1])];

  // Another state, other buttons: the focus stays in the group.
  useLayoutEffect(() => {
    if (lostFocus()) buttonRef.current?.focus();
  });

  // Keyed by what they do: a focused button that changes its job must not keep the focus silently.
  const buttons: Record<KeyState, { label: string; primary?: boolean; run: (from: HTMLElement) => void }[]> = {
    confirmed: [{ label: t("backup.key.file"), run: () => void keys.saveFile() }],
    unconfirmed: [{ label: t("backup.key.show"), run: (from) => keys.open("show", from) }],
    unavailable: [
      { label: t("settings.backup.key.enter"), primary: true, run: (from) => keys.open("enter", from) },
      { label: t("settings.backup.key.replace"), run: (from) => keys.open("replace", from) },
    ],
    refused: [{ label: t("settings.error.retry"), run: () => void keys.replace() }],
  };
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
          <p className="corps-fort">{title}</p>
          <p className="corps mt-0.5">{body}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {buttons[state].map(({ label, primary, run }, index) => (
              <Button
                key={label}
                ref={index === 0 ? buttonRef : undefined}
                variant={primary ? "default" : "outline"}
                className={cn(primary ? PRIMARY_BUTTON : SECONDARY_BUTTON, ROW_BUTTON)}
                disabled={maintenance.active}
                aria-disabled={keys.busy || undefined}
                onClick={(event) => keys.busy || run(event.currentTarget)}
              >
                {label}
              </Button>
            ))}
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
