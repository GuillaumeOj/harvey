// Test helpers of the backup screens: a healthy status, and a small backend for the main window's commands.
import { QueryClientProvider } from "@tanstack/react-query";
import { mockIPC } from "@tauri-apps/api/mocks";
import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import type {
  BackupFailure,
  BackupOutcome,
  BackupSection_Serialize as BackupSection,
  MaintenanceState,
} from "@/bindings";
import { type BackupCommands, BackupCommandsProvider, MAIN_BACKUP_COMMANDS } from "@/lib/backup/commands";
import type { BackupStatus } from "@/lib/backup/status";
import { events } from "@/lib/ipc";
import { createQueryClient } from "@/lib/query/client";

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

/** Renders `ui` as a window does: its query client and its backup commands (the main window's by default). */
export function renderBackup(ui: ReactNode, commands: BackupCommands = MAIN_BACKUP_COMMANDS) {
  const client = createQueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <BackupCommandsProvider commands={commands}>{ui}</BackupCommandsProvider>
    </QueryClientProvider>,
  );
  return { client, ...view };
}

/** Lets the mocked commands and events, and the renders they cause, go through. */
export const settle = (ms = 20) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

/** The same with fake timers, `ms` later. */
export const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** The events of a restore, with fake timers. */
export async function emitMaintenance(active: boolean, restart_required = false) {
  await act(() => events.maintenanceChanged.emit({ active, restart_required }));
  await tick(0);
}
export async function emitRestored() {
  await act(() => events.backupRestored.emit());
  await tick(0);
}
