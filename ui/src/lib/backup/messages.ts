import type { AppError, BackupFailure } from "@/bindings";
import { type MessageKey, t } from "@/i18n";
import { appErrorOf, formatAppError, keyMessage } from "@/lib/errors";

type Name<K extends string> = K extends `backup.${infer N}` ? N : never;
const nameOf = (key: BackupFailure) => key.slice("backup.".length) as Name<BackupFailure>;

/** Why a backup failed, in one sentence. */
export const failureCause = (key: BackupFailure): string => t(`backup.failure.${nameOf(key)}.cause`);

/** What to do about it. Names parts of Réglages › Sauvegarde: only for that screen. */
export const failureAction = (key: BackupFailure): string => t(`backup.failure.${nameOf(key)}.action`);

/** The cause, then what to do about it. */
export const failureSentences = (key: BackupFailure): string => `${failureCause(key)} ${failureAction(key)}`;

/** What the caller was doing, for a `storage` failure, which has no key of its own. */
export type BackupAction = "folder" | "key_file" | "print";

const STORAGE: Record<BackupAction, MessageKey> = {
  folder: "backup.folder.error",
  key_file: "backup.key.file_error",
  print: "backup.key.print_error",
};

/** The message of a refused backup command: folder panel, « Sauvegarder maintenant », recovery key (backup-ux.md §9.2, §9.3). */
export function backupErrorMessage(error: unknown, action?: BackupAction): string {
  const app = appErrorOf(error);
  if (app?.kind === "storage" && action) return t(STORAGE[action]);
  const specific =
    app?.kind === "validation" || app?.kind === "conflict"
      ? keyMessage(app.kind, app.key)
      : app?.kind === "permission_denied"
        ? keyMessage(app.kind, app.resource)
        : undefined;
  return specific ?? formatAppError(error);
}

/** The restore call that failed. */
export type RestoreCall = "prepare" | "import" | "commit";

/** The restore errors that have a screen of their own: `settings.backup.restore.error.<name>` (§8.8). */
export type RestoreErrorName = MessageKey extends infer K
  ? K extends `settings.backup.restore.error.${infer N}.title`
    ? N
    : never
  : never;

const RESTORE_KEYS = new Map<string, RestoreErrorName>([
  ["backup.folder_unreachable", "folder_unreachable"],
  ["backup.damaged", "damaged"],
  ["backup.restore_in_progress", "restore_in_progress"],
  ["backup.restore_expired", "restore_expired"],
  ["export.in_progress", "export.in_progress"],
  ["backup.in_progress", "in_progress"],
  ["backup.safety_copy_failed", "safety_copy_failed"],
]);

function restoreName(error: AppError | null, call: RestoreCall): RestoreErrorName {
  switch (error?.kind) {
    case "not_found":
    case "schema_mismatch":
    case "maintenance":
      return error.kind;
    case "permission_denied":
      return "keychain";
    case "storage":
      return call === "import" ? "unknown" : `storage_${call}`;
    case "validation":
    case "conflict":
      return RESTORE_KEYS.get(error.key) ?? "unknown";
    default:
      return "unknown";
  }
}

/**
 * The error screen of a failed restore call. `backup.wrong_key_or_damaged` (shown at the key field) and
 * `backup.restore_cancelled` (silent) are the wizard's to catch before.
 */
export function restoreErrorCopy(
  error: unknown,
  call: RestoreCall,
): { name: RestoreErrorName; title: string; body: string } {
  const name = restoreName(appErrorOf(error), call);
  return {
    name,
    title: t(`settings.backup.restore.error.${name}.title`),
    body: t(`settings.backup.restore.error.${name}.body`),
  };
}
