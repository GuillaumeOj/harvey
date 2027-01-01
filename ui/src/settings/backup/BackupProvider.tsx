import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, type RefObject, useContext, useEffect, useRef, useState } from "react";
import type { BackupFile } from "@/bindings";
import { useAnnounce } from "@/components/ui-kit/announce";
import { useBackupCommands } from "@/lib/backup/commands";
import { BACKUP_STATUS_KEY, type BackupStatus } from "@/lib/backup/status";
import { type BackupRun, useBackupRun } from "@/lib/backup/useBackupRun";
import { useMaintenanceContext } from "../context";
import { chosenFile } from "./restore/machine";
import { type RestoreController, useRestore } from "./restore/useRestore";
import type { KeyMark } from "./status";

export interface BackupController extends BackupRun {
  /** The status card: a failure scrolls it into view. */
  cardRef: RefObject<HTMLDivElement | null>;
  keyMark: KeyMark | null;
  /** What the key was seen to be, until the next attempt says more. */
  markKey: (state: KeyMark["state"]) => void;
  /** The key answers again: the section says so, and a backup proves it as soon as the wizard is closed. */
  keyRestored: () => void;
  /** The restore wizard. */
  restore: RestoreController;
  /**
   * The one way into the restore wizard. `file`: the backup to start from, else the wizard asks. `opener`: the button
   * that gets the focus back (WebKit does not focus a clicked button).
   */
  openRestore: (opener: HTMLElement, file?: BackupFile) => void;
  openerRef: RefObject<HTMLElement | null>;
  /** « Restaurer… » of the status card, `null` while another section is shown. */
  restoreRef: RefObject<HTMLButtonElement | null>;
}

const BackupContext = createContext<BackupController | null>(null);

export function useBackup(): BackupController {
  const controller = useContext(BackupContext);
  if (!controller) throw new Error("useBackup must be used inside a <BackupProvider>");
  return controller;
}

/**
 * What the backup section started, held above the sections as the export is: a backup that waits for its turn, and the
 * restore, go on when another section is shown.
 */
export function BackupProvider({ children }: { children: ReactNode }) {
  const { now } = useBackupCommands();
  const [keyMark, setKeyMark] = useState<KeyMark | null>(null);
  const client = useQueryClient();
  const readStatus = () => client.getQueryData<BackupStatus>(BACKUP_STATUS_KEY);
  /** The key answers again, and no backup has proved it yet (backup-ux.md §4.1). */
  const [toProve, setToProve] = useState(false);
  const markKey = (state: KeyMark["state"]) => setKeyMark({ state, attemptAt: readStatus()?.last_attempt?.at ?? null });
  const keyRestored = () => {
    markKey("restored");
    setToProve(true);
  };
  const restore = useRestore({ onKeyAccepted: keyRestored });
  const openerRef = useRef<HTMLElement>(null);
  const restoreRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const backup = useBackupRun({
    now,
    announce: useAnnounce(),
    onMaintenance: useMaintenanceContext().markActive,
    onFailed: () => cardRef.current?.scrollIntoView({ block: "nearest" }),
  });

  const wizard = restore.state.name;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `backup.start` is new at each render, and starts once.
  useEffect(() => {
    if (!toProve) return;
    // Until Harvey is opened again, no backup can run.
    if (wizard === "restart") setToProve(false);
    // While the wizard is open, a backup would refuse its commit.
    if (wizard !== "closed") return;
    setToProve(false);
    if (readStatus()?.folder_configured) backup.start({ afterChange: true });
  }, [toProve, wizard]);

  return (
    <BackupContext
      value={{
        ...backup,
        cardRef,
        keyMark,
        markKey,
        keyRestored,
        restore,
        openRestore: (opener, file) => {
          if (restore.state.name !== "closed") return;
          openerRef.current = opener;
          if (file) restore.choose(chosenFile(file));
          else restore.open();
        },
        openerRef,
        restoreRef,
      }}
    >
      {children}
    </BackupContext>
  );
}
