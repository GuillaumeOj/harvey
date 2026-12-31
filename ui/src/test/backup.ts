// Test helpers of the backup screens: a healthy status, and a small backend for the main window's commands.
import { mockIPC } from "@tauri-apps/api/mocks";
import type {
  BackupFailure,
  BackupOutcome,
  BackupSection_Serialize as BackupSection,
  MaintenanceState,
} from "@/bindings";
import type { BackupStatus } from "@/lib/backup/status";

export const HOUR = 3_600_000;
export const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();

/** A healthy status, saved an hour ago. */
export function makeStatus(extra: Partial<BackupStatus> = {}): BackupStatus {
  const at = ago(HOUR);
  return {
    folder_configured: true,
    folder_state: "ok",
    folder: { name: "Sauvegardes", kind: "icloud_drive" },
    in_progress: false,
    last_success_at: at,
    last_attempt: { at, outcome: { kind: "ok" } },
    next_scheduled_at: null,
    encrypted: true,
    live_db_integrity: "ok",
    recovery_key_saved_at: at,
    covered_at: at,
    alert: null,
    icloud_available: true,
    ...extra,
  };
}

export const failedAttempt = (key: BackupFailure) => ({
  at: ago(HOUR),
  outcome: { kind: "failed", key } satisfies BackupOutcome,
});

export function makeSection(extra: Partial<BackupSection> = {}): BackupSection {
  return {
    alert: null,
    last_success_at: ago(0),
    last_attempt_failed: false,
    recovery_key_saved: true,
    encrypted: true,
    ...extra,
  };
}

/** The main window's backup commands; `calls` lists every command, `answers` overrides or adds some by name. */
export function mockBackup(answers: Record<string, (args: unknown) => unknown> = {}) {
  const backend = {
    status: makeStatus() as BackupStatus,
    statusError: null as unknown,
    maintenance: { active: false, restart_required: false } as MaintenanceState,
    now: (): unknown => ({ kind: "ok" }),
    calls: [] as { cmd: string; args: unknown }[],
    count: (cmd: string) => backend.calls.filter((c) => c.cmd === cmd).length,
  };
  mockIPC(
    async (cmd, args) => {
      backend.calls.push({ cmd, args });
      const answer = answers[cmd];
      if (answer) return answer(args);
      if (cmd === "main__backup_status") {
        if (backend.statusError) throw backend.statusError;
        return backend.status;
      }
      if (cmd === "main__maintenance_status") return backend.maintenance;
      if (cmd === "main__backup_now") return backend.now();
      return null;
    },
    { shouldMockEvents: true },
  );
  return backend;
}
