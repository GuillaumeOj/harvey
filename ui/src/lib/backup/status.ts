import { type UseQueryResult, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import type { BackupFailure, BackupStatus_Serialize as BackupStatus } from "@/bindings";
import { events, type IpcError, listenWhileActive, unwrap } from "@/lib/ipc";
import { onEntityChanged } from "@/lib/query/entityEvents";
import { useWindowReturn } from "@/lib/query/useWindowReturn";
import { useBackupCommands } from "./commands";

export type { BackupStatus };

/** The root of every backup query: the status (both windows) and the list (settings window). */
export const BACKUP_KEY = ["backup"] as const;
export const BACKUP_LIST_KEY = [...BACKUP_KEY, "list"] as const;
export const BACKUP_STATUS_KEY = ["backup", "status"] as const;

/** Nothing announces an unplugged disk: the status is read again this often while the window is visible. */
export const STATUS_REFRESH_MS = 5 * 60_000;

/** `backup_status`, one query per window. `useBackupRefresh` keeps it fresh. */
export function useBackupStatus({ enabled = true } = {}): UseQueryResult<BackupStatus, IpcError> {
  const { status } = useBackupCommands();
  return useQuery<BackupStatus, IpcError>({ queryKey: BACKUP_STATUS_KEY, queryFn: () => unwrap(status()), enabled });
}

/**
 * The refresh rules of the backup state (#66 spec decision 6). Mounted once per window, next to
 * `useEntityChangedInvalidation`, whose first invalidation covers the events sent before these listeners are live.
 * The dashboard section and `onboarding_state` hold backup facts that are not in the database, so no `entity_changed`
 * announces them.
 */
export function useBackupRefresh(): void {
  const client = useQueryClient();
  // The list too: a disk that comes back changes both. One already on its way is new enough: the folder check may take
  // seconds.
  const refresh = useCallback(
    () => void client.invalidateQueries({ queryKey: BACKUP_KEY }, { cancelRefetch: false }),
    [client],
  );
  useWindowReturn(refresh);

  useEffect(() => {
    const invalidate = (...roots: string[]) => {
      for (const root of roots) void client.invalidateQueries({ queryKey: [root] });
    };
    const offs = [
      listenWhileActive(events.backupFinished, "backup_finished", () => invalidate("backup", "dashboard")),
      listenWhileActive(events.backupChanged, "backup_changed", () => invalidate("backup", "dashboard", "onboarding")),
      // « Prochaine sauvegarde » depends on it. Only this key: every section change writes a setting too.
      onEntityChanged(({ entity, ids }) => {
        if (entity === "settings" && ids.includes("backup.interval_hours")) {
          void client.invalidateQueries({ queryKey: BACKUP_STATUS_KEY });
        }
      }),
      listenWhileActive(events.maintenanceChanged, "maintenance_changed", () => invalidate("backup")),
    ];
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, STATUS_REFRESH_MS);
    return () => {
      for (const off of offs) off();
      clearInterval(timer);
    };
  }, [client, refresh]);
}

const DAY_MS = 24 * 60 * 60_000;

/**
 * What `alert: "stale"` says (backup-ux.md §2.2). `days` counts from `covered_at`, the instant the alert uses. `failed`
 * is a clock set back: every success is dated in the future, so there is no count to give, and « none yet » is false.
 */
export type StaleKind = { kind: "days"; count: number } | { kind: "never" } | { kind: "failed" };

/** `now`: when the status was read (`dataUpdatedAt`), so the count moves with each refresh. */
export function staleKind(status: Pick<BackupStatus, "covered_at" | "last_success_at">, now: number): StaleKind {
  if (status.covered_at !== null) {
    // Stale means over 48 h for Rust's clock, read a moment before.
    return { kind: "days", count: Math.max(2, Math.floor((now - Date.parse(status.covered_at)) / DAY_MS)) };
  }
  return { kind: status.last_success_at === null ? "never" : "failed" };
}

/**
 * The rule of `alert: "stale"`, for a more serious alert that hides it: over 48 h without a backup, or none ever after a
 * failure. Rust's word wins when it gave one.
 */
export function isStale(status: BackupStatus, now: number): boolean {
  if (status.alert === "stale") return true;
  if (status.alert === null) return false;
  if (status.covered_at === null) return lastFailure(status) !== null;
  return !isCovered(status, now);
}

/** The data is in a backup recent enough for nothing to be stale. */
export function isCovered(status: Pick<BackupStatus, "covered_at">, now: number): boolean {
  return status.covered_at !== null && now - Date.parse(status.covered_at) <= 2 * DAY_MS;
}

/** Why the last attempt failed; `null` when it did not. */
export function lastFailure(status: BackupStatus): BackupFailure | null {
  const outcome = status.last_attempt?.outcome;
  return outcome?.kind === "failed" ? outcome.key : null;
}

/** A write that never ends, on a folder that stopped answering: another backup would be refused. */
export function isStuck(status: BackupStatus): boolean {
  return status.in_progress && status.folder_state === "unreachable";
}
