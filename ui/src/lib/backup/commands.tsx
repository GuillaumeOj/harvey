import { createContext, type ReactNode, useContext } from "react";
import { commands } from "@/bindings";

/**
 * The backup commands both windows use. Each window is granted its own (#66 spec decision 28): `main` the `main__…`
 * wrappers, the settings window the base commands. Query keys are the same in both windows.
 */
export interface BackupCommands {
  status: typeof commands.backupStatus;
  now: typeof commands.backupNow;
  pickFolder: typeof commands.backupPickFolder;
  keyExport: typeof commands.backupRecoveryKeyExport;
  keyConfirmSaved: typeof commands.backupRecoveryKeyConfirmSaved;
  print: typeof commands.windowPrint;
  maintenanceStatus: typeof commands.maintenanceStatus;
}

export const MAIN_BACKUP_COMMANDS: BackupCommands = {
  status: commands.mainBackupStatus,
  now: commands.mainBackupNow,
  pickFolder: commands.mainBackupPickFolder,
  keyExport: commands.mainBackupRecoveryKeyExport,
  keyConfirmSaved: commands.mainBackupRecoveryKeyConfirmSaved,
  print: commands.mainWindowPrint,
  maintenanceStatus: commands.mainMaintenanceStatus,
};

export const SETTINGS_BACKUP_COMMANDS: BackupCommands = {
  status: commands.backupStatus,
  now: commands.backupNow,
  pickFolder: commands.backupPickFolder,
  keyExport: commands.backupRecoveryKeyExport,
  keyConfirmSaved: commands.backupRecoveryKeyConfirmSaved,
  print: commands.windowPrint,
  maintenanceStatus: commands.maintenanceStatus,
};

const BackupCommandsContext = createContext<BackupCommands | null>(null);

/** Gives the backup hooks their window's commands. Every entry mounts it once. */
export function BackupCommandsProvider({
  commands: value,
  children,
}: {
  commands: BackupCommands;
  children: ReactNode;
}) {
  return <BackupCommandsContext value={value}>{children}</BackupCommandsContext>;
}

/** The backup commands of the current window (from `BackupCommandsProvider`). */
export function useBackupCommands(): BackupCommands {
  const value = useContext(BackupCommandsContext);
  if (!value) throw new Error("BackupCommandsProvider manquant");
  return value;
}
