import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as recoverySheet from "@/components/backup/RecoverySheet";
import { getToasts } from "@/components/ui-kit";
import { events } from "@/lib/ipc";
import { deferred } from "@/test/autosave";
import { failedAttempt } from "@/test/backup";
import {
  announced,
  changed,
  FAKE_KEY,
  fail,
  finished,
  flush,
  mockSettingsBackup,
  OTHER_KEY,
  openBackupSection,
  type SettingsBackend,
  settingsTab,
} from "@/test/settingsBackup";
import { teardownTauriMocks } from "@/test/tauri";

afterEach(teardownTauriMocks);

const UNCONFIRMED = { recovery_key_saved_at: null };
const LOST = { last_attempt: failedAttempt("backup.key_unavailable") };
const REFUSED = { kind: "permission_denied", resource: "backup_key" };
const ALREADY = { kind: "conflict", key: "backup.recovery_key_already_saved" };
const TYPED = "AGE-SECRET-KEY-1 SAISIE SAISIE";

const group = () => screen.getByRole("group", { name: "Clé de secours" });
const button = (name: string) => screen.getByRole("button", { name });
const inGroup = (name: string) => within(group()).getByRole("button", { name });
const dialog = () => screen.getByRole("dialog");
const sheet = () => document.querySelector(".recovery-sheet");

type User = Awaited<ReturnType<typeof openBackupSection>>["user"];
async function show(user: User) {
  await user.click(inGroup("Afficher la clé…"));
  await within(await screen.findByRole("dialog")).findByText(/AGE-SECRET/);
}
const block = () => within(dialog()).getByRole("group", { name: "Clé de secours" });
const checkbox = () => within(dialog()).getByRole("checkbox", { name: "J’ai conservé ma clé de secours" });

/** Every place that outlives the flow. */
function expectNoTrace(client: { getQueryCache(): object; getMutationCache(): object }, secrets: string[]) {
  const caches = [client.getQueryCache(), client.getMutationCache()] as { getAll(): { state: unknown }[] }[];
  const kept = JSON.stringify([
    caches.map((cache) => cache.getAll().map((entry) => entry.state)),
    getToasts(),
    { ...localStorage },
    { ...sessionStorage },
  ]);
  for (const secret of secrets) for (const line of secret.split("\n")) expect(kept).not.toContain(line);
}

describe("the key flow", () => {
  it("shows the key as it is, focuses the title, and has no axe violation", async () => {
    mockSettingsBackup(UNCONFIRMED);
    const { user, baseElement } = await openBackupSection();
    await show(user);
    expect(screen.getByRole("heading", { name: "Votre clé de secours" })).toHaveFocus();
    expect(block().querySelector("pre")?.textContent).toBe(FAKE_KEY);
    expect(checkbox()).not.toBeChecked();
    const { violations } = await axe.run(baseElement, {
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  it("confirms once the box is ticked, and moves to « Enregistrer dans un fichier… »", async () => {
    const backend = mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    await show(user);
    await user.click(button("Confirmer"));
    expect(checkbox()).toHaveFocus();
    expect(checkbox()).toHaveAccessibleDescription("Cochez la case une fois votre clé conservée.");
    expect(backend.count("backup_recovery_key_confirm_saved")).toBe(0);
    await user.click(checkbox());
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(button("Confirmer"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await announced("Clé de secours confirmée.");
    await changed(backend, { recovery_key_saved_at: "2026-12-12T09:00:00Z" });
    expect(group()).toHaveTextContent("Clé conservée le 12/12/2026");
    expect(inGroup("Enregistrer dans un fichier…")).toHaveFocus();
  });

  it.each(["Plus tard", "{Escape}"])("leaves no trace of the key once closed with %s", async (way) => {
    mockSettingsBackup(UNCONFIRMED);
    const { user, client } = await openBackupSection();
    await show(user);
    expect(sheet()).toHaveTextContent("AGE-SECRET-KEY-1");
    expectNoTrace(client, [FAKE_KEY]);
    if (way === "{Escape}") await user.keyboard(way);
    else await user.click(button(way));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.documentElement.outerHTML).not.toMatch(/AGE-SECRET|TEST TEST/);
    expect(sheet()).toBeNull();
    expectNoTrace(client, [FAKE_KEY]);
    await waitFor(() => expect(inGroup("Afficher la clé…")).toHaveFocus());
  });

  it("leaves no trace after a confirmation, nor when the section changes under the dialog", async () => {
    mockSettingsBackup(UNCONFIRMED);
    const { user, client } = await openBackupSection();
    await show(user);
    await user.click(checkbox());
    await user.click(button("Confirmer"));
    await waitFor(() => expect(document.body.innerHTML).not.toMatch(/AGE-SECRET|TEST TEST/));
    await show(user);
    expect(checkbox()).not.toBeChecked();
    await user.keyboard("{Meta>}{Shift>}[BracketRight]{/Shift}{/Meta}");
    await waitFor(() => expect(document.body.innerHTML).not.toMatch(/AGE-SECRET|TEST TEST/));
    expectNoTrace(client, [FAKE_KEY]);
  });

  it("drops a key that comes after the dialog was closed", async () => {
    const backend = mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    const answer = deferred<unknown>();
    backend.answers.backup_recovery_key_export = () => answer.promise;
    await user.click(inGroup("Afficher la clé…"));
    expect(button("Confirmer")).toHaveAttribute("aria-disabled", "true");
    await flush(350);
    expect(block().querySelector("[aria-hidden]")).not.toBeNull();
    await user.click(button("Confirmer"));
    await user.click(button("Imprimer…"));
    expect(backend.count("window_print")).toBe(0);
    await user.click(button("Plus tard"));
    await act(async () => answer.resolve({ kind: "displayed", text: FAKE_KEY }));
    await flush();
    expect(document.body.innerHTML).not.toContain("AGE-SECRET");
  });

  it("prints the sheet only: the key, the date and how to use it", async () => {
    const backend = mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    await show(user);
    let printed = "";
    const answer = deferred<unknown>();
    backend.answers.window_print = () => {
      printed = sheet()?.textContent ?? "";
      return answer.promise;
    };
    await user.click(button("Imprimer…"));
    await waitFor(() => expect(printed).toContain(FAKE_KEY));
    expect(sheet()?.parentElement).toBe(document.body);
    expect(sheet()).toHaveAttribute("aria-hidden", "true");
    expect(printed).toMatch(/Imprimée le \d\d\/\d\d\/\d{4}/);
    expect(printed).toContain("Saisissez la clé en entier, première ligne comprise.");
    expect(button("Enregistrer dans un fichier…")).toHaveAttribute("aria-disabled", "true");
    await user.click(button("Imprimer…"));
    expect(backend.count("window_print")).toBe(1);
    await act(async () => answer.resolve(null));
    expect(button("Imprimer…")).not.toHaveAttribute("aria-disabled");
  });

  it("does not print the window when the key becomes unreadable before the panel opens", async () => {
    const backend = mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    await show(user);
    const fonts = deferred<void>();
    const loading = vi.spyOn(recoverySheet, "loadSheetFonts").mockReturnValue(fonts.promise);
    await user.click(button("Imprimer…"));
    expect(loading).toHaveBeenCalledOnce();
    loading.mockRestore();
    backend.answers.backup_recovery_key_export = fail(REFUSED);
    await changed(backend, {});
    expect(sheet()).toBeNull();
    await act(async () => fonts.resolve());
    await flush();
    expect(backend.count("window_print")).toBe(0);
  });

  it("saves to a file: says so, stays silent when cancelled, and explains a failure", async () => {
    const backend = mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    await show(user);
    const exported = (answer: () => unknown) => {
      backend.answers.backup_recovery_key_export = ({ mode }: { mode: string }) =>
        mode === "file" ? answer() : { kind: "displayed", text: FAKE_KEY };
    };
    exported(() => ({ kind: "cancelled" }));
    await user.click(button("Enregistrer dans un fichier…"));
    await flush();
    expect(within(dialog()).queryByText("Clé enregistrée dans le fichier.")).toBeNull();
    exported(() => ({ kind: "saved" }));
    await user.click(button("Enregistrer dans un fichier…"));
    expect(await within(dialog()).findByText("Clé enregistrée dans le fichier.")).toBeInTheDocument();
    await announced("Clé enregistrée dans le fichier.");
    exported(fail({ kind: "storage" }));
    await user.click(button("Enregistrer dans un fichier…"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Le fichier n’a pas pu être enregistré.");
    expect(within(dialog()).queryByText("Clé enregistrée dans le fichier.")).toBeNull();
    expect(button("Enregistrer dans un fichier…")).toHaveFocus();
    backend.answers.window_print = fail({ kind: "storage" });
    await user.click(button("Imprimer…"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("L’impression n’a pas pu démarrer."));
  });

  it("stays open with the reason when the confirmation fails", async () => {
    const backend = mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    await show(user);
    backend.answers.backup_recovery_key_confirm_saved = fail({ kind: "storage" });
    await user.click(checkbox());
    await user.click(button("Confirmer"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(checkbox()).toBeChecked();
    expect(block()).toHaveTextContent("AGE-SECRET-KEY-1");
  });

  it("shows another key in place of the old one, unticked, and leaves the same one alone", async () => {
    const backend = mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    await show(user);
    await user.click(checkbox());
    await changed(backend, {});
    expect(checkbox()).toBeChecked();
    backend.answers.backup_recovery_key_export = () => ({ kind: "displayed", text: OTHER_KEY });
    await changed(backend, {});
    expect(block()).toHaveTextContent("AUTR");
    expect(document.body.innerHTML).not.toContain("TEST TEST");
    expect(checkbox()).not.toBeChecked();
  });

  it("does not confirm a key that is being replaced: shows the new one first", async () => {
    const backend = mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    await show(user);
    await user.click(checkbox());
    const answer = deferred<unknown>();
    backend.answers.backup_recovery_key_export = () => answer.promise;
    await changed(backend, {});
    await user.click(button("Confirmer"));
    await act(async () => answer.resolve({ kind: "displayed", text: OTHER_KEY }));
    await flush();
    expect(backend.count("backup_recovery_key_confirm_saved")).toBe(0);
    expect(block()).toHaveTextContent("AUTR");
    expect(checkbox()).not.toBeChecked();
    await user.click(checkbox());
    await user.click(button("Confirmer"));
    await waitFor(() => expect(backend.count("backup_recovery_key_confirm_saved")).toBe(1));
  });

  it("reads a change that came during a confirmation that failed", async () => {
    const backend = mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    await show(user);
    await user.click(checkbox());
    const answer = deferred<unknown>();
    backend.answers.backup_recovery_key_confirm_saved = () => answer.promise;
    await user.click(button("Confirmer"));
    backend.answers.backup_recovery_key_export = () => ({ kind: "displayed", text: OTHER_KEY });
    await changed(backend, {});
    await act(async () => answer.reject({ kind: "storage" }));
    await waitFor(() => expect(block()).toHaveTextContent("AUTR"));
    expect(checkbox()).not.toBeChecked();
  });

  it("forgets a refusal of the Keychain once the key was given again", async () => {
    const backend = mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    await show(user);
    let refused = true;
    backend.answers.backup_recovery_key_export = ({ mode }: { mode: string }) => {
      if (mode === "display") return { kind: "displayed", text: FAKE_KEY };
      if (refused) throw REFUSED;
      return { kind: "saved" };
    };
    await user.click(button("Enregistrer dans un fichier…"));
    await screen.findByRole("alert");
    refused = false;
    await user.click(button("Enregistrer dans un fichier…"));
    await within(dialog()).findByText("Clé enregistrée dans le fichier.");
    await user.click(checkbox());
    await user.click(button("Confirmer"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await changed(backend, { recovery_key_saved_at: "2026-12-12T09:00:00Z" });
    expect(group()).toHaveTextContent("Clé conservée le 12/12/2026");
  });

  it("closes when the other window confirmed the key", async () => {
    const backend = mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    await show(user);
    backend.answers.backup_recovery_key_export = fail(ALREADY);
    await changed(backend, { recovery_key_saved_at: "2026-12-12T09:00:00Z" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.innerHTML).not.toContain("AGE-SECRET");
    expect(group()).toHaveTextContent("Cette clé est déjà confirmée");
    await waitFor(() => expect(inGroup("Enregistrer dans un fichier…")).toHaveFocus());
  });

  it("gives the error in place of a key that cannot be read, then offers the way back", async () => {
    const backend = mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    backend.answers.backup_recovery_key_export = fail(REFUSED);
    await user.click(inGroup("Afficher la clé…"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Harvey n’a pas accès à la clé dans le Trousseau");
    expect(within(dialog()).queryByRole("checkbox")).toBeNull();
    expect(
      within(dialog())
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Fermer"]);
    await user.click(button("Fermer"));
    expect(group()).toHaveTextContent("Clé introuvable ou inaccessible");
    await waitFor(() => expect(inGroup("Saisir ma clé…")).toHaveFocus());
  });

  it("opens from the status card too", async () => {
    mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    const opener = within(screen.getByRole("group", { name: "État" })).getByRole("button", {
      name: "Afficher la clé…",
    });
    await user.click(opener);
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("gives the focus back to the status card button that a click did not focus, as in WebKit", async () => {
    mockSettingsBackup(UNCONFIRMED);
    const { user } = await openBackupSection();
    const opener = within(screen.getByRole("group", { name: "État" })).getByRole("button", {
      name: "Afficher la clé…",
    });
    // Unlike `user.click`, this one leaves the focus where it was.
    fireEvent.click(opener);
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(opener).toHaveFocus());
  });
});

describe("a confirmed key", () => {
  it("can still be saved to a file, with its own errors", async () => {
    const backend = mockSettingsBackup();
    const { user } = await openBackupSection();
    backend.answers.backup_recovery_key_export = () => ({ kind: "cancelled" });
    await user.click(inGroup("Enregistrer dans un fichier…"));
    await flush();
    expect(group()).not.toHaveTextContent("Clé enregistrée");
    backend.answers.backup_recovery_key_export = fail({ kind: "storage" });
    await user.click(inGroup("Enregistrer dans un fichier…"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Le fichier n’a pas pu être enregistré.");
    backend.answers.backup_recovery_key_export = fail(REFUSED);
    await user.click(inGroup("Enregistrer dans un fichier…"));
    await waitFor(() => expect(group()).toHaveTextContent("Clé introuvable ou inaccessible"));
    expect(inGroup("Saisir ma clé…")).toHaveFocus();
  });
});

describe("a lost key: entering the recovery key", () => {
  async function enter(backend: SettingsBackend) {
    const view = await openBackupSection();
    expect(backend.status.last_attempt).not.toBeNull();
    await view.user.click(inGroup("Saisir ma clé…"));
    const field = await screen.findByRole("textbox", { name: "Clé de secours" });
    expect(field).toHaveFocus();
    return { ...view, field };
  }

  it("gives the key back, starts a backup, and keeps nothing of what was typed", async () => {
    const backend = mockSettingsBackup(LOST);
    const { user, client, field } = await enter(backend);
    backend.answers.backup_now = () => new Promise(() => {});
    await user.type(field, `${TYPED}{Enter}`);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(backend.argsOf("backup_recovery_key_import")).toEqual([{ text: TYPED }]);
    await announced("Clé de secours enregistrée.");
    expect(backend.count("backup_now")).toBe(1);
    // Before any attempt proves it.
    expect(group()).toHaveTextContent("Clé conservée le");
    expect(inGroup("Enregistrer dans un fichier…")).toHaveFocus();
    expect(document.documentElement.outerHTML).not.toContain("SAISIE");
    expectNoTrace(client, [TYPED]);
  });

  it("backs up again after a backup that began without the key", async () => {
    const backend = mockSettingsBackup({ ...LOST, in_progress: true });
    const { user, field } = await enter(backend);
    backend.answers.backup_now = fail({ kind: "conflict", key: "backup.in_progress" });
    await user.type(field, `${TYPED}{Enter}`);
    await waitFor(() => expect(backend.count("backup_now")).toBe(1));
    await flush();
    backend.answers = {};
    await finished(backend, { kind: "failed", key: "backup.key_unavailable" });
    expect(backend.count("backup_now")).toBe(2);
  });

  it("says when the key only opens older backups", async () => {
    const backend = mockSettingsBackup({ ...LOST, folder_configured: false });
    backend.answers.backup_recovery_key_import = () => ({ active: false });
    const { user, field } = await enter(backend);
    await user.type(field, TYPED);
    await user.click(button("Continuer"));
    await waitFor(() => expect(group()).toHaveTextContent("Cette clé servira à lire vos anciennes sauvegardes."));
    // No folder to back up to.
    expect(backend.count("backup_now")).toBe(0);
  });

  it("keeps the text of an invalid key, and the focus in the field", async () => {
    const backend = mockSettingsBackup(LOST);
    const { user, field } = await enter(backend);
    await user.keyboard("{Enter}");
    expect(field).toHaveAccessibleDescription(/Ce champ est obligatoire\.$/);
    expect(backend.count("backup_recovery_key_import")).toBe(0);
    backend.answers.backup_recovery_key_import = fail({
      kind: "validation",
      field: "text",
      key: "backup.recovery_key_invalid",
    });
    await user.type(field, TYPED);
    await user.click(button("Continuer"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Cette clé n’est pas valide.");
    expect(field).toHaveValue(TYPED);
    expect(field).toHaveFocus();
    await user.click(button("Annuler"));
    await waitFor(() => expect(inGroup("Saisir ma clé…")).toHaveFocus());
    await user.click(inGroup("Saisir ma clé…"));
    expect(await screen.findByRole("textbox", { name: "Clé de secours" })).toHaveValue("");
  });

  it("does not close while the key is being stored", async () => {
    const backend = mockSettingsBackup(LOST);
    const answer = deferred<unknown>();
    backend.answers.backup_recovery_key_import = () => answer.promise;
    const { user, field } = await enter(backend);
    await user.type(field, `${TYPED}{Enter}{Enter}`);
    await user.keyboard("{Escape}");
    await user.click(button("Annuler"));
    expect(dialog()).toBeInTheDocument();
    expect(backend.count("backup_recovery_key_import")).toBe(1);
    await act(async () => answer.resolve({ active: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

it("changes the section at once under the dialog where the key is typed", async () => {
  const backend = mockSettingsBackup(LOST);
  const { user } = await openBackupSection();
  await user.click(inGroup("Saisir ma clé…"));
  await screen.findByRole("dialog");
  await act(() => events.settingsNavigate.emit({ section: "general" }));
  expect(screen.getByRole("tab", { name: "Général" })).toHaveAttribute("aria-selected", "true");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(backend.count("backup_recovery_key_import")).toBe(0);
});

describe("a lost key: creating a new one", () => {
  async function replace() {
    const view = await openBackupSection();
    await view.user.click(inGroup("Créer une nouvelle clé…"));
    const confirm = await screen.findByRole("alertdialog", { name: "Créer une nouvelle clé\u00a0?" });
    expect(within(confirm).getByRole("button", { name: "Annuler" })).toHaveFocus();
    expect(confirm).toHaveTextContent("Vos sauvegardes existantes ne pourront être lues qu’avec votre ancienne clé");
    return {
      ...view,
      go: () => view.user.click(within(confirm).getByRole("button", { name: "Créer une nouvelle clé" })),
    };
  }

  it("asks first, then starts a backup and shows the new key", async () => {
    const backend = mockSettingsBackup({ ...LOST, ...UNCONFIRMED });
    const { go } = await replace();
    expect(backend.count("backup_key_replace")).toBe(0);
    await go();
    await within(await screen.findByRole("dialog")).findByText(/AGE-SECRET/);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Votre clé de secours" })).toHaveFocus());
    expect(backend.count("backup_now")).toBe(1);
  });

  it("keeps the section asked for by the main window until the new key is closed", async () => {
    mockSettingsBackup({ ...LOST, ...UNCONFIRMED });
    const { user, go } = await replace();
    await act(() => events.settingsNavigate.emit({ section: "general" }));
    await go();
    await within(await screen.findByRole("dialog")).findByText(/AGE-SECRET/);
    // A second request waits too: the key is kept from this dialog.
    await act(() => events.settingsNavigate.emit({ section: "about" }));
    await flush();
    expect(settingsTab("Sauvegarde")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(settingsTab("À propos")).toHaveFocus());
    expect(settingsTab("À propos")).toHaveAttribute("aria-selected", "true");
  });

  it("gives the focus back to its own button when a click did not focus it, as in WebKit", async () => {
    mockSettingsBackup(LOST);
    const { user } = await openBackupSection();
    fireEvent.click(inGroup("Créer une nouvelle clé…"));
    await screen.findByRole("alertdialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(inGroup("Créer une nouvelle clé…")).toHaveFocus());
  });

  it("does nothing when it is cancelled", async () => {
    const backend = mockSettingsBackup(LOST);
    const { user } = await replace();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(inGroup("Créer une nouvelle clé…")).toHaveFocus());
    expect(backend.count("backup_key_replace")).toBe(0);
  });

  it("explains a refusal of the Keychain, and tries again without another question", async () => {
    const backend = mockSettingsBackup({ ...LOST, ...UNCONFIRMED });
    const { user, go } = await replace();
    backend.answers.backup_key_replace = fail(REFUSED);
    await go();
    await waitFor(() => expect(group()).toHaveTextContent("Le Trousseau de macOS refuse l’accès à Harvey."));
    expect(backend.count("backup_now")).toBe(0);
    await waitFor(() => expect(inGroup("Réessayer")).toHaveFocus());
    backend.answers = {};
    await user.click(inGroup("Réessayer"));
    await within(await screen.findByRole("dialog")).findByText(/AGE-SECRET/);
  });

  it("says that the key is back, and backs up", async () => {
    const backend = mockSettingsBackup(LOST);
    const { go } = await replace();
    backend.answers.backup_key_replace = fail({ kind: "conflict", key: "backup.key_present" });
    await go();
    expect(await screen.findByRole("alert")).toHaveTextContent("La clé de ce Mac est de nouveau accessible");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(group()).toHaveTextContent("Clé conservée le");
    expect(backend.count("backup_now")).toBe(1);
  });

  it("shows any other refusal in the group, and maintenance in the banner", async () => {
    const backend = mockSettingsBackup(LOST);
    const { user, go } = await replace();
    backend.answers.backup_key_replace = fail({ kind: "conflict", key: "backup.in_progress" });
    await go();
    expect(await screen.findByRole("alert")).toHaveTextContent("Une sauvegarde est déjà en cours.");
    backend.maintenance = { active: true, restart_required: false };
    backend.answers.backup_key_replace = fail({ kind: "maintenance" });
    await user.click(inGroup("Créer une nouvelle clé…"));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Créer une nouvelle clé" }),
    );
    expect(await screen.findByText("Maintenance en cours")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
