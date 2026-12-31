import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BackupOutcome } from "@/bindings";
import { getToasts } from "@/components/ui-kit";
import { resetToasts } from "@/components/ui-kit/toast/store";
import { BackupCommandsProvider, MAIN_BACKUP_COMMANDS } from "@/lib/backup/commands";
import { BACKUP_STATUS_KEY } from "@/lib/backup/status";
import { events } from "@/lib/ipc";
import { createQueryClient } from "@/lib/query/client";
import { failedAttempt, makeStatus, mockBackup } from "@/test/backup";
import { teardownTauriMocks } from "@/test/tauri";
import { useBackupFailureToast } from "./failureToast";

beforeEach(() => resetToasts());
afterEach(teardownTauriMocks);

const FULL: BackupOutcome = { kind: "failed", key: "backup.disk_full" };
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

function Probe() {
  useBackupFailureToast();
  return null;
}

async function setup() {
  const backend = mockBackup();
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <BackupCommandsProvider commands={MAIN_BACKUP_COMMANDS}>
        <Probe />
      </BackupCommandsProvider>
    </QueryClientProvider>,
  );
  await settle();
  const finish = async (outcome: BackupOutcome) => {
    await act(() => events.backupFinished.emit({ outcome }));
    await settle();
  };
  return { backend, client, finish };
}

describe("useBackupFailureToast", () => {
  it("says the cause, with « Voir les détails » to the settings section", async () => {
    const { backend, finish } = await setup();
    backend.status = makeStatus({ last_attempt: failedAttempt("backup.disk_full") });
    await finish(FULL);
    const [item] = getToasts();
    expect(item).toMatchObject({
      kind: "error",
      durationMs: 8000,
      message: "La sauvegarde a échoué. Il n’y a plus assez de place dans le dossier de sauvegarde.",
    });
    expect(item?.action?.label).toBe("Voir les détails");
    item?.action?.onAction();
    await waitFor(() =>
      expect(backend.calls).toContainEqual({ cmd: "settings_window_open", args: { section: "backup" } }),
    );
  });

  it("nothing when the strip says it, by the status read after the failure", async () => {
    const { backend, client, finish } = await setup();
    client.setQueryData(BACKUP_STATUS_KEY, makeStatus());
    backend.status = makeStatus({ alert: "folder_unreachable" });
    await finish(FULL);
    expect(getToasts()).toEqual([]);
  });

  it("nothing for a backup that did not fail", async () => {
    const { finish } = await setup();
    await finish({ kind: "ok" });
    await finish({ kind: "skipped_no_change" });
    expect(getToasts()).toEqual([]);
  });

  it("a status that cannot be read: what the strip last knew decides", async () => {
    const { backend, client, finish } = await setup();
    backend.statusError = { kind: "internal" };
    client.setQueryData(BACKUP_STATUS_KEY, makeStatus({ alert: "stale" }));
    await finish(FULL);
    expect(getToasts()).toEqual([]);
    client.setQueryData(BACKUP_STATUS_KEY, makeStatus());
    await finish(FULL);
    expect(getToasts()).toHaveLength(1);
  });
});
