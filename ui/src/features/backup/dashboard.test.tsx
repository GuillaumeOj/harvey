import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import type { BackupSection_Serialize as BackupSection } from "@/bindings";
import { BACKUP_STATUS_KEY, type BackupStatus } from "@/lib/backup/status";
import { ago, HOUR, makeSection, makeStatus, mockBackup, renderBackup, settle } from "@/test/backup";
import { teardownTauriMocks } from "@/test/tauri";
import { BackupChip, formatChipWhen } from "./dashboard";

afterEach(teardownTauriMocks);

function renderChip(section: Partial<BackupSection>, status: Partial<BackupStatus> | "loading" | "error" = {}) {
  const backend = mockBackup(status === "loading" ? { main__backup_status: () => new Promise(() => {}) } : {});
  if (status === "error") backend.statusError = { kind: "internal" };
  else if (status !== "loading") backend.status = makeStatus(status);
  const view = renderBackup(<BackupChip section={makeSection(section)} />);
  return { backend, ...view };
}

const DAYS_3 = { covered_at: ago(3 * 24 * HOUR + HOUR), alert: "stale" } as const;

describe("BackupChip", () => {
  it.each([
    ["integrity", { alert: "integrity_failed" }, {}, "Attention Sauvegarde chiffrée · données endommagées"],
    ["no folder", { alert: "folder_not_set" }, {}, "Attention Sauvegarde · aucun dossier"],
    ["unreachable", {}, { alert: "folder_unreachable" }, "Attention Sauvegarde chiffrée · dossier inaccessible"],
    [
      "unreachable before stale",
      { alert: "stale" },
      { alert: "folder_unreachable" },
      "Attention Sauvegarde chiffrée · dossier inaccessible",
    ],
    [
      "stale, counted from the shared status",
      { alert: "stale" },
      DAYS_3,
      "Attention Sauvegarde chiffrée · aucune depuis 3 jours",
    ],
    ["stale, known to the shared status only", {}, DAYS_3, "Attention Sauvegarde chiffrée · aucune depuis 3 jours"],
    [
      "stale, no success ever",
      { alert: "stale", last_success_at: null },
      { alert: "stale", covered_at: null, last_success_at: null },
      "Attention Sauvegarde chiffrée · aucune réussie",
    ],
    [
      "stale, clock set back",
      { alert: "stale" },
      { alert: "stale", covered_at: null },
      "Attention Sauvegarde chiffrée · dernier essai échoué",
    ],
    [
      "failed",
      { last_attempt_failed: true, recovery_key_saved: false },
      {},
      "Attention Sauvegarde chiffrée · dernier essai échoué",
    ],
    ["key", { recovery_key_saved: false }, {}, "Attention Sauvegarde chiffrée · clé de secours à conserver"],
    ["first to come", { last_success_at: null }, {}, "Sauvegarde chiffrée · première à venir"],
  ] as [string, Partial<BackupSection>, Partial<BackupStatus>, string][])("%s", async (_n, section, status, name) => {
    renderChip(section, status);
    expect(await screen.findByRole("button", { name })).toBeInTheDocument();
  });

  it("healthy: the date of the last backup, and the settings section on a click", async () => {
    const { backend } = renderChip({});
    const chip = screen.getByRole("button", { name: /^Sauvegarde chiffrée · aujourd’hui \d\d:\d\d$/ });
    await userEvent.click(chip);
    await waitFor(() =>
      expect(backend.calls).toContainEqual({ cmd: "settings_window_open", args: { section: "backup" } }),
    );
  });

  it("stale waits for the shared date rather than show another number than the strip", async () => {
    renderChip({ alert: "stale", last_success_at: ago(9 * 24 * HOUR) }, "loading");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("gives no day count to a section that has yet to hear of a new backup", async () => {
    const { client } = renderChip({ alert: "stale" }, {});
    await waitFor(() => expect(client.getQueryData(BACKUP_STATUS_KEY)).toBeDefined());
    await settle();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("stale with a status that cannot be read counts from the last success", async () => {
    renderChip({ alert: "stale", last_success_at: ago(9 * 24 * HOUR + HOUR) }, "error");
    expect(await screen.findByRole("button", { name: /aucune depuis 9 jours/ })).toBeInTheDocument();
  });

  it("short dates", () => {
    const now = new Date("2026-12-18T10:00:00+01:00");
    expect(formatChipWhen("2026-12-18T07:12:00Z", now)).toBe("aujourd’hui 08:12");
    expect(formatChipWhen("2026-12-17T07:12:00Z", now)).toBe("hier 08:12");
    expect(formatChipWhen("2026-12-12T07:12:00Z", now)).toBe("12 déc.");
  });
});
