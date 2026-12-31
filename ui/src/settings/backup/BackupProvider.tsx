import { createContext, type ReactNode, type RefObject, useContext, useRef, useState } from "react";
import type { RestoreSource } from "@/bindings";
import { useBackupCommands } from "@/lib/backup/commands";
import { type BackupRun, useBackupRun } from "@/lib/backup/useBackupRun";
import { useAnnounce, useMaintenanceContext } from "../context";
import type { KeyMark } from "./status";

export interface BackupController extends BackupRun {
  /** The status card: a failure scrolls it into view. */
  cardRef: RefObject<HTMLDivElement | null>;
  keyMark: KeyMark | null;
  setKeyMark: (mark: KeyMark) => void;
  /** The restore that was asked for. `source`: the backup to start from, else the wizard asks. */
  restore: { source: RestoreSource | null } | null;
  /** The one way into the restore wizard. */
  openRestore: (source?: RestoreSource) => void;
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
  const [restore, setRestore] = useState<BackupController["restore"]>(null);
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
        openRestore: (source) => setRestore({ source: source ?? null }),
      }}
    >
      {children}
    </BackupContext>
  );
}
