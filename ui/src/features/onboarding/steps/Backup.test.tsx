import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackupOutcome } from "@/bindings";
import { BackupCommandsProvider, MAIN_BACKUP_COMMANDS } from "@/lib/backup/commands";
import { type BackupStatus, useBackupRefresh } from "@/lib/backup/status";
import { events } from "@/lib/ipc";
import { failedAttempt, makeStatus, settle } from "@/test/backup";
import { changed, FAKE_KEY, fail, finished } from "@/test/settingsBackup";
import { teardownTauriMocks } from "@/test/tauri";
import { OnboardingGate } from "../OnboardingGate";
import { info, makeState, mockOnboarding, renderWithClient } from "../testing";

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  await teardownTauriMocks();
  vi.restoreAllMocks();
});

const FOLDER_TITLE = "Où enregistrer vos sauvegardes ?";
const KEY_TITLE = "Votre clé de secours";
const MISSING = "Choisissez un dossier, ou passez cette étape.";
const DONE = "Première sauvegarde enregistrée.";

const NO_FOLDER: Partial<BackupStatus> = {
  folder_configured: false,
  folder_state: "not_set",
  folder: null,
  last_success_at: null,
  last_attempt: null,
  covered_at: null,
  recovery_key_saved_at: null,
};
const UNCONFIRMED: Partial<BackupStatus> = { recovery_key_saved_at: null };

const FIRST_RUN = () =>
  makeState([info("welcome", "completed"), info("firm_profile", "completed"), info("backup"), info("done")]);
const NEW_STEPS = () =>
  makeState([
    info("welcome", "completed"),
    info("firm_profile", "completed"),
    info("backup"),
    info("done", "completed"),
  ]);

function Refresh() {
  useBackupRefresh();
  return null;
}

/** The first run on « Sauvegarde », over a backend whose status the folder choice and the confirmation change. */
async function open(extra: Partial<BackupStatus> = NO_FOLDER, state = FIRST_RUN(), heading = FOLDER_TITLE) {
  const backend = mockOnboarding(state);
  const app = {
    status: makeStatus(extra),
    calls: [] as { cmd: string; args: unknown }[],
    count: (cmd: string) => app.calls.filter((c) => c.cmd === cmd).length,
  };
  const command = (cmd: string, answer: (args: unknown) => unknown) => {
    backend.other[cmd] = (args) => {
      app.calls.push({ cmd, args });
      return answer(args);
    };
  };
  command("main__backup_status", () => app.status);
  command("main__backup_pick_folder", () => {
    app.status = {
      ...app.status,
      folder_configured: true,
      folder_state: "ok",
      folder: { name: "Sauvegardes Harvey", kind: "icloud_drive" },
    };
    void events.backupChanged.emit();
    return { kind: "chosen", moved: false };
  });
  command("main__backup_now", () => {
    app.status = { ...app.status, last_success_at: "2026-12-31T08:00:00Z" };
    return { kind: "ok" } satisfies BackupOutcome;
  });
  command("main__backup_recovery_key_export", (args) =>
    (args as { mode: string }).mode === "display" ? { kind: "displayed", text: FAKE_KEY } : { kind: "saved" },
  );
  command("main__backup_recovery_key_confirm_saved", () => {
    app.status = { ...app.status, recovery_key_saved_at: "2026-12-31T08:00:00Z" };
    return null;
  });
  command("main__window_print", () => null);
  command("settings_window_open", () => null);

  const user = userEvent.setup();
  const view = renderWithClient(
    <BackupCommandsProvider commands={MAIN_BACKUP_COMMANDS}>
      <Refresh />
      <OnboardingGate>
        <main>
          <h1 tabIndex={-1}>Tableau de bord</h1>
        </main>
      </OnboardingGate>
    </BackupCommandsProvider>,
  );
  if (state.mode === "new_steps")
    await user.click(await screen.findByRole("button", { name: "Configurer maintenant" }));
  await screen.findByRole("heading", { level: 1, name: heading });
  await settle(100);
  return { backend, app, command, user, ...view };
}

const h1 = (name: string) => screen.findByRole("heading", { level: 1, name });
const button = (name: string) => screen.getByRole("button", { name });
const queryButton = (name: string) => screen.queryByRole("button", { name });
const checkbox = () => screen.getByRole("checkbox", { name: "J’ai conservé ma clé de secours" });
const keyBlock = () => screen.getByRole("group", { name: "Clé de secours" });
const toKey = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(button("Continuer"));
  await screen.findByText(/AGE-SECRET-KEY-1/, { selector: "[role=group] pre" });
};
const noViolation = async (element: Element) => {
  const { violations } = await act(() =>
    axe.run(element, {
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    }),
  );
  expect(violations.map((v) => v.id)).toEqual([]);
};

describe("the folder", () => {
  it("offers both folders, and « Continuer » without one says so and moves to the first choice", async () => {
    const { backend, user, baseElement } = await open();
    expect(screen.queryByRole("alert")).toBeNull();
    await noViolation(baseElement);
    await user.click(button("Continuer"));
    expect(screen.getByRole("alert")).toHaveTextContent(MISSING);
    expect(button("Choisir dans iCloud Drive…")).toHaveFocus();
    expect(backend.calls).toEqual([]);
  });

  it("without iCloud Drive, says why and moves to the other folder", async () => {
    const { user } = await open({ ...NO_FOLDER, icloud_available: false });
    const icloud = button("Choisir dans iCloud Drive…");
    expect(icloud).toHaveAttribute("aria-disabled", "true");
    expect(icloud).toHaveAccessibleDescription(/iCloud Drive n’est pas activé/);
    await user.click(button("Continuer"));
    expect(button("Choisir un dossier…")).toHaveFocus();
  });

  it("is skipped without a folder", async () => {
    const { backend, app, user } = await open();
    await user.click(button("Passer cette étape"));
    await h1("Presque terminé");
    expect(backend.calls).toEqual([{ step: "backup", payload: { kind: "skip" } }]);
    expect(app.count("main__backup_now")).toBe(0);
  });

  it("opens Réglages › Sauvegarde for who already has backups", async () => {
    const { app, user } = await open();
    const link = button("J’ai déjà des sauvegardes Harvey");
    expect(link).toHaveAccessibleDescription("Ouvre Réglages › Sauvegarde, pour les restaurer.");
    await user.click(link);
    await waitFor(() => expect(app.calls).toContainEqual({ cmd: "settings_window_open", args: { section: "backup" } }));
  });

  it("starts the first backup once a folder is chosen, and drops the message", async () => {
    const { app, user } = await open();
    await user.click(button("Continuer"));
    await user.click(button("Choisir dans iCloud Drive…"));
    expect(await screen.findByText(DONE)).toBeInTheDocument();
    expect(screen.getByText("Sauvegardes Harvey")).toBeInTheDocument();
    expect(screen.queryByText(MISSING)).toBeNull();
    expect(app.count("main__backup_now")).toBe(1);
  });

  it("says a read failed, and reads again", async () => {
    const backend = mockOnboarding(FIRST_RUN());
    let broken = true;
    backend.other.main__backup_status = () => {
      if (broken) throw { kind: "storage", message: "" };
      return makeStatus(NO_FOLDER);
    };
    const user = userEvent.setup();
    renderWithClient(
      <BackupCommandsProvider commands={MAIN_BACKUP_COMMANDS}>
        <OnboardingGate>
          <main />
        </OnboardingGate>
      </BackupCommandsProvider>,
    );
    const retry = await screen.findByRole("button", { name: "Réessayer" }, { timeout: 5000 });
    await user.click(button("Continuer"));
    expect(backend.calls).toEqual([]);
    broken = false;
    await user.click(retry);
    expect(await screen.findByRole("button", { name: "Choisir un dossier…" })).toBeInTheDocument();
  });
});

describe("the first backup", () => {
  /** A backup that ends when the test says. */
  const running = async () => {
    const opened = await open();
    let end: (outcome: BackupOutcome) => void = () => {};
    opened.command("main__backup_now", () => new Promise<BackupOutcome>((resolve) => (end = resolve)));
    await opened.user.click(button("Choisir dans iCloud Drive…"));
    return { ...opened, end: (outcome: BackupOutcome) => act(async () => end(outcome)) };
  };

  it("says it runs, without blocking the step", async () => {
    const { user, end } = await running();
    expect(await screen.findByText("Première sauvegarde en cours…")).toBeInTheDocument();
    await toKey(user);
    expect(screen.getByText("Première sauvegarde en cours…")).toBeInTheDocument();
    await end({ kind: "ok" });
    expect(await screen.findByText(DONE)).toBeInTheDocument();
  });

  it("says why it failed, on both screens, and tries again", async () => {
    const { app, user, end } = await running();
    app.status = { ...app.status, last_attempt: failedAttempt("backup.disk_full") };
    await end({ kind: "failed", key: "backup.disk_full" });
    await finished(app, { kind: "failed", key: "backup.disk_full" });
    expect(screen.getByText("La première sauvegarde a échoué")).toBeInTheDocument();
    expect(screen.getByText(/plus assez de place.*Libérez de l’espace/)).toBeInTheDocument();
    await toKey(user);
    await user.click(button("Réessayer"));
    expect(app.count("main__backup_now")).toBe(2);
    expect(screen.queryByText("La première sauvegarde a échoué")).toBeNull();
    // « Réessayer » left with its notice.
    expect(document.activeElement).toHaveAttribute("role", "status");
    await end({ kind: "ok" });
    expect(await screen.findByText(DONE)).toBeInTheDocument();
  });

  it("gives only the cause when its remedy is in Réglages", async () => {
    await open({ ...UNCONFIRMED, last_attempt: failedAttempt("backup.key_unavailable"), last_success_at: null });
    expect(screen.getByText("Harvey n’a pas accès à la clé qui chiffre vos sauvegardes.")).toBeInTheDocument();
    expect(screen.queryByText(/plus bas/)).toBeNull();
  });

  it("says why it was refused", async () => {
    const { command, user } = await open();
    command("main__backup_now", fail({ kind: "storage", message: "" }));
    await user.click(button("Choisir dans iCloud Drive…"));
    expect(await screen.findByText("La première sauvegarde a échoué")).toBeInTheDocument();
  });
});

describe("a first backup that waits for another one", () => {
  /** The old backup still runs when the folder is chosen; the user leaves the step and comes back before it ends. */
  const waiting = async () => {
    const opened = await open();
    const { app, command, user } = opened;
    command("main__backup_now", () => {
      app.status = { ...app.status, in_progress: true };
      throw { kind: "conflict", key: "backup.in_progress" };
    });
    await user.click(button("Choisir dans iCloud Drive…"));
    await waitFor(() => expect(app.count("main__backup_now")).toBe(1));
    await user.click(button("Retour"));
    await h1("Profil du cabinet");
    await user.click(button("Continuer"));
    await h1(FOLDER_TITLE);
    expect(screen.queryByText(DONE)).toBeNull();

    let end: (outcome: BackupOutcome) => void = () => {};
    command("main__backup_now", () => new Promise<BackupOutcome>((resolve) => (end = resolve)));
    await finished(app, { kind: "ok" });
    await waitFor(() => expect(app.count("main__backup_now")).toBe(2));
    // The end of the old backup says nothing of the new folder.
    expect(screen.queryByText(DONE)).toBeNull();
    return { ...opened, end: (outcome: BackupOutcome) => act(async () => end(outcome)) };
  };

  it("is asked for again after a detour, and only that one counts as saved", async () => {
    const { app, end } = await waiting();
    await end({ kind: "ok" });
    expect(await screen.findByText(DONE)).toBeInTheDocument();
    expect(app.count("main__backup_now")).toBe(2);
  });

  it("says so when the second one fails", async () => {
    const { app, end } = await waiting();
    app.status = { ...app.status, last_attempt: failedAttempt("backup.disk_full") };
    await end({ kind: "failed", key: "backup.disk_full" });
    await finished(app, { kind: "failed", key: "backup.disk_full" });
    expect(await screen.findByText("La première sauvegarde a échoué")).toBeInTheDocument();
    expect(screen.queryByText(DONE)).toBeNull();
    expect(app.count("main__backup_now")).toBe(2);
  });
});

describe("the recovery key", () => {
  it("is shown on a second screen, then confirmed, and the step is done", async () => {
    const { backend, app, user, baseElement, client } = await open();
    await user.click(button("Choisir dans iCloud Drive…"));
    await screen.findByText(DONE);
    await toKey(user);
    expect(screen.getByRole("heading", { level: 1, name: KEY_TITLE })).toHaveFocus();
    expect(screen.getByText("Étape 3 sur 4")).toBeInTheDocument();
    expect(screen.getByText("Vous pouvez le faire plus tard, dans Réglages › Sauvegarde.")).toBeInTheDocument();
    expect(backend.calls).toEqual([]);
    await noViolation(baseElement);

    await user.click(button("Imprimer…"));
    await waitFor(() => expect(app.count("main__window_print")).toBe(1));
    await user.click(button("Enregistrer dans un fichier…"));
    expect(await screen.findByText("Clé enregistrée dans le fichier.", { selector: "p span" })).toBeInTheDocument();

    await user.click(button("Continuer"));
    expect(screen.getByRole("alert")).toHaveTextContent("Cochez la case une fois votre clé conservée.");
    expect(checkbox()).toHaveFocus();
    expect(app.count("main__backup_recovery_key_confirm_saved")).toBe(0);

    await user.click(checkbox());
    await user.click(button("Continuer"));
    await h1("Tout est en place");
    expect(app.count("main__backup_recovery_key_confirm_saved")).toBe(1);
    expect(backend.calls).toEqual([{ step: "backup", payload: { kind: "complete" } }]);
    expect(document.body.textContent).not.toContain("AGE-SECRET");
    const kept = [...client.getQueryCache().getAll(), ...client.getMutationCache().getAll()].map((e) => e.state);
    expect(JSON.stringify(kept)).not.toContain("AGE-SECRET");
  });

  it("can be left unconfirmed: the step is skipped, and the key leaves the page", async () => {
    const { backend, app, user } = await open(UNCONFIRMED);
    await toKey(user);
    await user.click(checkbox());
    await user.click(button("Passer cette étape"));
    await h1("Presque terminé");
    expect(backend.calls).toEqual([{ step: "backup", payload: { kind: "skip" } }]);
    expect(app.count("main__backup_recovery_key_confirm_saved")).toBe(0);
    expect(document.body.textContent).not.toContain("AGE-SECRET");
  });

  it("goes back to the folder, and comes back unticked", async () => {
    const { user } = await open(UNCONFIRMED);
    await toKey(user);
    await user.click(checkbox());
    await user.keyboard("{Meta>}[BracketLeft]{/Meta}");
    expect(await h1(FOLDER_TITLE)).toHaveFocus();
    expect(document.body.textContent).not.toContain("AGE-SECRET");
    await toKey(user);
    expect(checkbox()).not.toBeChecked();
    await user.click(button("Retour"));
    await user.click(button("Retour"));
    await h1("Profil du cabinet");
  });

  it("is not asked again once confirmed, also when coming back to the step", async () => {
    const { backend, app, user } = await open({});
    await user.click(button("Continuer"));
    await h1("Tout est en place");
    await user.click(button("Retour"));
    await h1(FOLDER_TITLE);
    expect(screen.getByText("Sauvegardes")).toBeInTheDocument();
    expect(backend.calls).toEqual([{ step: "backup", payload: { kind: "complete" } }]);
    expect(app.count("main__backup_recovery_key_export")).toBe(0);
  });

  it("gives way when the other window confirms it", async () => {
    const { backend, command, app, user } = await open(UNCONFIRMED);
    await toKey(user);
    command("main__backup_recovery_key_export", fail({ kind: "conflict", key: "backup.recovery_key_already_saved" }));
    await changed(app, { recovery_key_saved_at: "2026-12-31T08:00:00Z" });
    expect(await screen.findByText("Clé de secours confirmée.")).toBeInTheDocument();
    await user.click(button("Continuer"));
    await h1("Tout est en place");
    expect(backend.calls).toEqual([{ step: "backup", payload: { kind: "complete" } }]);
  });

  it("shows the key that replaced the one confirmed here, when the step was not saved", async () => {
    const { backend, command, app, user } = await open(UNCONFIRMED);
    await toKey(user);
    backend.answers.push(fail({ kind: "storage" }));
    await user.click(checkbox());
    await user.click(button("Continuer"));
    expect(await screen.findByText("Clé de secours confirmée.")).toBeInTheDocument();
    command("main__backup_recovery_key_export", () => ({ kind: "displayed", text: "AGE-SECRET-KEY-1\nNEW" }));
    await changed(app, { recovery_key_saved_at: null });
    await waitFor(() => expect(within(keyBlock()).getByText(/NEW/)).toBeInTheDocument());
    expect(checkbox()).not.toBeChecked();
  });

  it("says when it cannot be read, and « Continuer » reads it again", async () => {
    const { backend, command, app, user } = await open(UNCONFIRMED);
    let refused = true;
    command("main__backup_recovery_key_export", () => {
      if (refused) throw { kind: "permission_denied", resource: "backup_key" };
      return { kind: "displayed", text: FAKE_KEY };
    });
    await user.click(button("Continuer"));
    const message = "Harvey n’a pas accès à la clé dans le Trousseau de macOS.";
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    const reads = app.count("main__backup_recovery_key_export");
    await user.click(button("Continuer"));
    await waitFor(() => expect(app.count("main__backup_recovery_key_export")).toBe(reads + 1));
    expect(await screen.findByText(message)).toBeInTheDocument();
    refused = false;
    await user.click(button("Continuer"));
    await waitFor(() => expect(within(keyBlock()).getByText(/AGE-SECRET/)).toBeInTheDocument());
    expect(backend.calls).toEqual([]);
  });

  it("shows a failed confirmation above the actions, and « Continuer » tries again", async () => {
    const { backend, command, user } = await open(UNCONFIRMED);
    await toKey(user);
    command("main__backup_recovery_key_confirm_saved", fail({ kind: "permission_denied", resource: "backup_key" }));
    await user.click(checkbox());
    await user.click(button("Continuer"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Cette étape n’a pas pu être enregistrée.");
    expect(alert).toHaveTextContent("Harvey n’a pas accès à la clé dans le Trousseau de macOS.");
    expect(backend.calls).toEqual([]);
    command("main__backup_recovery_key_confirm_saved", () => null);
    await user.click(button("Continuer"));
    await h1("Tout est en place");
  });
});

describe("as a new step", () => {
  it("ends with « Terminer » on the key screen only, which can go back", async () => {
    const { backend, user } = await open(UNCONFIRMED, NEW_STEPS());
    expect(queryButton("Retour")).toBeNull();
    expect(queryButton("Terminer")).toBeNull();
    await user.click(button("Continuer"));
    await h1(KEY_TITLE);
    await user.click(button("Retour"));
    await h1(FOLDER_TITLE);
    expect(queryButton("Retour")).toBeNull();
    await user.click(button("Continuer"));
    await screen.findByText(/AGE-SECRET/, { selector: "[role=group] pre" });
    await user.click(checkbox());
    await user.click(button("Terminer"));
    await h1("Tableau de bord");
    expect(backend.calls).toEqual([{ step: "backup", payload: { kind: "complete" } }]);
  });

  it("says « Terminer » at once when the key is already confirmed", async () => {
    await open({}, NEW_STEPS());
    expect(button("Terminer")).toBeInTheDocument();
  });
});
