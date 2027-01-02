import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppError, RestorePreview_Serialize as RestorePreview, RestoreWarning_Serialize } from "@/bindings";
import type { BackupStatus } from "@/lib/backup/status";
import { PROGRESS_DELAY_MS } from "@/lib/backup/useBackupRun";
import { events } from "@/lib/ipc";
import { deferred } from "@/test/autosave";
import {
  announced,
  FAKE_KEY,
  fail,
  flush,
  liveRegion,
  makeFile,
  mockSettingsBackup,
  openBackupSection,
} from "@/test/settingsBackup";
import { teardownTauriMocks } from "@/test/tauri";
import { registerRestoreDone } from "./doneSlot";
import { READ_MS } from "./machine";
import { countLines } from "./PreviewParts";
import { SAY_PHASE_MS } from "./RestoreWizard";
import { HOLD_MS } from "./useRestore";

beforeEach(() => {
  // jsdom has no layout.
  Element.prototype.scrollIntoView = () => {};
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  await teardownTauriMocks();
  vi.restoreAllMocks();
});

const NO_FOLDER: Partial<BackupStatus> = {
  folder_configured: false,
  folder_state: "not_set",
  folder: null,
  alert: "folder_not_set",
};
const WRONG: AppError = { kind: "validation", field: "backup", key: "backup.wrong_key_or_damaged" };
const REFUSED: AppError = { kind: "permission_denied", resource: "backup_key" };
const CANCELLED: AppError = { kind: "conflict", key: "backup.restore_cancelled" };

const CHOOSE = "Restaurer une sauvegarde";
const PREPARE = "Préparation de la sauvegarde";
const KEY = "Saisissez votre clé de secours";
const PREVIEW = "Sauvegarde du 28/12/2026 à 18:22";
const CONFIRM = "Restaurer cette sauvegarde\u00a0?";
const RESTORING = "Restauration en cours…";
const DONE = "Restauration terminée";
const RESTART = "Rouvrez Harvey pour terminer";
const OTHER = "Choisir une autre sauvegarde";
const FILE = "Choisir un fichier…";
const ROW = "Restaurer la sauvegarde du 30/12/2026 à 18:40";

const makePreview = (extra: Partial<RestorePreview> = {}): RestorePreview => ({
  prepared_id: "p1",
  expires_at: "2026-12-31T09:00:00Z",
  created_at: "2026-12-28T17:22:00Z",
  app_version: "1.2.0",
  schema_version: 9,
  will_migrate: false,
  record_counts: [
    { table: "change_log", count: 812 },
    { table: "client", count: 24 },
    { table: "company", count: 1 },
    { table: "contact_point", count: 1041 },
    { table: "person", count: 0 },
    { table: "zz_unknown", count: 3 },
  ],
  warnings: [],
  ...extra,
});
const invoices = (count: number): RestoreWarning_Serialize => ({
  kind: "invoices_after_backup",
  count,
  items: Array.from({ length: count }, (_, i) => ({
    reference: `F-2026-${String(100 + i)}`,
    date: "2026-12-29",
    label: `Client ${i + 1}`,
  })),
});
const calendar: RestoreWarning_Serialize = {
  kind: "calendar_items_after_backup",
  count: 2,
  items: [
    { reference: "Audience", date: "2026-12-30T09:00:00Z", label: "TJ Lyon" },
    { reference: "Rendez-vous", date: null, label: null },
  ],
};

/** Réglages › Sauvegarde with three backups, and commands that all succeed. */
async function setup(status: Partial<BackupStatus> = {}, preview = makePreview()) {
  const backend = mockSettingsBackup(status);
  backend.files = [
    makeFile("a"),
    makeFile("b", { created_at: "2026-12-29T10:00:00Z", verified: false }),
    makeFile("c", { created_at: "2026-12-28T17:22:00Z", download: "evicted" }),
  ];
  backend.answers.backup_restore_prepare = () => preview;
  return { backend, ...(await openBackupSection()) };
}

const dialog = () => screen.getByRole("dialog");
const step = (name: string) => screen.findByRole("heading", { name }, { timeout: 2500 });
const button = (name: string) => within(dialog()).getByRole("button", { name });
const openButton = () =>
  within(screen.getByRole("group", { name: "État" })).getByRole("button", { name: "Restaurer…" });
const field = () => screen.getByRole("textbox", { name: "Clé de secours" });
const closed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
const progress = (phase: "download" | "decrypt" | "check" | "migrate", pct: number | null) =>
  act(() => events.backupRestoreProgress.emit({ phase, pct }));
const maintenance = (active: boolean, restart_required = false) =>
  act(() => events.maintenanceChanged.emit({ active, restart_required }));
const noViolation = async () => {
  const { violations } = await axe.run(dialog(), {
    rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
  });
  expect(violations.map((v) => v.id)).toEqual([]);
};

type User = ReturnType<typeof userEvent.setup>;
async function toPreview(user: User, title = PREVIEW) {
  await user.click(openButton());
  await user.click(button("Continuer"));
  await step(title);
}
async function toConfirm(user: User) {
  await toPreview(user);
  await user.click(button("Continuer"));
  await step(CONFIRM);
  await flush(READ_MS);
}
async function toKey(user: User, backend: Awaited<ReturnType<typeof setup>>["backend"], error: AppError = WRONG) {
  backend.answers.backup_restore_prepare = fail(error);
  await user.click(openButton());
  await user.click(button("Continuer"));
  await step(KEY);
}

describe("the whole way", () => {
  it("restores the selected backup, and gives the focus back to the status card", async () => {
    const { backend, user } = await setup();
    await user.click(openButton());
    expect(await step(CHOOSE)).toHaveFocus();
    const radios = within(dialog()).getAllByRole("radio");
    expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    expect(screen.getByRole("radio", { name: "28/12/2026 à 18:22" })).toHaveAccessibleDescription(
      /12,4\sMo.*Vérifiée.*Dans iCloud, à télécharger/,
    );
    await noViolation();
    await user.click(screen.getByText("28/12/2026 à 18:22", { selector: "[role=dialog] p" }));
    await user.click(button("Continuer"));

    expect(await step(PREVIEW)).toHaveFocus();
    expect(backend.argsOf("backup_restore_prepare")).toEqual([{ source: { kind: "listed", id: "c" } }]);
    await noViolation();
    await user.click(button("Continuer"));

    await step(CONFIRM);
    expect(button("Annuler")).toHaveFocus();
    expect(dialog()).toHaveTextContent(PREVIEW);
    expect(dialog()).toHaveTextContent("Le texte en cours de saisie dans la fenêtre principale sera perdu.");
    await noViolation();
    expect(backend.count("backup_restore_commit")).toBe(0);
    await flush(READ_MS);
    await user.dblClick(button("Restaurer"));

    expect(await step(DONE)).toHaveFocus();
    expect(backend.argsOf("backup_restore_commit")).toEqual([{ preparedId: "p1" }]);
    expect(dialog()).toHaveTextContent("Vos données sont celles du 28/12/2026 à 18:22.");
    expect(within(dialog()).getAllByRole("button")).toHaveLength(1);
    await noViolation();
    await user.click(button("Fermer"));
    await closed();
    expect(openButton()).toHaveFocus();
    expect(backend.count("backup_restore_cancel")).toBe(0);
  });

  it("starts from a row, which says it is busy, and gives it the focus back", async () => {
    const { backend, user } = await setup();
    const answer = deferred<RestorePreview>();
    backend.answers.backup_restore_prepare = () => answer.promise;
    const row = screen.getByRole("button", { name: ROW });
    await user.click(row);
    expect(row).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(openButton());
    expect(screen.queryByRole("dialog")).toBeNull();
    await step(PREPARE);
    expect(dialog()).toHaveTextContent("30/12/2026 à 18:40");
    await act(async () => answer.resolve(makePreview()));
    await step(PREVIEW);
    await user.keyboard("{Escape}");
    await closed();
    expect(row).toHaveFocus();
    expect(backend.count("backup_restore_cancel")).toBe(1);
  });

  it("opens at once on the result of a fast prepare", async () => {
    const { user } = await setup();
    await user.click(screen.getByRole("button", { name: ROW }));
    expect(await step(PREVIEW)).toHaveFocus();
  });

  it("goes back from the confirmation, and to another backup", async () => {
    const { backend, user } = await setup();
    await toConfirm(user);
    await user.click(button("Retour"));
    await step(PREVIEW);
    await user.click(button(OTHER));
    expect(await step(CHOOSE)).toHaveFocus();
    expect(backend.count("backup_restore_cancel")).toBe(1);
    expect(backend.count("backup_restore_commit")).toBe(0);
  });

  it("does not restore on the second click of a double-click on « Continuer »", async () => {
    const { backend, user } = await setup();
    await toPreview(user);
    // The second click lands where « Restaurer » has just come. Each counts as a first one: WebKit may do so.
    fireEvent.click(button("Continuer"), { detail: 1 });
    const restore = button("Restaurer");
    fireEvent.click(restore, { detail: 1 });
    fireEvent.click(restore, { detail: 1 });
    await flush(50);
    expect(screen.getByRole("heading", { name: CONFIRM })).toBeInTheDocument();
    expect(restore).not.toHaveAttribute("aria-disabled");
    expect(backend.count("backup_restore_commit")).toBe(0);

    await flush(READ_MS);
    await user.click(restore);
    await step(DONE);
    expect(backend.count("backup_restore_commit")).toBe(1);
  });

  it("does not go on, nor cancel, on a held ↩", async () => {
    const { backend, user } = await setup();
    openButton().focus();
    await user.keyboard("{Enter>5/}");
    await step(CHOOSE);
    await flush();
    expect(backend.count("backup_restore_prepare")).toBe(0);
    await user.keyboard("{Enter}");
    await step(PREVIEW);
    button("Continuer").focus();
    // The focus goes to « Annuler » of the confirmation.
    await user.keyboard("{Enter>5/}");
    await step(CONFIRM);
    expect(button("Annuler")).toHaveFocus();
    expect(backend.count("backup_restore_cancel")).toBe(0);
  });

  it("ignores a click beside the dialog", async () => {
    const { user } = await setup();
    await user.click(openButton());
    await step(CHOOSE);
    const overlay = document.querySelector("[data-slot=dialog-overlay]") as HTMLElement;
    fireEvent.pointerDown(overlay);
    fireEvent.click(overlay);
    await flush();
    expect(dialog()).toBeInTheDocument();
  });
});

describe("choosing", () => {
  it("moves with the arrows, and ↩ continues", async () => {
    const { backend, user } = await setup();
    await user.click(openButton());
    await user.tab();
    // Held for a moment, as a real key is: the selection follows the focus.
    await user.keyboard("{ArrowDown>}");
    await waitFor(() => expect(screen.getByRole("radio", { name: "29/12/2026 à 11:00" })).toBeChecked());
    await user.keyboard("{/ArrowDown}");
    await user.keyboard("{Enter}");
    await step(PREVIEW);
    expect(backend.argsOf("backup_restore_prepare")).toEqual([{ source: { kind: "listed", id: "b" } }]);
  });

  it("keeps the selected backup when a newer one comes", async () => {
    const { backend, user } = await setup();
    await user.click(openButton());
    await step(CHOOSE);
    backend.files = [makeFile("new", { created_at: "2026-12-31T07:12:00Z" }), ...backend.files];
    await act(() => events.backupChanged.emit());
    expect(await screen.findByRole("radio", { name: "31/12/2026 à 08:12" })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: "30/12/2026 à 18:40" })).toBeChecked();
  });

  it("selects no other backup when the selected one is deleted", async () => {
    const { backend, user } = await setup();
    await user.click(openButton());
    await step(CHOOSE);
    await user.click(screen.getByRole("radio", { name: "28/12/2026 à 18:22" }));
    backend.files = backend.files.filter(({ id }) => id !== "c");
    await act(() => events.backupChanged.emit());
    await waitFor(() => expect(screen.getAllByRole("radio")).toHaveLength(2));
    for (const radio of screen.getAllByRole("radio")) expect(radio).not.toBeChecked();
    expect(button("Continuer")).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter}");
    expect(backend.count("backup_restore_prepare")).toBe(0);

    await user.click(screen.getByRole("radio", { name: "29/12/2026 à 11:00" }));
    await user.click(button("Continuer"));
    await step(PREVIEW);
    expect(backend.argsOf("backup_restore_prepare")).toEqual([{ source: { kind: "listed", id: "b" } }]);
  });

  it("without a folder, offers a file, which goes straight on", async () => {
    const { backend, user } = await setup(NO_FOLDER);
    let picked: unknown = null;
    backend.answers.backup_restore_pick_file = () => picked;
    await user.click(openButton());
    await step(CHOOSE);
    expect(dialog()).toHaveTextContent("Aucun dossier de sauvegarde n’est choisi sur ce Mac.");
    expect(within(dialog()).queryByRole("button", { name: "Continuer" })).toBeNull();
    await user.click(button(FILE));
    await waitFor(() => expect(button(FILE)).not.toHaveAttribute("aria-busy"));
    expect(backend.count("backup_restore_prepare")).toBe(0);

    picked = { token: "t1", file_name: "Harvey-20261228.harvey-backup" };
    const answer = deferred<RestorePreview>();
    backend.answers.backup_restore_prepare = () => answer.promise;
    await user.click(button(FILE));
    await step(PREPARE);
    expect(dialog()).toHaveTextContent("Harvey-20261228.harvey-backup");
    expect(backend.argsOf("backup_restore_prepare")).toEqual([{ source: { kind: "picked", token: "t1" } }]);
  });

  it.each([
    [{ kind: "conflict", key: "backup.restore_in_progress" }, /Un panneau de fichiers est déjà ouvert/],
    [{ kind: "storage" }, /Une erreur inattendue/],
    [{ kind: "maintenance" }, /Harvey est en maintenance/],
  ] as [AppError, RegExp][])("stays when the panel cannot open: %j", async (error, text) => {
    const { backend, user } = await setup();
    backend.answers.backup_restore_pick_file = fail(error);
    await user.click(openButton());
    await user.click(button(FILE));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent(text);
    expect(screen.getAllByRole("radio", { name: /2026/ })).toHaveLength(3);
  });

  it("forgets the panel when the wizard was closed", async () => {
    const { backend, user } = await setup();
    const answer = deferred<unknown>();
    backend.answers.backup_restore_pick_file = () => answer.promise;
    await user.click(openButton());
    await user.click(button(FILE));
    expect(button(FILE)).toHaveAttribute("aria-busy", "true");
    await user.click(button("Continuer"));
    await user.click(button("Annuler"));
    await closed();
    await act(async () => answer.resolve({ token: "t1", file_name: "x" }));
    await flush();
    expect(backend.count("backup_restore_prepare")).toBe(0);
  });

  it("says that the folder is unreachable, and reads it again", async () => {
    const { backend, user } = await setup();
    backend.answers.backup_list = fail({
      kind: "validation",
      field: "folder",
      key: "backup.folder_unreachable",
    });
    await act(() => events.backupChanged.emit());
    await screen.findByText(/La liste ne peut pas s’afficher/);
    await user.click(openButton());
    await step(CHOOSE);
    expect(dialog()).toHaveTextContent("Rebranchez le disque et réessayez, ou choisissez un fichier.");
    await noViolation();
    delete backend.answers.backup_list;
    await user.click(button("Réessayer"));
    expect(await screen.findAllByRole("radio", { name: /2026/ })).toHaveLength(3);
    expect(screen.getByRole("heading", { name: CHOOSE })).toHaveFocus();
  });

  it("says that the folder is empty, or that it cannot be read", async () => {
    const { backend, user } = await setup();
    backend.files = [];
    await act(() => events.backupChanged.emit());
    await user.click(openButton());
    await waitFor(() => expect(dialog()).toHaveTextContent("Ce dossier ne contient aucune sauvegarde."));
    backend.answers.backup_list = fail({ kind: "not_found" });
    await act(() => events.backupChanged.emit());
    await waitFor(() => expect(dialog()).toHaveTextContent("Une erreur inattendue est survenue."));
    expect(button("Réessayer")).toBeInTheDocument();
  });

  it("waits for the list", async () => {
    const backend = mockSettingsBackup();
    backend.answers.backup_list = () => new Promise(() => {});
    const { user } = await openBackupSection();
    await user.click(openButton());
    await step(CHOOSE);
    expect(button("Continuer")).toHaveAttribute("aria-disabled", "true");
    await user.click(button("Continuer"));
    expect(backend.count("backup_restore_prepare")).toBe(0);
  });
});

describe("the prepare", () => {
  const preparing = async () => {
    const opened = await setup();
    const answer = deferred<RestorePreview>();
    opened.backend.answers.backup_restore_prepare = () => answer.promise;
    await opened.user.click(openButton());
    await opened.user.click(button("Continuer"));
    return { ...opened, answer };
  };
  const bar = () => within(dialog()).getByRole("progressbar");

  it("shows nothing at first, then its progress, each sentence for a while", async () => {
    const { answer } = await preparing();
    expect(button("Continuer")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("heading", { name: PREPARE })).toBeNull();
    expect(await step(PREPARE)).toHaveFocus();
    expect(bar()).toHaveAccessibleName("Préparation…");
    expect(bar()).not.toHaveAttribute("aria-valuenow");
    await noViolation();

    await progress("download", 42);
    expect(bar()).toHaveAccessibleName("Préparation…");
    await waitFor(() => expect(bar()).toHaveAccessibleName("Téléchargement depuis iCloud…"));
    expect(bar()).toHaveAttribute("aria-valuenow", "42");
    expect(dialog()).toHaveTextContent(/42\s%/);
    await progress("download", 30);
    expect(bar()).toHaveAttribute("aria-valuenow", "42");

    // « Déchiffrement… » ends before its turn.
    await progress("decrypt", 50);
    await progress("check", null);
    const seen = new Set<string | null>();
    await waitFor(() => {
      seen.add(bar().getAttribute("aria-label"));
      expect(bar()).toHaveAccessibleName("Vérification…");
    });
    expect(seen).not.toContain("Déchiffrement…");
    expect(dialog()).not.toHaveTextContent("%");

    const since = Date.now();
    await act(async () => answer.resolve(makePreview()));
    expect(bar()).toBeInTheDocument();
    await step(PREVIEW);
    expect(Date.now() - since).toBeGreaterThan(HOLD_MS / 2);
  });

  it("does not wait for a clock that was set back", async () => {
    const { answer } = await preparing();
    await step(PREPARE);
    const now = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => now() - 600_000);
    await act(async () => answer.resolve(makePreview()));
    await step(PREVIEW);
  });

  it("says a phase that lasts, once", async () => {
    await preparing();
    await step(PREPARE);
    await flush(SAY_PHASE_MS - 500);
    expect(liveRegion()).toBeEmptyDOMElement();
    await announced("Préparation…");
  });

  it("is cancelled at once, and its late answer changes nothing but is cancelled too", async () => {
    const { backend, user, answer } = await preparing();
    await step(PREPARE);
    await user.click(button("Annuler"));
    await closed();
    expect(openButton()).toHaveFocus();
    expect(backend.count("backup_restore_cancel")).toBe(1);
    await progress("check", null);
    await act(async () => answer.resolve(makePreview()));
    await waitFor(() => expect(backend.count("backup_restore_cancel")).toBe(2));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is cancelled before it shows", async () => {
    const { backend, user, answer } = await preparing();
    await user.keyboard("{Escape}");
    await closed();
    await act(async () => answer.reject(CANCELLED));
    await flush(PROGRESS_DELAY_MS + 100);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(backend.count("backup_restore_cancel")).toBe(1);
  });

  it("of another backup waits until the first one is over", async () => {
    const { backend, user, answer } = await preparing();
    await step(PREPARE);
    await user.click(button("Annuler"));
    await closed();
    await user.click(openButton());
    await user.click(screen.getByRole("radio", { name: "29/12/2026 à 11:00" }));
    await user.click(button("Continuer"));
    await step(PREPARE);
    expect(backend.count("backup_restore_prepare")).toBe(1);

    const second = deferred<RestorePreview>();
    backend.answers.backup_restore_prepare = () => second.promise;
    await act(async () => answer.resolve(makePreview({ prepared_id: "old", created_at: "2026-01-01T08:00:00Z" })));
    await waitFor(() => expect(backend.count("backup_restore_prepare")).toBe(2));
    // The copy of the first one is deleted before the second begins: a cancel would stop that one.
    const order = backend.calls.map(({ cmd }) => cmd).filter((cmd) => /restore_(prepare|cancel)/.test(cmd));
    expect(order.at(-1)).toBe("backup_restore_prepare");
    expect(screen.getByRole("heading", { name: PREPARE })).toBeInTheDocument();
    await act(async () => second.resolve(makePreview()));
    await step(PREVIEW);
    expect(backend.argsOf("backup_restore_prepare")[1]).toEqual({ source: { kind: "listed", id: "b" } });
  });

  it("given up while it waited is never asked for", async () => {
    const { backend, user, answer } = await preparing();
    await user.keyboard("{Escape}");
    await user.click(openButton());
    await user.click(button("Continuer"));
    await user.keyboard("{Escape}");
    await act(async () => answer.reject(CANCELLED));
    await flush(50);
    expect(backend.count("backup_restore_prepare")).toBe(1);
  });
});

describe("the recovery key", () => {
  it.each([
    [WRONG, "Cette sauvegarde a été chiffrée avec une autre clé"],
    [REFUSED, "Harvey ne trouve pas sur ce Mac la clé de cette sauvegarde."],
  ])("is asked for: %j", async (error, reason) => {
    const { backend, user } = await setup();
    await toKey(user, backend, error);
    expect(dialog()).toHaveTextContent(reason);
    expect(field()).toHaveFocus();
    await noViolation();
  });

  it("opens the same backup, and is then nowhere", async () => {
    const { backend, user, client } = await setup();
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "log"), vi.spyOn(console, "info")];
    await toKey(user, backend);
    await user.click(button("Continuer"));
    expect(within(dialog()).getByRole("alert")).toHaveTextContent("Ce champ est obligatoire.");
    expect(backend.count("backup_recovery_key_import")).toBe(0);

    await user.click(field());
    await user.paste(FAKE_KEY);
    expect(within(dialog()).queryByRole("alert")).toBeNull();
    const second = deferred<RestorePreview>();
    backend.answers.backup_restore_prepare = () => second.promise;
    await user.keyboard("{Enter}");
    await waitFor(() => expect(backend.count("backup_restore_prepare")).toBe(2));
    // Accepted: the field is empty even before the step is left.
    expect(field()).toHaveValue("");
    expect(button("Continuer")).toHaveAttribute("aria-busy", "true");
    expect(backend.argsOf("backup_recovery_key_import")).toEqual([{ text: FAKE_KEY }]);
    await act(async () => second.resolve(makePreview()));
    await step(PREVIEW);
    const [first, again] = backend.argsOf("backup_restore_prepare");
    expect(again).toEqual(first);
    const kept = [...client.getQueryCache().getAll(), ...client.getMutationCache().getAll()].map((e) => e.state);
    expect(JSON.stringify(kept)).not.toContain("AGE-SECRET");
    expect(document.body.innerHTML).not.toContain("AGE-SECRET");
    expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain("AGE-SECRET");
  });

  describe("in place of the one this Mac lost", () => {
    const LOST: Partial<BackupStatus> = {
      last_attempt: { at: "2026-12-31T07:12:00Z", outcome: { kind: "failed", key: "backup.key_unavailable" } },
    };
    const GONE = "Clé introuvable ou inaccessible";
    const accept = async () => {
      const opened = await setup(LOST);
      const { backend, user } = opened;
      expect(screen.getByText(GONE)).toBeInTheDocument();
      await toKey(user, backend, REFUSED);
      backend.answers.backup_restore_prepare = () => makePreview();
      await user.type(field(), "AGE");
      await user.click(button("Continuer"));
      await step(PREVIEW);
      return opened;
    };

    it("puts the section right at once, and starts a backup when the wizard closes", async () => {
      const { backend, user } = await accept();
      expect(screen.queryByText(GONE)).toBeNull();
      // It would refuse the commit.
      await flush(50);
      expect(backend.count("backup_now")).toBe(0);
      await user.click(button("Annuler"));
      await closed();
      await waitFor(() => expect(backend.count("backup_now")).toBe(1));
    });

    it("starts no backup when only a restart can help", async () => {
      const { backend, user } = await accept();
      await user.click(button("Continuer"));
      await step(CONFIRM);
      await flush(READ_MS);
      backend.maintenance = { active: true, restart_required: true };
      await user.click(button("Restaurer"));
      await step(RESTART);
      await user.click(button("Fermer"));
      await closed();
      await flush(50);
      expect(backend.count("backup_now")).toBe(0);
    });

    it("starts one even if the key was accepted after the wizard closed", async () => {
      const { backend, user } = await setup(LOST);
      await toKey(user, backend, REFUSED);
      const answer = deferred<unknown>();
      backend.answers.backup_recovery_key_import = () => answer.promise;
      await user.type(field(), "AGE");
      await user.click(button("Continuer"));
      await user.click(button("Annuler"));
      await closed();
      expect(backend.count("backup_now")).toBe(0);
      await act(async () => answer.resolve({ active: true }));
      await waitFor(() => expect(backend.count("backup_now")).toBe(1));
      expect(screen.queryByText(GONE)).toBeNull();
    });
  });

  it("keeps the text of an invalid key", async () => {
    const { backend, user } = await setup();
    await toKey(user, backend);
    backend.answers.backup_recovery_key_import = fail({
      kind: "validation",
      field: "recovery_key",
      key: "backup.recovery_key_invalid",
    });
    await user.type(field(), "AGE");
    await user.click(button("Continuer"));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Cette clé n’est pas valide.");
    expect(field()).toHaveValue("AGE");
    expect(field()).toHaveFocus();
  });

  it("says that an accepted key does not open this backup", async () => {
    const { backend, user } = await setup();
    await toKey(user, backend);
    await user.type(field(), "AGE");
    await user.click(button("Continuer"));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Cette clé n’ouvre pas cette sauvegarde.");
    expect(field()).toHaveValue("");
    expect(field()).toHaveFocus();
    await user.click(button(OTHER));
    await step(CHOOSE);
  });

  it.each([
    ["", "Ce champ est obligatoire."],
    ["AGE", "Cette clé n’ouvre pas cette sauvegarde."],
  ])("scrolls the refusal of « %s » into view, after the focus", async (text, message) => {
    const scrolled: [string | null, Element | null][] = [];
    Element.prototype.scrollIntoView = function (this: Element, options) {
      expect(options).toEqual({ block: "nearest" });
      scrolled.push([this.textContent, document.activeElement]);
    };
    const { backend, user } = await setup();
    await toKey(user, backend);
    expect(scrolled).toEqual([]);
    if (text) await user.type(field(), text);
    await user.click(button("Continuer"));
    await within(dialog()).findByRole("alert");
    expect(scrolled).toEqual([[expect.stringContaining(message), field()]]);
  });

  it("does not ask for a second key when the Keychain refuses", async () => {
    const { backend, user } = await setup();
    await toKey(user, backend, REFUSED);
    await user.type(field(), "AGE");
    await user.click(button("Continuer"));
    await step("Accès au Trousseau refusé");
    backend.answers.backup_restore_prepare = () => makePreview();
    await user.click(button("Réessayer"));
    await step(PREVIEW);
  });

  it("that could not be stored is typed again", async () => {
    const { backend, user } = await setup();
    await toKey(user, backend);
    backend.answers.backup_recovery_key_import = fail({ kind: "storage" });
    await user.type(field(), "AGE");
    await user.click(button("Continuer"));
    await step("Une erreur est survenue");
    await user.click(button("Réessayer"));
    await step(KEY);
    expect(field()).toHaveValue("");
    expect(field()).toHaveFocus();
  });

  it("accepted after the wizard was closed prepares nothing", async () => {
    const { backend, user } = await setup();
    await toKey(user, backend);
    const answer = deferred<unknown>();
    backend.answers.backup_recovery_key_import = () => answer.promise;
    await user.type(field(), "AGE");
    await user.click(button("Continuer"));
    await user.click(button("Annuler"));
    await closed();
    await act(async () => answer.resolve({ active: false }));
    await flush();
    expect(backend.count("backup_restore_prepare")).toBe(1);
    expect(document.body.innerHTML).not.toContain("AGE");
  });
});

describe("the preview", () => {
  it("names the counted tables in French and leaves the others out", async () => {
    const { user } = await setup();
    await toPreview(user);
    expect(dialog()).toHaveTextContent("Créée avec Harvey 1.2.0.");
    expect(dialog()).not.toHaveTextContent("mise à jour");
    const lines = within(dialog())
      .getAllByRole("listitem")
      .map((item) => item.textContent?.replace(/\s/g, " "));
    expect(lines).toEqual(["24 clients et prospects", "1 société", "1 041 coordonnées"]);
    expect(dialog()).not.toHaveTextContent(/zz_unknown|change_log/);
  });

  it("counts the matters after the clients", () => {
    const counts = ["person", "matter", "client"].map((table) => ({ table, count: 12 }));
    expect(countLines(counts)).toEqual(["12 clients et prospects", "12 dossiers clients", "12 personnes"]);
    expect(countLines([{ table: "matter", count: 1 }])).toEqual(["1 dossier client"]);
  });

  it("of an older, empty backup", async () => {
    const { user } = await setup(
      {},
      makePreview({ will_migrate: true, record_counts: [{ table: "client", count: 0 }] }),
    );
    await toPreview(user);
    expect(dialog()).toHaveTextContent("Elle sera mise à jour pour votre version.");
    expect(dialog()).toHaveTextContent("Aucune fiche pour le moment.");
  });

  it("lists what will be lost, up to the done screen", async () => {
    const { user } = await setup({}, makePreview({ warnings: [invoices(3), calendar] }));
    await toPreview(user);
    expect(dialog()).toHaveTextContent("3 factures émises après cette sauvegarde vont disparaître");
    expect(dialog()).toHaveTextContent("F-2026-10029/12/2026Client 1");
    expect(dialog()).toHaveTextContent("2 éléments d’agenda créés après cette sauvegarde");
    expect(dialog()).toHaveTextContent("Audience30/12/2026TJ Lyon");
    expect(within(dialog()).queryByRole("button", { name: /^Afficher/ })).toBeNull();
    await noViolation();
    await user.click(button("Continuer"));
    await step(CONFIRM);
    expect(dialog()).toHaveTextContent("3 factures émises");
    expect(dialog()).toHaveTextContent("2 éléments d’agenda");
    await flush(READ_MS);
    await user.click(button("Restaurer"));
    await step(DONE);
    expect(dialog()).toHaveTextContent("Factures à saisir à nouveau");
    expect(within(dialog()).getAllByRole("listitem")).toHaveLength(3);
    expect(dialog()).not.toHaveTextContent("Audience");
  });

  it("folds a long list, and moves to the first item it opens", async () => {
    const { user } = await setup({}, makePreview({ warnings: [invoices(24)], record_counts: [] }));
    await toPreview(user);
    expect(within(dialog()).getAllByRole("listitem")).toHaveLength(5);
    await user.click(button("Afficher les 24 factures"));
    const items = within(dialog()).getAllByRole("listitem");
    expect(items).toHaveLength(24);
    expect(items[5]).toHaveFocus();
  });

  it("without the items, says only how many", async () => {
    const one = { ...invoices(1), items: [] };
    const { user } = await setup({}, makePreview({ warnings: [one], record_counts: [] }));
    await toPreview(user);
    expect(dialog()).toHaveTextContent("1 facture émise après cette sauvegarde va disparaître");
    expect(within(dialog()).queryByRole("list")).toBeNull();
  });
});

describe("the restore", () => {
  const restoring = async (preview = makePreview()) => {
    const opened = await setup({}, preview);
    const answer = deferred<null>();
    opened.backend.answers.backup_restore_commit = () => answer.promise;
    await toConfirm(opened.user);
    await opened.user.click(button("Restaurer"));
    expect(await step(RESTORING)).toHaveFocus();
    return { ...opened, answer };
  };
  const CAN_CLOSE = "Vous pouvez fermer la fenêtre des réglages.";

  it("cannot be left, and outlives its maintenance, the refetch and a change of section", async () => {
    const { backend, user, answer } = await restoring();
    expect(within(dialog()).queryAllByRole("button")).toEqual([]);
    expect(screen.getByText(CAN_CLOSE)).not.toBeVisible();
    await user.keyboard("{Escape}");
    await maintenance(true);
    expect(await screen.findByText(CAN_CLOSE)).toBeVisible();
    await user.keyboard("{Meta>}{Shift>}[BracketRight]{/Shift}{/Meta}");
    await act(() => events.settingsNavigate.emit({ section: "general" }));
    expect(screen.getByRole("heading", { name: RESTORING })).toBeInTheDocument();
    expect(backend.count("backup_restore_cancel")).toBe(0);

    await act(() => events.backupRestored.emit());
    await maintenance(false);
    await act(() => events.entityChanged.emit({ entity: "*", ids: [], source: "app" }));
    await act(async () => answer.resolve(null));
    await step(DONE);
    await flush(300);
    await user.click(button("Fermer"));
    await closed();
    expect(screen.getByRole("tab", { name: "Général", hidden: true })).toHaveFocus();
  });

  it("that failed is tried again on the same copy, and « Fermer » deletes it", async () => {
    const { backend, user, answer } = await restoring();
    await act(async () => answer.reject({ kind: "storage" }));
    expect(await step("La restauration a échoué")).toHaveFocus();
    expect(within(dialog()).getByRole("alert")).toHaveTextContent("Vos données n’ont pas changé.");
    await noViolation();
    await user.dblClick(button("Réessayer"));
    await step("La restauration a échoué");
    expect(backend.argsOf("backup_restore_commit")).toEqual([{ preparedId: "p1" }, { preparedId: "p1" }]);
    await user.click(button("Fermer"));
    await closed();
    expect(backend.count("backup_restore_cancel")).toBe(1);
  });

  it("succeeds at the second try", async () => {
    const { backend, user, answer } = await restoring();
    await act(async () => answer.reject({ kind: "conflict", key: "backup.in_progress" }));
    await step("Une sauvegarde est en cours");
    backend.answers.backup_restore_commit = () => null;
    await user.click(button("Réessayer"));
    await step(DONE);
  });

  it("refused by a maintenance does not say that the window can be closed until its own one begins", async () => {
    const { backend, user, answer } = await restoring();
    await act(async () => answer.reject({ kind: "maintenance" }));
    await step("Harvey est en maintenance");
    const second = deferred<null>();
    backend.answers.backup_restore_commit = () => second.promise;
    await user.click(button("Réessayer"));
    await step(RESTORING);
    await waitFor(() => expect(backend.count("backup_restore_commit")).toBe(2));
    expect(screen.getByText(CAN_CLOSE)).not.toBeVisible();
    await maintenance(false);
    expect(screen.getByText(CAN_CLOSE)).not.toBeVisible();
    await maintenance(true);
    expect(screen.getByText(CAN_CLOSE)).toBeVisible();
    await act(async () => second.resolve(null));
    await step(DONE);
  });

  it("prepares an expired copy again", async () => {
    const { backend, user, answer } = await restoring();
    await act(async () => answer.reject({ kind: "conflict", key: "backup.restore_expired" }));
    await step("La préparation a expiré");
    backend.answers.backup_restore_prepare = () => makePreview({ prepared_id: "p2" });
    await user.click(button("Préparer à nouveau"));
    await step(PREVIEW);
    expect(backend.count("backup_restore_commit")).toBe(1);
    const [first, again] = backend.argsOf("backup_restore_prepare");
    expect(again).toEqual(first);
  });

  it.each([
    [true, /Vos données ont bien été restaurées, mais Harvey doit redémarrer/],
    [false, /La restauration a échoué et vos données n’ont pas changé/],
  ])("needs a restart: succeeded %s", async (succeeded, text) => {
    const { user, answer } = await restoring(makePreview({ warnings: [invoices(1)] }));
    await maintenance(true);
    await maintenance(true, true);
    await act(async () => (succeeded ? answer.resolve(null) : answer.reject({ kind: "storage" })));
    expect(await step(RESTART)).toHaveFocus();
    expect(within(dialog()).getByRole("alert")).toHaveTextContent(text);
    expect(within(dialog()).queryAllByRole("listitem")).toHaveLength(succeeded ? 1 : 0);
    await user.click(button("Fermer"));
    await closed();
    expect(screen.getByRole("tab", { name: "Sauvegarde" })).toHaveFocus();
  });

  it("asks whether a restart is needed when no event said so", async () => {
    const { backend, answer } = await restoring();
    backend.maintenance = { active: true, restart_required: true };
    await act(async () => answer.resolve(null));
    await step(RESTART);
    expect(screen.queryByRole("heading", { name: DONE })).toBeNull();
  });

  it("shows what a feature registered on the done screen", async () => {
    const remove = registerRestoreDone({
      id: "calendar",
      component: ({ preview }) => <p>Agenda {preview.prepared_id}</p>,
    });
    const { answer } = await restoring();
    await act(async () => answer.resolve(null));
    await step(DONE);
    expect(dialog()).toHaveTextContent("Agenda p1");
    act(remove);
    expect(dialog()).not.toHaveTextContent("Agenda");
  });
});

describe("the errors of a prepare", () => {
  it("reads the list again when a backup is gone, which cannot stay selected", async () => {
    const { backend, user } = await setup();
    backend.answers.backup_restore_prepare = fail({ kind: "not_found" });
    await user.click(openButton());
    await step(CHOOSE);
    const before = backend.count("backup_list");
    backend.answers.backup_list = () => new Promise(() => {});
    await user.click(button("Continuer"));
    await step("Sauvegarde introuvable");
    // Even before the list has answered.
    await user.click(button(OTHER));
    await step(CHOOSE);
    expect(backend.count("backup_list")).toBe(before + 1);
    expect(screen.queryByRole("radio", { name: "30/12/2026 à 18:40" })).toBeNull();
    expect(screen.getByRole("radio", { name: "29/12/2026 à 11:00" })).toBeChecked();
  });

  it.each([
    [{ kind: "not_found" }, "Sauvegarde introuvable", OTHER],
    [{ kind: "validation", field: "backup", key: "backup.damaged" }, "Sauvegarde inutilisable", OTHER],
    [{ kind: "schema_mismatch" }, "Harvey doit être mis à jour", OTHER],
    [{ kind: "validation", field: "folder", key: "backup.folder_unreachable" }, "Dossier inaccessible", "Réessayer"],
    [{ kind: "conflict", key: "backup.restore_in_progress" }, "Restauration déjà en cours", "Réessayer"],
    [{ kind: "maintenance" }, "Harvey est en maintenance", "Réessayer"],
    [{ kind: "storage" }, "La préparation a échoué", "Réessayer"],
    [{ kind: "internal" }, "Une erreur est survenue", "Réessayer"],
  ] as [AppError, string, string][])("%j", async (error, title, wayOut) => {
    const { backend, user } = await setup();
    backend.answers.backup_restore_prepare = fail(error);
    await user.click(openButton());
    await user.click(button("Continuer"));
    expect(await step(title)).toHaveFocus();
    expect(
      within(dialog())
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Fermer", wayOut]);
    await user.click(button(wayOut));
    if (wayOut === OTHER) {
      await step(CHOOSE);
      expect(backend.count("backup_restore_cancel")).toBe(1);
    } else {
      await waitFor(() => expect(backend.count("backup_restore_prepare")).toBe(2));
      // The same failure again is read again.
      await waitFor(() => expect(screen.getByRole("heading", { name: title })).toHaveFocus());
    }
  });
});
