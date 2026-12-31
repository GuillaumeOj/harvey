import { createContext, type ReactNode, type RefObject, useContext, useRef, useState } from "react";
import type { BackupFile } from "@/bindings";
import { useBackupCommands } from "@/lib/backup/commands";
import { type BackupRun, useBackupRun } from "@/lib/backup/useBackupRun";
import { useAnnounce, useMaintenanceContext } from "../context";
import { chosenFile } from "./restore/machine";
import { type RestoreController, useRestore } from "./restore/useRestore";
import type { KeyMark } from "./status";

export interface BackupController extends BackupRun {
  /** The status card: a failure scrolls it into view. */
  cardRef: RefObject<HTMLDivElement | null>;
  keyMark: KeyMark | null;
  setKeyMark: (mark: KeyMark) => void;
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
  const restore = useRestore();
  const openerRef = useRef<HTMLElement>(null);
  const restoreRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const backup = useBackupRun({
    now,
    announce: useAnnounce(),
    onMaintenance: useMaintenanceContext().markActive,
    onFailed: () => cardRef.current?.scrollIntoView({ block: "nearest" }),
  });

  return (
    <BackupContext
      value={{
        ...backup,
        cardRef,
        keyMark,
        setKeyMark,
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
