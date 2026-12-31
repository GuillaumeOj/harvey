import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { events } from "@/lib/ipc";
import { createQueryClient } from "@/lib/query/client";
import { ago, failedAttempt, HOUR, makeStatus, mockBackup } from "@/test/backup";
import { teardownTauriMocks } from "@/test/tauri";
import {
  type BackupCommands,
  BackupCommandsProvider,
  MAIN_BACKUP_COMMANDS,
  SETTINGS_BACKUP_COMMANDS,
  useBackupCommands,
} from "./commands";
import { isStuck, lastFailure, STATUS_REFRESH_MS, staleKind, useBackupRefresh, useBackupStatus } from "./status";

afterEach(async () => {
  await teardownTauriMocks();
  vi.restoreAllMocks();
});

function Probe() {
  useBackupRefresh();
  return <p>{useBackupStatus().data?.folder?.name}</p>;
}

function renderProbe(commands: BackupCommands = MAIN_BACKUP_COMMANDS) {
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <BackupCommandsProvider commands={commands}>
        <Probe />
      </BackupCommandsProvider>
    </QueryClientProvider>,
  );
  return client;
}

function Bare() {
  return <p>{String(useBackupCommands())}</p>;
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

describe("the window's commands", () => {
  const names = {
    status: "backup_status",
    now: "backup_now",
    pickFolder: "backup_pick_folder",
    keyExport: "backup_recovery_key_export",
    keyConfirmSaved: "backup_recovery_key_confirm_saved",
    print: "window_print",
    maintenanceStatus: "maintenance_status",
  } satisfies Record<keyof BackupCommands, string>;

  it.each([
    ["main", MAIN_BACKUP_COMMANDS, "main__"],
    ["settings", SETTINGS_BACKUP_COMMANDS, ""],
  ] as const)("%s", async (_window, commands, prefix) => {
    const backend = mockBackup();
    await commands.status();
    await commands.now();
    await commands.pickFolder("icloud");
    await commands.keyExport("display");
    await commands.keyConfirmSaved();
    await commands.print();
    await commands.maintenanceStatus();
    expect(backend.calls.map((c) => c.cmd)).toEqual(Object.values(names).map((name) => prefix + name));
  });

  it("the settings window reads the same query with the base command", async () => {
    const backend = mockBackup({ backup_status: () => makeStatus() });
    const client = renderProbe(SETTINGS_BACKUP_COMMANDS);
    expect(await screen.findByText("Sauvegardes")).toBeInTheDocument();
    expect(client.getQueryData(["backup", "status"])).toBeDefined();
    expect(backend.count("main__backup_status")).toBe(0);
  });

  it("throws without a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Bare />)).toThrow("BackupCommandsProvider manquant");
  });
});

describe("useBackupRefresh", () => {
  it.each([
    ["backup_finished", () => events.backupFinished.emit({ outcome: { kind: "ok" } }), ["backup", "dashboard"]],
    ["backup_changed", () => events.backupChanged.emit(), ["backup", "dashboard", "onboarding"]],
    [
      "maintenance_changed",
      () => events.maintenanceChanged.emit({ active: false, restart_required: false }),
      ["backup"],
    ],
  ] as const)("%s reads the status again", async (_name, emit, roots) => {
    const backend = mockBackup();
    const client = renderProbe();
    await screen.findByText("Sauvegardes");
    await settle();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await act(() => emit());
    await waitFor(() => expect(backend.count("main__backup_status")).toBe(2));
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey?.[0])).toEqual(roots);
  });

  it("the window's focus too", async () => {
    const backend = mockBackup();
    renderProbe();
    await screen.findByText("Sauvegardes");
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(backend.count("main__backup_status")).toBe(2));
  });

  it("every 5 minutes, only while the window is visible", async () => {
    vi.useFakeTimers();
    const backend = mockBackup();
    renderProbe();
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(backend.count("main__backup_status")).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(STATUS_REFRESH_MS));
    expect(backend.count("main__backup_status")).toBe(2);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(() => vi.advanceTimersByTimeAsync(STATUS_REFRESH_MS));
    expect(backend.count("main__backup_status")).toBe(2);
    visibility.mockReturnValue("visible");
    await act(() => vi.advanceTimersByTimeAsync(STATUS_REFRESH_MS));
    expect(backend.count("main__backup_status")).toBe(3);
  });
});

describe("reading a status", () => {
  it("counts whole days since the data was covered, 2 at least", () => {
    const now = Date.now();
    const at = (hours: number) => ({ covered_at: new Date(now - hours * HOUR).toISOString(), last_success_at: null });
    expect(staleKind(at(48), now)).toEqual({ kind: "days", count: 2 });
    expect(staleKind(at(47.9), now)).toEqual({ kind: "days", count: 2 });
    expect(staleKind(at(95), now)).toEqual({ kind: "days", count: 3 });
  });

  it("without a covered date: none yet, or a clock set back", () => {
    expect(staleKind({ covered_at: null, last_success_at: null }, 0)).toEqual({ kind: "never" });
    expect(staleKind({ covered_at: null, last_success_at: ago(0) }, 0)).toEqual({ kind: "failed" });
  });

  it("the last failure, and a stuck write", () => {
    expect(lastFailure(makeStatus())).toBeNull();
    expect(lastFailure(makeStatus({ last_attempt: null }))).toBeNull();
    expect(lastFailure(makeStatus({ last_attempt: failedAttempt("backup.disk_full") }))).toBe("backup.disk_full");
    expect(isStuck(makeStatus({ in_progress: true }))).toBe(false);
    expect(isStuck(makeStatus({ in_progress: true, folder_state: "unreachable" }))).toBe(true);
  });
});
