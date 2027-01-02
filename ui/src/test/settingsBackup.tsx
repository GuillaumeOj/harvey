// Test helper of Réglages › Sauvegarde: the settings window on that section, with a small backend for its commands.
import { mockIPC } from "@tauri-apps/api/mocks";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect } from "vitest";
import type { BackupFile, BackupOutcome } from "@/bindings";
import type { BackupStatus } from "@/lib/backup/status";
import { events } from "@/lib/ipc";
import { createQueryClient } from "@/lib/query/client";
import { SettingsApp } from "@/settings/SettingsApp";
import { renderSettings } from "@/settings/testing";
import { makeStatus, settle } from "./backup";
import { DEFAULT_SETTINGS, defaultAnswer } from "./defaults";

/** Not a key, and never the text of anything else on the page. */
export const FAKE_KEY = "AGE-SECRET-KEY-1\nTEST TEST TEST TEST TEST\nTEST TEST TEST TEST TEST\nTEST TEST TEST TEST TE";
export const OTHER_KEY = FAKE_KEY.replaceAll("TEST", "AUTR");

export const makeFile = (id: string, extra: Partial<BackupFile> = {}): BackupFile => ({
  id,
  created_at: "2026-12-30T17:40:00Z",
  size: 12_400_000,
  verified: true,
  download: "local",
  ...extra,
});

export const fail = (error: object) => () => {
  throw error;
};

/** Commands called since the file was loaded, so that a test can start from a window at rest. */
let commandCount = 0;

export function mockSettingsBackup(status: Partial<BackupStatus> = {}) {
  const backend = {
    status: makeStatus(status),
    files: [makeFile("a")] as BackupFile[],
    settings: { ...DEFAULT_SETTINGS, "ui.settings_section": "backup" } as Record<string, unknown>,
    maintenance: { active: false, restart_required: false },
    /** Overrides an answer, by command name. */
    answers: {} as Record<string, (args: never) => unknown>,
    calls: [] as { cmd: string; args: unknown }[],
    count: (cmd: string) => backend.calls.filter((call) => call.cmd === cmd).length,
    argsOf: (cmd: string) => backend.calls.filter((call) => call.cmd === cmd).map((call) => call.args),
  };
  mockIPC(
    async (cmd, args) => {
      commandCount += 1;
      backend.calls.push({ cmd, args });
      const answer = backend.answers[cmd];
      if (answer) return answer(args as never);
      switch (cmd) {
        case "settings_get":
          return Object.fromEntries((args as { keys: string[] }).keys.map((key) => [key, backend.settings[key]]));
        case "settings_update": {
          const { key, value } = args as { key: string; value: unknown };
          backend.settings[key] = value;
          return null;
        }
        case "maintenance_status":
          return backend.maintenance;
        case "backup_status":
          return backend.status;
        case "backup_list":
          return backend.files;
        case "backup_now":
          return { kind: "ok" } satisfies BackupOutcome;
        case "backup_pick_folder":
          return { kind: "chosen", moved: false };
        case "backup_recovery_key_export":
          return (args as { mode: string }).mode === "display"
            ? { kind: "displayed", text: FAKE_KEY }
            : { kind: "saved" };
        case "backup_recovery_key_import":
          return { active: true };
        case "backup_key_replace":
        case "backup_recovery_key_confirm_saved":
        case "backup_restore_pick_file":
        case "backup_restore_commit":
        case "backup_restore_cancel":
        case "window_print":
        case "settings_window_close":
          return null;
        default:
          return defaultAnswer(cmd);
      }
    },
    { shouldMockEvents: true },
  );
  return backend;
}

export type SettingsBackend = ReturnType<typeof mockSettingsBackup>;

/** The settings window on « Sauvegarde », once its status is on screen. `client`: the window's real one, by default. */
export async function openBackupSection() {
  const user = userEvent.setup();
  const view = renderSettings(<SettingsApp />, createQueryClient());
  await screen.findByRole("group", { name: "État" });
  await waitFor(() => expect(screen.getByRole("tab", { name: "Sauvegarde" })).toHaveFocus());
  await screen.findByRole("textbox", { name: "Sauvegarder toutes les, en heures" });
  // The window reads everything once more, 100 ms after its listeners are live.
  for (let seen = -1; seen !== commandCount; ) {
    seen = commandCount;
    await settle(150);
  }
  return { user, ...view };
}

export { settle as flush };

/** Rust's word that something changed, with the status it then answers. */
export async function changed(backend: Pick<SettingsBackend, "status">, status: Partial<BackupStatus>) {
  backend.status = { ...backend.status, ...status };
  await act(() => events.backupChanged.emit());
  await settle();
}

/** The end of an attempt, with the status that follows it. */
export async function finished(
  backend: Pick<SettingsBackend, "status">,
  outcome: BackupOutcome,
  status: Partial<BackupStatus> = {},
) {
  backend.status = { ...backend.status, in_progress: false, ...status };
  await act(() => events.backupFinished.emit({ outcome }));
  await settle();
}

/** The one live region of the window. */
export const liveRegion = () =>
  screen.getAllByRole("status").find((node) => node.getAttribute("aria-atomic") === "true") as HTMLElement;

/** The region is written a moment after the call. */
export const announced = (text: string) => waitFor(() => expect(liveRegion()).toHaveTextContent(text));

/** A section of the window's list, also while a dialog hides the window from the accessibility tree. */
export const settingsTab = (name: string) => screen.getByRole("tab", { name, hidden: true });
