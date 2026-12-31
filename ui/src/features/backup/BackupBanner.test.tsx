import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getToasts } from "@/components/ui-kit";
import { resetToasts } from "@/components/ui-kit/toast/store";
import { BackupCommandsProvider, MAIN_BACKUP_COMMANDS } from "@/lib/backup/commands";
import { BACKUP_STATUS_KEY, type BackupStatus } from "@/lib/backup/status";
import { createQueryClient } from "@/lib/query/client";
import { deferred } from "@/test/autosave";
import { ago, failedAttempt, HOUR, makeStatus, mockBackup } from "@/test/backup";
import { teardownTauriMocks } from "@/test/tauri";
import { BackupBanner, DONE_MS } from "./BackupBanner";

beforeEach(() => resetToasts());
afterEach(teardownTauriMocks);

function setup(status: Partial<BackupStatus>, statusError: unknown = null) {
  const backend = mockBackup();
  backend.statusError = statusError;
  backend.status = makeStatus(status);
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } });
  const heading = vi.fn(() => screen.getByRole("heading").focus());
  const view = render(
    <QueryClientProvider client={client}>
      <BackupCommandsProvider commands={MAIN_BACKUP_COMMANDS}>
        <BackupBanner focusHeading={heading} />
        <h1 tabIndex={-1}>Page</h1>
      </BackupCommandsProvider>
    </QueryClientProvider>,
  );
  const refresh = () => act(() => client.invalidateQueries({ queryKey: BACKUP_STATUS_KEY }));
  const update = (next: Partial<BackupStatus>) => {
    backend.status = makeStatus(next);
    return refresh();
  };
  return { ...view, backend, client, heading, refresh, update, user: userEvent.setup() };
}

const strip = () => screen.queryByRole("region", { name: "Alerte de sauvegarde" });
const findStrip = () => screen.findByRole("region", { name: "Alerte de sauvegarde" });
const NOW = "Sauvegarder maintenant";
const SETTINGS = "Ouvrir les réglages";
const button = (name: string) => screen.getByRole("button", { name });
const labels = () => screen.getAllByRole("button").map((b) => b.textContent);
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

const UNREACHABLE = { alert: "folder_unreachable", folder_state: "unreachable" } as const;
const EXTERNAL = { ...UNREACHABLE, folder: { name: "Disque", kind: "external" } } as const;
const STALE = { alert: "stale", covered_at: ago(3 * 24 * HOUR + HOUR) } as const;

describe("BackupBanner variants", () => {
  it.each([
    [
      "integrity",
      { alert: "integrity_failed" },
      "Vos données semblent endommagées. Harvey garde toutes vos anciennes sauvegardes chiffrées.",
      [SETTINGS],
    ],
    [
      "no folder",
      { alert: "folder_not_set", folder: null, folder_state: "not_set" },
      "Vos données ne sont pas sauvegardées. Choisissez un dossier pour vos copies chiffrées.",
      [SETTINGS],
    ],
    [
      "external disk",
      EXTERNAL,
      "Le dossier de sauvegarde est inaccessible. Rebranchez le disque, puis sauvegardez.",
      [NOW, SETTINGS],
    ],
    [
      "iCloud or local",
      UNREACHABLE,
      "Le dossier de sauvegarde est inaccessible. Vérifiez qu’il existe toujours.",
      [NOW, SETTINGS],
    ],
    [
      "read-only folder",
      { ...EXTERNAL, last_attempt: failedAttempt("backup.folder_not_writable") },
      "Le dossier de sauvegarde est inaccessible. Harvey n’a pas le droit d’écrire dans le dossier de sauvegarde.",
      [NOW, SETTINGS],
    ],
    [
      "stuck write",
      { ...EXTERNAL, in_progress: true },
      "Le dossier de sauvegarde est inaccessible. Rebranchez le disque, puis sauvegardez.",
      [SETTINGS],
    ],
    ["stale", STALE, "Aucune sauvegarde chiffrée depuis 3 jours.", [NOW, SETTINGS]],
    [
      "stale after a failure",
      { ...STALE, last_attempt: failedAttempt("backup.disk_full") },
      "Aucune sauvegarde chiffrée depuis 3 jours. Il n’y a plus assez de place dans le dossier de sauvegarde.",
      [NOW, SETTINGS],
    ],
    [
      "never",
      {
        alert: "stale",
        covered_at: null,
        last_success_at: null,
        last_attempt: failedAttempt("backup.key_unavailable"),
      },
      "Aucune sauvegarde chiffrée n’a encore réussi. Harvey n’a pas accès à la clé qui chiffre vos sauvegardes.",
      [NOW, SETTINGS],
    ],
    [
      "clock set back",
      { alert: "stale", covered_at: null, last_attempt: failedAttempt("backup.interrupted") },
      "La dernière sauvegarde a échoué. Harvey s’est arrêté pendant la sauvegarde.",
      [NOW, SETTINGS],
    ],
  ] as [string, Partial<BackupStatus>, string, string[]][])("%s", async (_name, status, text, buttons) => {
    const { container } = setup(status);
    const region = await findStrip();
    expect(region.querySelector("p")).toHaveTextContent(text);
    expect(within(region).getByRole("img", { name: "Attention" })).toBeInTheDocument();
    expect(labels()).toEqual(buttons);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(text));
    expect((await axe.run(container, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
  });

  it("nothing without an alert, while loading or when the status cannot be read", async () => {
    const healthy = setup({});
    await settle();
    expect(strip()).toBeNull();
    healthy.unmount();
    setup({ alert: "stale" }, { kind: "internal" });
    expect(strip()).toBeNull();
    await settle();
    expect(strip()).toBeNull();
  });

  it("opens Réglages › Sauvegarde", async () => {
    const { backend, user } = setup(STALE);
    await findStrip();
    await user.click(button(SETTINGS));
    await waitFor(() =>
      expect(backend.calls).toContainEqual({ cmd: "settings_window_open", args: { section: "backup" } }),
    );
  });

  it("a scheduled backup changes nothing until it ends, then the strip leaves; its focus goes to the heading", async () => {
    const { update, heading } = setup(STALE);
    await findStrip();
    button(SETTINGS).focus();
    await update({ ...STALE, in_progress: true });
    expect(labels()).toEqual([NOW, SETTINGS]);
    await update({});
    await waitFor(() => expect(strip()).toBeNull());
    expect(heading).toHaveBeenCalledOnce();
  });
});

describe("the height given to the toasts", () => {
  const published = () => document.documentElement.style.getPropertyValue("--bandeau-alerte-hauteur");

  it("follows the strip, is 0 while focus mode covers it, and goes with the shell", async () => {
    let resized = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    let height = 45;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, 900, height));
    const { unmount } = setup(STALE);
    const region = await findStrip();
    expect(published()).toBe("45px");
    height = 63;
    resized();
    expect(published()).toBe("63px");
    region.parentElement?.setAttribute("inert", "");
    await waitFor(() => expect(published()).toBe("0px"));
    region.parentElement?.removeAttribute("inert");
    await waitFor(() => expect(published()).toBe("63px"));
    unmount();
    expect(published()).toBe("");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});

describe("« Sauvegarder maintenant »", () => {
  it("in progress: the title stays, focus on « Ouvrir les réglages »; success for 4 s, then it leaves", async () => {
    const { backend, user, heading } = setup(EXTERNAL);
    const answer = deferred<unknown>();
    backend.now = () => answer.promise;
    await findStrip();
    await user.click(button(NOW));
    expect(strip()).toHaveTextContent("Le dossier de sauvegarde est inaccessible.");
    expect(strip()).toHaveTextContent("Sauvegarde en cours…");
    expect(labels()).toEqual([SETTINGS]);
    expect(button(SETTINGS)).toHaveFocus();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Sauvegarde en cours…"));

    vi.useFakeTimers({ shouldAdvanceTime: true });
    backend.status = makeStatus();
    answer.resolve({ kind: "ok" });
    await waitFor(() => expect(strip()?.textContent).toBe("Sauvegarde terminée"));
    expect(heading).toHaveBeenCalledOnce();
    await act(() => vi.advanceTimersByTimeAsync(DONE_MS - 200));
    expect(strip()).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(strip()).toBeNull();
  });

  it("failure: the strip comes back with the cause, said again; no toast of its own", async () => {
    const { backend, user } = setup(STALE);
    backend.now = () => {
      backend.status = makeStatus({ ...STALE, last_attempt: failedAttempt("backup.disk_full") });
      return { kind: "failed", key: "backup.disk_full" };
    };
    await findStrip();
    await user.click(button(NOW));
    await waitFor(() => expect(strip()).toHaveTextContent("Il n’y a plus assez de place"));
    expect(labels()).toEqual([NOW, SETTINGS]);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Il n’y a plus assez de place"));
    expect(getToasts()).toEqual([]);
  });

  it.each([
    ["success", { last_attempt: { at: ago(0), outcome: { kind: "ok" } } }, "Sauvegarde terminée"],
    ["failure", { ...STALE, last_attempt: failedAttempt("backup.write_failed") }, "La copie n’a pas pu être écrite"],
  ] as const)("one already running is joined, and its end read in the status: %s", async (_name, after, text) => {
    const { backend, user, update } = setup({ ...STALE, in_progress: true });
    backend.now = () => {
      throw { kind: "conflict", key: "backup.in_progress" };
    };
    await findStrip();
    await user.click(button(NOW));
    await settle();
    expect(strip()).toHaveTextContent("Sauvegarde en cours…");
    await update(after);
    await waitFor(() => expect(strip()).toHaveTextContent(text));
    expect(getToasts()).toEqual([]);
  });

  it("the alert ends as the backup starts: the title stays until its end", async () => {
    const { backend, user, update, heading } = setup(EXTERNAL);
    const answer = deferred<unknown>();
    backend.now = () => answer.promise;
    await findStrip();
    await user.click(button(NOW));
    await update({ in_progress: true });
    await settle();
    expect(strip()).toHaveTextContent("Le dossier de sauvegarde est inaccessible.");
    expect(strip()).toHaveTextContent("Sauvegarde en cours…");
    expect(button(SETTINGS)).toHaveFocus();
    expect(heading).not.toHaveBeenCalled();
    answer.resolve({ kind: "ok" });
    await waitFor(() => expect(strip()?.textContent).toBe("Sauvegarde terminée"));
  });

  it("joined: a status read before the conflict does not end it; without a new attempt there is no success", async () => {
    const { backend, user, update } = setup(STALE);
    backend.now = () => {
      backend.statusError = { kind: "internal" };
      throw { kind: "conflict", key: "backup.in_progress" };
    };
    await findStrip();
    await user.click(button(NOW));
    await settle();
    expect(strip()).toHaveTextContent("Sauvegarde en cours…");
    expect(strip()).not.toHaveTextContent("Sauvegarde terminée");
    const { last_attempt } = backend.status;
    backend.statusError = null;
    await update({ ...STALE, last_attempt });
    await waitFor(() => expect(labels()).toEqual([NOW, SETTINGS]));
    expect(strip()).not.toHaveTextContent("Sauvegarde terminée");
  });

  it("a refusal about the folder is the strip's to say; any other one is a toast", async () => {
    const { backend, user } = setup(UNREACHABLE);
    backend.now = () => {
      throw { kind: "validation", field: "folder", key: "backup.folder_unreachable" };
    };
    await findStrip();
    await user.click(button(NOW));
    await waitFor(() => expect(labels()).toEqual([NOW, SETTINGS]));
    expect(getToasts()).toEqual([]);
    backend.now = () => {
      throw { kind: "maintenance" };
    };
    await user.click(button(NOW));
    await waitFor(() => expect(getToasts()[0]?.message).toMatch(/maintenance/));
  });
});
