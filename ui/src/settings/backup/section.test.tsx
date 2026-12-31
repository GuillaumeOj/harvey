import { act, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { BackupStatus } from "@/lib/backup/status";
import { DONE_MS, IDLE_GRACE_MS, PROGRESS_DELAY_MS } from "@/lib/backup/useBackupRun";
import { events } from "@/lib/ipc";
import { deferred } from "@/test/autosave";
import { ago, failedAttempt, HOUR } from "@/test/backup";
import {
  announced,
  changed,
  fail,
  finished,
  flush,
  makeFile,
  mockSettingsBackup,
  openBackupSection,
} from "@/test/settingsBackup";
import { teardownTauriMocks } from "@/test/tauri";
import { SettingsApp } from "../SettingsApp";
import { renderSettings } from "../testing";
import { parseEntry } from "./NumberRow";

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(teardownTauriMocks);

const group = (name: string) => screen.getByRole("group", { name });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const queryButton = (name: string) => screen.queryByRole("button", { name });
const NOW = "Sauvegarder maintenant";
/** What Rust sends after the write, whichever window made it. */
const intervalChanged = () =>
  act(() => events.entityChanged.emit({ entity: "settings", ids: ["backup.interval_hours"], source: "app" }));
const UNREACHABLE = { alert: "folder_unreachable", folder_state: "unreachable" } as const;
const NO_FOLDER: Partial<BackupStatus> = {
  alert: "folder_not_set",
  folder_configured: false,
  folder_state: "not_set",
  folder: null,
  last_success_at: null,
  last_attempt: null,
  covered_at: null,
  recovery_key_saved_at: null,
};
const UNREACHABLE_ERROR = { kind: "validation", field: "folder", key: "backup.folder_unreachable" };
const IN_PROGRESS = { kind: "conflict", key: "backup.in_progress" };

describe("the section", () => {
  it("shows its groups in order, the export last, with no axe violation", async () => {
    mockSettingsBackup();
    const { baseElement } = await openBackupSection();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "État",
      "Dossier",
      "Clé de secours",
      "Sauvegardes",
      "Planification",
      "Conservation",
      "Exporter toutes les données",
    ]);
    const { violations } = await axe.run(baseElement, {
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  it("without a folder: two equal choices, no list, no « Sauvegarder maintenant », no axe violation", async () => {
    mockSettingsBackup(NO_FOLDER);
    const { baseElement } = await openBackupSection();
    expect(group("État")).toHaveTextContent("Vos données ne sont pas sauvegardées");
    expect(group("État")).toHaveTextContent("Aucune pour le moment");
    expect(within(group("État")).queryByText("Prochaine sauvegarde")).toBeNull();
    expect(
      within(group("État"))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Restaurer…"]);
    expect(
      within(group("Dossier"))
        .getAllByRole("button")
        .map((b) => b.className),
    ).toEqual([button("Choisir un dossier…").className, button("Choisir un dossier…").className]);
    expect(screen.queryByRole("group", { name: "Sauvegardes" })).toBeNull();
    const { violations } = await axe.run(baseElement, {
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  it("keeps the other groups when the status cannot be read, and reads it again", async () => {
    const backend = mockSettingsBackup();
    backend.answers.backup_status = fail({ kind: "internal" });
    renderSettings(<SettingsApp />);
    expect(await screen.findByText("Impossible d’afficher cette section")).toBeInTheDocument();
    expect(await screen.findByRole("textbox", { name: /^Sauvegarder toutes les/ })).toBeEnabled();
    expect(await screen.findByText("30/12/2026 à 18:40")).toBeInTheDocument();
    const answer = deferred<unknown>();
    backend.answers.backup_status = () => answer.promise;
    await act(async () => button("Réessayer").click());
    await flush();
    expect(screen.getByText("Impossible d’afficher cette section")).toBeInTheDocument();
    await act(async () => answer.resolve(backend.status));
    expect(await screen.findByText("Vos données sont sauvegardées")).toBeInTheDocument();
  });

  it("does not go on saying « sauvegardées » once the status cannot be read", async () => {
    const backend = mockSettingsBackup();
    await openBackupSection();
    backend.answers.backup_status = fail({ kind: "internal" });
    await changed(backend, {});
    expect(screen.getByText("Impossible d’afficher cette section")).toBeInTheDocument();
    expect(screen.queryByText("Vos données sont sauvegardées")).toBeNull();
    expect(button("Exporter…")).toBeEnabled();
  });

  it("keeps an unreadable setting to its own row, and reads it again", async () => {
    const backend = mockSettingsBackup();
    let broken = true;
    backend.answers.settings_get = ({ keys }: { keys: string[] }) => {
      if (broken && keys.includes("backup.retention.daily_days")) throw { kind: "internal" };
      return Object.fromEntries(keys.map((key) => [key, backend.settings[key]]));
    };
    const { user } = await openBackupSection();
    const retention = within(group("Conservation"));
    const retry = await retention.findByRole("button", { name: "Réessayer" });
    expect(retention.getByText("Puis une par jour pendant")).toBeInTheDocument();
    expect(screen.queryByText("Impossible d’afficher cette section")).toBeNull();
    expect(retention.getAllByRole("textbox")).toHaveLength(2);
    expect(button("Exporter…")).toBeEnabled();
    expect(within(group("État")).getByRole("button", { name: "Restaurer…" })).toBeEnabled();
    await user.click(retry);
    await flush();
    expect(retry).toHaveFocus();
    broken = false;
    await user.click(retry);
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Puis une par jour pendant, en jours" })).toHaveFocus(),
    );
  });

  it("disables every control during maintenance", async () => {
    const backend = mockSettingsBackup();
    await openBackupSection();
    backend.maintenance = { active: true, restart_required: false };
    await act(() => events.maintenanceChanged.emit(backend.maintenance));
    const panel = screen.getByRole("tabpanel");
    for (const control of within(panel).getAllByRole("button")) expect(control).toBeDisabled();
    for (const control of within(panel).getAllByRole("textbox")) expect(control).toBeDisabled();
    expect(panel.parentElement).toHaveTextContent("Maintenance en cours");
  });

  it("is usable as soon as a maintenance ends, even before the refused status is read again", async () => {
    const backend = mockSettingsBackup();
    await openBackupSection();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    backend.maintenance = { active: true, restart_required: false };
    backend.answers.backup_status = fail({ kind: "maintenance" });
    await act(() => events.maintenanceChanged.emit(backend.maintenance));
    // Until the query gives up: 1 + 2 + 4 s.
    await act(() => vi.advanceTimersByTimeAsync(7500));
    expect(button(NOW)).toBeDisabled();
    backend.answers.backup_status = () => new Promise(() => {});
    backend.maintenance = { active: false, restart_required: false };
    await act(() => events.maintenanceChanged.emit(backend.maintenance));
    await flush();
    expect(screen.getByText("Maintenance terminée")).toBeInTheDocument();
    expect(button(NOW)).toBeEnabled();
  });

  it("asks to reopen Harvey when only a restart ends the maintenance", async () => {
    const backend = mockSettingsBackup();
    await openBackupSection();
    backend.maintenance = { active: true, restart_required: true };
    await act(() => events.maintenanceChanged.emit(backend.maintenance));
    expect(await screen.findByText("Rouvrez Harvey pour terminer")).toBeInTheDocument();
    expect(screen.queryByText("Maintenance en cours")).toBeNull();
  });
});

describe("Sauvegarder maintenant", () => {
  it("shows the progress after a moment, keeps the focus, then says that it is done for 4 s", async () => {
    const backend = mockSettingsBackup({ next_scheduled_at: ago(1000) });
    const { user } = await openBackupSection();
    expect(group("État")).toHaveTextContent("Dans un instant");
    const answer = deferred<unknown>();
    backend.answers.backup_now = () => answer.promise;
    await user.click(button(NOW));
    expect(screen.queryByText("Sauvegarde en cours…")).toBeNull();
    await flush(PROGRESS_DELAY_MS + 50);
    expect(within(group("État")).getByText("Sauvegarde en cours…")).toBeInTheDocument();
    await announced("Sauvegarde en cours…");
    expect(button(NOW)).toHaveAttribute("aria-disabled", "true");
    expect(button(NOW)).toHaveFocus();
    await user.click(button(NOW));
    expect(backend.count("backup_now")).toBe(1);

    const reads = backend.count("backup_status");
    await act(async () => answer.resolve({ kind: "ok" }));
    expect(within(group("État")).getByText("Sauvegarde terminée")).toBeInTheDocument();
    await announced("Sauvegarde terminée");
    // The shared query is refreshed by `backup_finished`, not by the button.
    expect(backend.count("backup_status")).toBe(reads);
    await flush(DONE_MS + 50);
    expect(within(group("État")).queryByText("Sauvegarde terminée")).toBeNull();
  });

  it("announces a failure and brings the card into view", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    backend.answers.backup_now = () => ({ kind: "failed", key: "backup.disk_full" });
    await user.click(button(NOW));
    await finished(
      backend,
      { kind: "failed", key: "backup.disk_full" },
      { last_attempt: failedAttempt("backup.disk_full") },
    );
    expect(group("État")).toHaveTextContent("La dernière sauvegarde a échoué");
    expect(group("État")).toHaveTextContent("Libérez de l’espace");
    await announced("La sauvegarde a échoué. Il n’y a plus assez de place dans le dossier de sauvegarde.");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("says why it was refused, until the next try", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    backend.answers.backup_now = fail({ kind: "validation", field: "folder", key: "backup.folder_not_set" });
    await user.click(button(NOW));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choisissez d’abord un dossier de sauvegarde.");
    backend.answers = {};
    await user.click(button(NOW));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("raises the banner when the database is in maintenance", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    backend.maintenance = { active: true, restart_required: false };
    backend.answers.backup_now = fail({ kind: "maintenance" });
    await user.click(button(NOW));
    expect(await screen.findByText("Maintenance en cours")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("joins a backup that already runs, without a message, and tells how it ended", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    backend.answers.backup_now = fail(IN_PROGRESS);
    await user.click(button(NOW));
    await changed(backend, { in_progress: true });
    await flush(PROGRESS_DELAY_MS + 50);
    expect(within(group("État")).getByText("Sauvegarde en cours…")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    await finished(backend, { kind: "ok" });
    expect(within(group("État")).getByText("Sauvegarde terminée")).toBeInTheDocument();
  });

  it("shows a scheduled backup, and says nothing at its end", async () => {
    const backend = mockSettingsBackup();
    await openBackupSection();
    await changed(backend, { in_progress: true });
    await flush(PROGRESS_DELAY_MS + 50);
    expect(within(group("État")).getByText("Sauvegarde en cours…")).toBeInTheDocument();
    await finished(backend, { kind: "ok" });
    expect(within(group("État")).queryByText(/^Sauvegarde (en cours|terminée)/)).toBeNull();
  });

  it("keeps its focused button while it tries an unreachable folder", async () => {
    const backend = mockSettingsBackup(UNREACHABLE);
    const { user } = await openBackupSection();
    const answer = deferred<unknown>();
    backend.answers.backup_now = () => answer.promise;
    await user.click(button(NOW));
    await changed(backend, { in_progress: true });
    expect(button(NOW)).toHaveFocus();
    expect(button(NOW)).toHaveAttribute("aria-disabled", "true");
    await act(async () => answer.resolve({ kind: "failed", key: "backup.folder_unreachable" }));
    await finished(backend, { kind: "failed", key: "backup.folder_unreachable" });
    expect(button(NOW)).toHaveFocus();
  });

  it("keeps the focus in the card when its focused button goes or moves", async () => {
    const backend = mockSettingsBackup({ recovery_key_saved_at: null });
    await openBackupSection();
    const card = within(group("État"));
    act(() => card.getByRole("button", { name: "Afficher la clé…" }).focus());
    await changed(backend, UNREACHABLE);
    expect(card.getByRole("button", { name: "Afficher la clé…" })).toHaveFocus();
    act(() => button(NOW).focus());
    await changed(backend, { in_progress: true });
    expect(card.getByRole("button", { name: "Restaurer…" })).toHaveFocus();
  });

  it("has no progress and no button while a write is stuck", async () => {
    mockSettingsBackup({ ...UNREACHABLE, in_progress: true });
    await openBackupSection();
    await flush(PROGRESS_DELAY_MS + 50);
    expect(queryButton(NOW)).toBeNull();
    expect(screen.queryByText("Sauvegarde en cours…")).toBeNull();
  });
});

describe("the folder", () => {
  it("starts a backup in the background after a choice, whose failure shows in the status", async () => {
    const backend = mockSettingsBackup(NO_FOLDER);
    const { user } = await openBackupSection();
    const answer = deferred<unknown>();
    backend.answers.backup_now = () => answer.promise;
    await user.click(button("Choisir un dossier…"));
    expect(backend.argsOf("backup_pick_folder")).toEqual([{ location: "other" }]);
    await changed(backend, {
      alert: null,
      folder_configured: true,
      folder_state: "ok",
      folder: { name: "Clé USB", kind: "external" },
    });
    expect(backend.count("backup_now")).toBe(1);
    expect(group("Dossier")).toHaveTextContent("Clé USBDisque externe");
    expect(button("Changer…")).toHaveFocus();
    await announced("Dossier de sauvegarde : Clé USB, Disque externe");
    await act(async () => answer.resolve({ kind: "failed", key: "backup.write_failed" }));
    await finished(
      backend,
      { kind: "failed", key: "backup.write_failed" },
      { alert: "stale", last_attempt: failedAttempt("backup.write_failed") },
    );
    expect(group("État")).toHaveTextContent("Aucune sauvegarde n’a encore réussi");
    expect(group("État")).toHaveTextContent("La copie n’a pas pu être écrite dans le dossier.");
  });

  it("backs up again once the backup that still writes to the previous folder has ended", async () => {
    const backend = mockSettingsBackup({ in_progress: true });
    backend.answers.backup_pick_folder = () => ({ kind: "chosen", moved: true });
    const { user } = await openBackupSection();
    backend.answers.backup_now = fail(IN_PROGRESS);
    await user.click(button("Changer…"));
    await user.click(await screen.findByRole("menuitem", { name: "Dans iCloud Drive…" }));
    await flush();
    expect(backend.argsOf("backup_pick_folder")).toEqual([{ location: "icloud" }]);
    expect(backend.count("backup_now")).toBe(1);
    expect(group("Dossier")).toHaveTextContent("Les sauvegardes précédentes sont restées dans l’ancien dossier.");
    backend.answers = {};
    // Another section is shown meanwhile: the second backup still starts.
    await user.click(screen.getByRole("tab", { name: "À propos" }));
    await finished(backend, { kind: "ok" });
    expect(backend.count("backup_now")).toBe(2);
    await finished(backend, { kind: "ok" });
    expect(backend.count("backup_now")).toBe(2);
  });

  it("speaks of the previous folder only when another one was chosen, and backs up each time", async () => {
    const backend = mockSettingsBackup(NO_FOLDER);
    const { user } = await openBackupSection();
    const note = "Les sauvegardes précédentes sont restées dans l’ancien dossier.";
    const change = async (moved: boolean) => {
      backend.answers.backup_pick_folder = () => ({ kind: "chosen", moved });
      await user.click(button("Changer…"));
      await user.click(await screen.findByRole("menuitem", { name: "Dans un autre dossier…" }));
      await flush();
    };
    await user.click(button("Choisir un dossier…"));
    await changed(backend, { alert: null, folder_state: "ok", folder: { name: "Copies", kind: "external" } });
    expect(group("Dossier")).not.toHaveTextContent(note);
    expect(backend.count("backup_now")).toBe(1);
    await change(false);
    expect(group("Dossier")).not.toHaveTextContent(note);
    expect(backend.count("backup_now")).toBe(2);
    await change(true);
    expect(group("Dossier")).toHaveTextContent(note);
    expect(backend.count("backup_now")).toBe(3);
  });

  it("still backs up to the new folder when « Sauvegarder maintenant » is refused meanwhile", async () => {
    const backend = mockSettingsBackup({ in_progress: false });
    const { user } = await openBackupSection();
    backend.answers.backup_now = fail(IN_PROGRESS);
    await user.click(button("Changer…"));
    await user.click(await screen.findByRole("menuitem", { name: "Dans un autre dossier…" }));
    await flush();
    await user.click(button(NOW));
    await flush();
    expect(backend.count("backup_now")).toBe(2);
    backend.answers = {};
    const answer = deferred<unknown>();
    backend.answers.backup_now = () => answer.promise;
    await finished(backend, { kind: "ok" });
    expect(backend.count("backup_now")).toBe(3);
    // Only the copy in the new folder counts.
    expect(within(group("État")).queryByText("Sauvegarde terminée")).toBeNull();
    await act(async () => answer.resolve({ kind: "ok" }));
    expect(within(group("État")).getByText("Sauvegarde terminée")).toBeInTheDocument();
    await finished(backend, { kind: "ok" });
    expect(backend.count("backup_now")).toBe(3);
  });

  it("does not wait for ever for the end of what refused it", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    backend.answers.backup_now = fail(IN_PROGRESS);
    await user.click(button("Changer…"));
    await user.click(await screen.findByRole("menuitem", { name: "Dans un autre dossier…" }));
    await flush();
    backend.answers = {};
    // No `backup_finished`: only a status with nothing running.
    await changed(backend, {});
    await flush(IDLE_GRACE_MS + 100);
    expect(backend.count("backup_now")).toBe(2);

    backend.answers.backup_now = fail(IN_PROGRESS);
    await user.click(button(NOW));
    await flush();
    await changed(backend, {});
    await flush(IDLE_GRACE_MS + 100);
    expect(backend.count("backup_now")).toBe(3);
    // A scheduled one, later: not what was asked for.
    await finished(backend, { kind: "ok" });
    expect(within(group("État")).queryByText("Sauvegarde terminée")).toBeNull();
  });

  it("backs up again when the folder changes during a backup of this window", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    const answer = deferred<unknown>();
    backend.answers.backup_now = () => answer.promise;
    await user.click(button(NOW));
    await user.click(button("Changer…"));
    await user.click(await screen.findByRole("menuitem", { name: "Dans un autre dossier…" }));
    await flush();
    expect(backend.count("backup_now")).toBe(1);
    backend.answers = {};
    await act(async () => answer.resolve({ kind: "ok" }));
    await flush();
    expect(backend.count("backup_now")).toBe(2);
  });

  it("opens one panel at a time, and says nothing when it is cancelled", async () => {
    const backend = mockSettingsBackup(NO_FOLDER);
    const { user } = await openBackupSection();
    const panel = deferred<unknown>();
    backend.answers.backup_pick_folder = () => panel.promise;
    await user.click(button("Choisir dans iCloud Drive…"));
    expect(button("Choisir un dossier…")).toHaveAttribute("aria-disabled", "true");
    await user.click(button("Choisir un dossier…"));
    expect(backend.count("backup_pick_folder")).toBe(1);
    act(() => (document.activeElement as HTMLElement).blur());
    await act(async () => panel.resolve({ kind: "cancelled" }));
    expect(button("Choisir dans iCloud Drive…")).toHaveFocus();
    expect(backend.count("backup_now")).toBe(0);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    [
      { kind: "validation", field: "folder", key: "backup.folder_in_container" },
      "Ce dossier est réservé aux données de Harvey.",
    ],
    [{ kind: "storage" }, "Le dossier n’a pas pu être enregistré. Réessayez."],
  ])("shows the error of the panel, before and after a folder is set: %o", async (error, message) => {
    const backend = mockSettingsBackup(NO_FOLDER);
    const { user } = await openBackupSection();
    backend.answers.backup_pick_folder = fail(error);
    await user.click(button("Choisir un dossier…"));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    await changed(backend, { folder_state: "ok", folder: { name: "Copies", kind: "local" }, alert: null });
    expect(group("Dossier")).toHaveTextContent("Ce dossier est sur le disque de ce Mac.");
    await user.click(button("Changer…"));
    await user.click(await screen.findByRole("menuitem", { name: "Dans un autre dossier…" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(group("Dossier")).toHaveTextContent("Copies");
  });

  it("raises the banner when the database is in maintenance", async () => {
    const backend = mockSettingsBackup(NO_FOLDER);
    const { user } = await openBackupSection();
    backend.maintenance = { active: true, restart_required: false };
    backend.answers.backup_pick_folder = fail({ kind: "maintenance" });
    await user.click(button("Choisir un dossier…"));
    expect(await screen.findByText("Maintenance en cours")).toBeInTheDocument();
  });

  it("explains why iCloud Drive cannot be chosen, and does nothing", async () => {
    const backend = mockSettingsBackup({ ...NO_FOLDER, icloud_available: false });
    const { user } = await openBackupSection();
    const icloud = button("Choisir dans iCloud Drive…");
    expect(icloud).toHaveAttribute("aria-disabled", "true");
    expect(icloud).toHaveAccessibleDescription(/^iCloud Drive n’est pas activé sur ce Mac/);
    await user.click(icloud);
    await changed(backend, { folder_state: "ok", folder: { name: "Copies", kind: "external" }, alert: null });
    await user.click(button("Changer…"));
    const entry = await screen.findByRole("menuitem", { name: /^Dans iCloud Drive/ });
    expect(entry).toHaveAttribute("aria-disabled", "true");
    await user.click(entry);
    expect(backend.count("backup_pick_folder")).toBe(0);
  });
});

describe("the list", () => {
  const rows = () => within(group("Sauvegardes")).getAllByRole("listitem");

  it("shows the five newest, their details, and how many there are", async () => {
    const backend = mockSettingsBackup();
    backend.files = [
      makeFile("0"),
      makeFile("1", { verified: false, download: "evicted" }),
      makeFile("2", { download: "downloading" }),
      ...["3", "4", "5", "6"].map((id) => makeFile(id)),
    ];
    const { user } = await openBackupSection();
    expect(rows()).toHaveLength(5);
    expect(rows()[0]).toHaveTextContent("30/12/2026 à 18:4012,4 Mo ·Vérifiée");
    expect(rows()[1]).toHaveTextContent("Non vérifiée par ce Mac ·Dans iCloud, à télécharger");
    expect(rows()[2]).toHaveTextContent("Téléchargement en cours");
    expect(
      within(rows()[0] as HTMLElement).getByRole("button", { name: "Restaurer la sauvegarde du 30/12/2026 à 18:40" }),
    ).toHaveTextContent("Restaurer…");
    await user.click(button("Voir les 7 sauvegardes…"));
  });

  it("says when the folder has none, with no link", async () => {
    const backend = mockSettingsBackup();
    backend.files = [];
    await openBackupSection();
    expect(group("Sauvegardes")).toHaveTextContent("Aucune sauvegarde dans ce dossier pour le moment.");
  });

  it("moves the focus to its title when the focused backup is deleted, and keeps it otherwise", async () => {
    const backend = mockSettingsBackup();
    backend.files = [makeFile("a"), makeFile("b", { created_at: "2026-12-29T10:00:00Z" })];
    await openBackupSection();
    const second = button("Restaurer la sauvegarde du 29/12/2026 à 11:00");
    act(() => second.focus());
    backend.files = [makeFile("new", { created_at: "2026-12-31T10:00:00Z" }), ...backend.files];
    await changed(backend, {});
    expect(second).toHaveFocus();
    backend.files = backend.files.slice(0, 2);
    await changed(backend, {});
    expect(screen.getByRole("heading", { name: "Sauvegardes" })).toHaveFocus();
  });

  it("has its own error for an unreachable folder: the rest still works, and « Réessayer » reads both again", async () => {
    const backend = mockSettingsBackup(UNREACHABLE);
    backend.answers.backup_list = fail(UNREACHABLE_ERROR);
    const { user } = await openBackupSection();
    expect(group("Sauvegardes")).toHaveTextContent("le dossier de sauvegarde est inaccessible.");
    expect(group("État")).toHaveTextContent("Le dossier de sauvegarde est inaccessible");

    const field = screen.getByRole("textbox", { name: "Sauvegarder toutes les, en heures" });
    await user.clear(field);
    await user.type(field, "6{Enter}");
    await waitFor(() => expect(backend.settings["backup.interval_hours"]).toBe(6));
    await user.click(button("Enregistrer dans un fichier…"));
    expect(await within(group("Clé de secours")).findByText("Clé enregistrée dans le fichier.")).toBeInTheDocument();
    expect(button("Changer…")).toBeEnabled();
    expect(button("Exporter…")).toBeEnabled();

    backend.answers = {};
    backend.status = { ...backend.status, alert: null, folder_state: "ok" };
    await user.click(within(group("Sauvegardes")).getByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(group("État")).toHaveTextContent("Vos données sont sauvegardées");
  });

  it("comes back with the disk, when the window is focused again", async () => {
    const backend = mockSettingsBackup(UNREACHABLE);
    backend.answers.backup_list = fail(UNREACHABLE_ERROR);
    await openBackupSection();
    backend.answers = {};
    backend.status = { ...backend.status, alert: null, folder_state: "ok" };
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(group("État")).toHaveTextContent("Vos données sont sauvegardées");
  });

  it("keeps its error, and the focus on « Réessayer », while it is read again", async () => {
    const backend = mockSettingsBackup(UNREACHABLE);
    backend.answers.backup_list = fail(UNREACHABLE_ERROR);
    const { user } = await openBackupSection();
    const retry = within(group("Sauvegardes")).getByRole("button", { name: "Réessayer" });
    act(() => retry.focus());
    const answer = deferred<unknown>();
    backend.answers.backup_list = () => answer.promise;
    const reads = backend.count("backup_list");
    act(() => void window.dispatchEvent(new Event("focus")));
    await flush();
    expect(backend.count("backup_list")).toBe(reads + 1);
    expect(group("Sauvegardes")).toHaveTextContent("le dossier de sauvegarde est inaccessible.");
    expect(retry).toHaveFocus();
    await user.click(retry);
    expect(retry).toHaveFocus();
    expect(retry).toHaveAttribute("aria-disabled", "true");
    await act(async () => answer.resolve([makeFile("a")]));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.getByRole("heading", { name: "Sauvegardes" })).toHaveFocus();
  });

  it("shows another read error in its own words", async () => {
    const backend = mockSettingsBackup();
    backend.answers.backup_list = fail({ kind: "internal" });
    await openBackupSection();
    expect(group("Sauvegardes")).toHaveTextContent("Une erreur inattendue est survenue. Réessayez dans un instant.");
  });
});

describe("schedule and retention", () => {
  const field = (name: string) => screen.getByRole("textbox", { name });
  const HOURS = "Sauvegarder toutes les, en heures";
  const DAILY = "Puis une par jour pendant, en jours";

  it("accepts the whole numbers of the range only", () => {
    const range = { min: 1, max: 8760 };
    expect(["1", " 8 760 ", "8760"].map((text) => parseEntry(text, range))).toEqual([1, 8760, 8760]);
    for (const text of ["", "0", "8761", "4,5", "4.5", "-1", "1e3", "abc"]) expect(parseEntry(text, range)).toBeNull();
  });

  it.each(["", "0", "169", "4,5"])("keeps « %s » in the field with its message, and writes nothing", async (text) => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    await user.clear(field(HOURS));
    if (text) await user.type(field(HOURS), text);
    await user.tab();
    expect(field(HOURS)).toHaveValue(text);
    expect(field(HOURS)).toBeInvalid();
    expect(field(HOURS)).toHaveAccessibleDescription(/Saisissez un nombre entier entre 1 et 168\.$/);
    expect(backend.settings["backup.interval_hours"]).toBe(4);
    // The next valid entry clears it.
    await user.clear(field(HOURS));
    await user.type(field(HOURS), "12");
    expect(field(HOURS)).toBeValid();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(backend.settings["backup.interval_hours"]).toBe(12));
  });

  it("writes the interval once, says so, and reads the next backup again", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    const reads = backend.count("backup_status");
    await user.clear(field(HOURS));
    await user.type(field(HOURS), "1{Enter}");
    await intervalChanged();
    await announced("Sauvegarder toutes les : enregistré");
    await user.tab();
    await waitFor(() => expect(backend.count("backup_status")).toBe(reads + 1));
    expect(backend.argsOf("settings_update")).toEqual([{ key: "backup.interval_hours", value: 1 }]);
    expect(group("Planification")).toHaveTextContent(/Enregistré.*heure$/);
  });

  it("writes what was typed when the section changes from the keyboard, and asks first for a lower retention", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    const nextSection = "{Meta>}{Shift>}[BracketRight]{/Shift}{/Meta}";
    await user.clear(field(DAILY));
    await user.type(field(DAILY), "7");
    await user.keyboard(nextSection);
    const dialog = await screen.findByRole("alertdialog");
    expect(screen.getByRole("tab", { name: "Sauvegarde", hidden: true })).toHaveAttribute("aria-selected", "true");
    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(field(DAILY)).toHaveFocus());
    await user.clear(field(HOURS));
    await user.type(field(HOURS), "8");
    await user.keyboard(nextSection);
    await waitFor(() => expect(backend.settings["backup.interval_hours"]).toBe(8));
    expect(screen.getByRole("tab", { name: "Connecteur Claude" })).toHaveAttribute("aria-selected", "true");
  });

  it("reads the next backup again when the interval is written by a change of section", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    const written = deferred<null>();
    let writes = 0;
    backend.answers.settings_update = ({ key }: { key: string }) => {
      if (key !== "backup.interval_hours") return null;
      writes += 1;
      return written.promise;
    };
    await user.clear(field(HOURS));
    await user.type(field(HOURS), "8");
    await user.keyboard("{Meta>}{Shift>}[BracketRight]{/Shift}{/Meta}");
    await waitFor(() => expect(writes).toBe(1));
    expect(screen.queryByRole("textbox", { name: HOURS })).toBeNull();
    await act(async () => written.resolve(null));
    const reads = backend.count("backup_status");
    await intervalChanged();
    await user.keyboard("{Meta>}{Shift>}[BracketLeft]{/Shift}{/Meta}");
    await screen.findByRole("textbox", { name: HOURS });
    await waitFor(() => expect(backend.count("backup_status")).toBe(reads + 1));
  });

  it("puts the saved value back with Échap", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    await user.type(field(HOURS), "999{Enter}");
    expect(field(HOURS)).toBeInvalid();
    await user.keyboard("{Escape}");
    expect(field(HOURS)).toHaveValue("4");
    expect(field(HOURS)).toBeValid();
    await user.tab();
    expect(backend.count("settings_update")).toBe(0);
  });

  it("warns above 48 hours, as soon as it is typed and while it is saved", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    const note = /Au-delà de 48 heures, Harvey affichera une alerte/;
    await user.clear(field(HOURS));
    await user.type(field(HOURS), "48");
    expect(field(HOURS)).not.toHaveAccessibleDescription(note);
    await user.clear(field(HOURS));
    await user.type(field(HOURS), "72");
    expect(field(HOURS)).toHaveAccessibleDescription(note);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(backend.settings["backup.interval_hours"]).toBe(72));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await user.clear(field(HOURS));
    await user.type(field(HOURS), "4");
    expect(field(HOURS)).toHaveAccessibleDescription(note);
  });

  it("rolls back and explains a write that fails, and raises the banner for maintenance", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    backend.answers.settings_update = fail({ kind: "storage" });
    await user.clear(field(HOURS));
    await user.type(field(HOURS), "6{Enter}");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(field(HOURS)).toHaveValue("4");
    backend.maintenance = { active: true, restart_required: false };
    backend.answers.settings_update = fail({ kind: "maintenance" });
    await user.clear(field(HOURS));
    await user.type(field(HOURS), "6{Enter}");
    expect(await screen.findByText("Maintenance en cours")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(field(HOURS)).toHaveValue("4");
  });

  it("raises a retention value without a question", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    await user.clear(field(DAILY));
    await user.type(field(DAILY), "60{Enter}");
    await waitFor(() => expect(backend.settings["backup.retention.daily_days"]).toBe(60));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks before it lowers one: « Annuler » puts the saved value back, the other button writes", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    const lower = async () => {
      await user.clear(field(DAILY));
      await user.type(field(DAILY), "7");
      await user.keyboard("{Enter}");
      return screen.findByRole("alertdialog", { name: "Garder moins de sauvegardes\u00a0?" });
    };
    const dialog = await lower();
    expect(within(dialog).getByRole("button", { name: "Annuler" })).toHaveFocus();
    expect(backend.count("settings_update")).toBe(0);
    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(field(DAILY)).toHaveFocus());
    expect(field(DAILY)).toHaveValue("30");

    await user.click(within(await lower()).getByRole("button", { name: "Garder moins de sauvegardes" }));
    await waitFor(() => expect(backend.settings["backup.retention.daily_days"]).toBe(7));
    await waitFor(() => expect(field(DAILY)).toHaveFocus());
    expect(field(DAILY)).toHaveValue("7");
    expect(backend.count("settings_update")).toBe(1);
  });

  it.each(["the field is focused", "the question is already open"])(
    "keeps the section asked for by the main window until the question is answered, when %s",
    async (when) => {
      const backend = mockSettingsBackup();
      const { user } = await openBackupSection();
      const question = () => screen.findByRole("alertdialog", { name: "Garder moins de sauvegardes\u00a0?" });
      const tab = (name: string) => screen.getByRole("tab", { name, hidden: true });
      await user.clear(field(DAILY));
      await user.type(field(DAILY), "7");
      if (when === "the question is already open") {
        await user.keyboard("{Enter}");
        await question();
      }
      await act(() => events.settingsNavigate.emit({ section: "general" }));
      const dialog = await question();
      expect(tab("Sauvegarde")).toHaveAttribute("aria-selected", "true");

      await user.click(within(dialog).getByRole("button", { name: "Garder moins de sauvegardes" }));
      await waitFor(() => expect(tab("Général")).toHaveFocus());
      expect(tab("Général")).toHaveAttribute("aria-selected", "true");
      expect(backend.settings["backup.retention.daily_days"]).toBe(7);
    },
  );

  describe("a section asked for by the main window", () => {
    const tab = (name: string) => screen.getByRole("tab", { name, hidden: true });
    const question = () => screen.findByRole("alertdialog", { name: "Garder moins de sauvegardes\u00a0?" });
    const ask = (section: "general" | "about" | "backup") => act(() => events.settingsNavigate.emit({ section }));

    async function typeLower() {
      const backend = mockSettingsBackup();
      const { user } = await openBackupSection();
      await user.clear(field(DAILY));
      await user.type(field(DAILY), "7");
      const answer = async (name: string) => user.click(within(await question()).getByRole("button", { name }));
      return { backend, user, answer };
    }

    it("shows after « Annuler », which gives up the value only", async () => {
      const { backend, answer } = await typeLower();
      await ask("general");
      await answer("Annuler");
      await waitFor(() => expect(tab("Général")).toHaveFocus());
      expect(tab("Général")).toHaveAttribute("aria-selected", "true");
      expect(backend.count("settings_update")).toBe(0);
    });

    it("is the last one asked for", async () => {
      const { answer } = await typeLower();
      await ask("general");
      await question();
      await ask("about");
      await answer("Annuler");
      await waitFor(() => expect(tab("À propos")).toHaveFocus());
      expect(tab("À propos")).toHaveAttribute("aria-selected", "true");
    });

    it("leaves the field and its value alone when it is the one on screen", async () => {
      const { backend } = await typeLower();
      await ask("backup");
      await flush();
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(field(DAILY)).toHaveFocus();
      expect(field(DAILY)).toHaveValue("7");
      expect(backend.count("settings_update")).toBe(0);
    });

    it("gives up the one that waited when the one on screen is asked for", async () => {
      const { answer } = await typeLower();
      await ask("general");
      await question();
      await ask("backup");
      expect(await question()).toBeInTheDocument();
      await answer("Annuler");
      await waitFor(() => expect(field(DAILY)).toHaveFocus());
      await flush();
      expect(tab("Sauvegarde")).toHaveAttribute("aria-selected", "true");
    });

    it("shows when a maintenance closes the question, and nothing is written", async () => {
      const { backend } = await typeLower();
      await ask("general");
      await question();
      backend.maintenance = { active: true, restart_required: false };
      await act(() => events.maintenanceChanged.emit(backend.maintenance));
      await waitFor(() => expect(tab("Général")).toHaveFocus());
      expect(tab("Général")).toHaveAttribute("aria-selected", "true");
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(backend.count("settings_update")).toBe(0);
    });
  });
});

it("reads the dates of the status in the words of the design", async () => {
  mockSettingsBackup({
    last_success_at: ago(5 * 24 * HOUR),
    next_scheduled_at: new Date(Date.now() + 1000 * 60).toISOString(),
  });
  await openBackupSection();
  expect(group("État")).toHaveTextContent(/Dernière sauvegarde\d\d\/\d\d\/\d{4} à \d\d:\d\d/);
  expect(group("État")).toHaveTextContent(/Prochaine sauvegarde(aujourd’hui|demain) à/);
  expect(group("État")).toHaveTextContent("ProtectionChiffré");
});
