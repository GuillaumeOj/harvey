import { mockIPC } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { catalogs } from "@/i18n";
import { events } from "@/lib/ipc";
import { deferred } from "@/test/autosave";
import { teardownTauriMocks } from "@/test/tauri";
import { SettingsApp } from "../SettingsApp";
import { renderSettings } from "../testing";

type Args = { format: string; confirm: boolean };

let calls: Args[];
let reveals: number;
let maintenance: boolean;
/** What `export_all` does next: a value, or a promise the test settles. A thrown value is the command's error. */
let exportAll: (args: Args) => unknown;
let exportReveal: () => unknown;

const DONE = { status: "done", tables: 14, rows: 1284 };
const fail = (error: object) => () => {
  throw error;
};

beforeEach(() => {
  calls = [];
  reveals = 0;
  maintenance = false;
  exportAll = () => DONE;
  exportReveal = () => null;
  mockIPC(
    (cmd, args) => {
      if (cmd === "settings_get") return { "ui.settings_section": "backup" };
      if (cmd === "settings_update") return null;
      if (cmd === "maintenance_status") return { active: maintenance };
      if (cmd === "export_all") {
        calls.push(args as Args);
        return exportAll(args as Args);
      }
      if (cmd === "export_reveal") {
        reveals += 1;
        return exportReveal();
      }
    },
    { shouldMockEvents: true },
  );
});
afterEach(async () => {
  await teardownTauriMocks();
  vi.restoreAllMocks();
});

/** A command that answers when the test says so. */
function held() {
  const { promise, resolve, reject } = deferred<unknown>();
  exportAll = () => promise;
  return {
    resolve: (value: unknown) => act(async () => resolve(value)),
    reject: (error: unknown) => act(async () => reject(error)),
  };
}

async function open() {
  const user = userEvent.setup();
  const view = renderSettings(<SettingsApp />);
  const button = await screen.findByRole("button", { name: "Exporter…" });
  // The window focuses the selected section once the stored one is known.
  await waitFor(() => expect(screen.getByRole("tab", { name: "Sauvegarde" })).toHaveFocus());
  return { user, button, ...view };
}

const radio = (name: RegExp) => screen.getByRole("radio", { name });
const progress = (done: number, total: number) => act(() => events.exportProgress.emit({ done, total }));
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const liveRegion = () =>
  screen.getAllByRole("status").find((node) => node.getAttribute("aria-atomic") === "true") as HTMLElement;
/** The live region is written a moment after the call, so both of these wait. */
const announced = (text: string) => waitFor(() => expect(liveRegion()).toHaveTextContent(text));
const nothingAnnounced = async () => {
  await wait(100);
  expect(liveRegion()).toBeEmptyDOMElement();
};

describe("the export block at rest", () => {
  it("is a titled group with JSON selected, help on each format and the warning read with the button", async () => {
    const { button } = await open();
    const group = screen.getByRole("group", { name: "Exporter toutes les données" });
    expect(within(group).getByRole("radiogroup", { name: "Format" })).toBeInTheDocument();
    expect(radio(/^JSON/)).toBeChecked();
    expect(radio(/^JSON/)).toHaveAccessibleName("JSON\u00a0: un seul fichier");
    expect(radio(/^CSV/)).toHaveAccessibleDescription("Un dossier de fichiers à ouvrir dans un tableur.");
    expect(button).toHaveAccessibleDescription(/^Les exports ne sont pas chiffrés/);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("tabpanel", { name: "Sauvegarde" })).not.toHaveAttribute("tabindex");
  });

  it("has no axe violation, at rest, when done and with the dialog", async () => {
    const { user, button, baseElement } = await open();
    const violations = async () =>
      (
        await axe.run(baseElement, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })
      ).violations.map((v) => v.id);
    expect(await violations()).toEqual([]);
    await user.click(button);
    await screen.findByText("Export terminé");
    expect(await violations()).toEqual([]);
    exportAll = () => ({ status: "needs_confirmation", reason: "icloud" });
    await user.click(button);
    await screen.findByRole("alertdialog");
    expect(await violations()).toEqual([]);
  });

  it("selects with the label, the help text and the arrow keys, and keeps the format across sections", async () => {
    const { user } = await open();
    await user.click(screen.getByText("Un dossier de fichiers à ouvrir dans un tableur."));
    expect(radio(/^CSV/)).toBeChecked();
    await user.click(screen.getByText("JSON : un seul fichier"));
    expect(radio(/^JSON/)).toBeChecked();
    radio(/^JSON/).focus();
    await user.keyboard("{ArrowRight>}");
    await waitFor(() => expect(radio(/^CSV/)).toBeChecked());
    await user.keyboard("{/ArrowRight}");
    await user.click(screen.getByRole("tab", { name: "À propos" }));
    await user.click(screen.getByRole("tab", { name: "Sauvegarde" }));
    expect(radio(/^CSV/)).toBeChecked();
  });
});

describe("exporting", () => {
  it.each(["json", "csv"])("exports in %s, with the counts, the announcement and no dialog", async (format) => {
    const { user, button } = await open();
    if (format === "csv") await user.click(radio(/^CSV/));
    await user.click(button);
    expect(await screen.findByText("Export terminé")).toBeInTheDocument();
    expect(screen.getByText("1 284 lignes dans 14 tables.")).toBeInTheDocument();
    expect(calls).toEqual([{ format, confirm: false }]);
    await announced("Export terminé. 1 284 lignes dans 14 tables.");
    expect(button).toHaveFocus();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("uses the singular and reads an identical message again", async () => {
    exportAll = () => ({ status: "done", tables: 1, rows: 1 });
    const { user, button } = await open();
    await user.click(button);
    await screen.findByText("1 ligne dans 1 table.");
    await announced("Export terminé. 1 ligne dans 1 table.");
    const first = liveRegion().firstChild;
    await user.click(button);
    await waitFor(() => expect(liveRegion().firstChild).not.toBe(first));
    await announced("Export terminé. 1 ligne dans 1 table.");
  });

  it("is inert while the panel is open, and silent when it is cancelled", async () => {
    const { user, button } = await open();
    const command = held();
    await user.click(button);
    await waitFor(() => expect(button).toHaveAttribute("aria-disabled", "true"));
    expect(button).toBeEnabled();
    expect(button).not.toHaveClass("opacity-50");
    expect(screen.getByRole("radiogroup")).toHaveAttribute("aria-disabled", "true");
    await user.click(button);
    await user.click(radio(/^CSV/));
    expect(radio(/^JSON/)).toBeChecked();
    expect(calls).toHaveLength(1);
    // WebKit may leave focus on the body after the native panel.
    act(() => (document.activeElement as HTMLElement).blur());
    await command.resolve({ status: "cancelled" });
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(button).toHaveFocus();
    expect(screen.queryByText("Export terminé")).toBeNull();
    await nothingAnnounced();
  });

  it("clears the previous result as soon as another export starts", async () => {
    const { user, button } = await open();
    await user.click(button);
    await screen.findByText("Export terminé");
    held();
    await user.click(button);
    expect(screen.queryByText("Export terminé")).toBeNull();
  });

  it("shows no progress for a short export, and ignores a late event", async () => {
    const { user, button } = await open();
    const command = held();
    await user.click(button);
    await waitFor(() => expect(calls).toHaveLength(1));
    await progress(0, 100);
    expect(screen.queryByRole("progressbar")).toBeNull();
    await command.resolve(DONE);
    await progress(50, 100);
    await wait(450);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByText("Export terminé")).toBeInTheDocument();
  });

  it("shows the progress after 400 ms, announces it once, and keeps it across sections", async () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    const { user, button } = await open();
    const command = held();
    await user.click(button);
    await waitFor(() => expect(calls).toHaveLength(1));
    await progress(0, 2000);
    const bar = await screen.findByRole("progressbar", { name: "Export en cours…" });
    expect(bar).toHaveAttribute("aria-valuemax", "2000");
    await announced("Export en cours…");
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(button).toHaveClass("opacity-50");
    expect(radio(/^JSON/)).toHaveClass("opacity-50");
    await progress(1000, 2000);
    expect(bar).toHaveAttribute("aria-valuenow", "1000");
    expect(bar.getAttribute("aria-valuetext")).toBe("Lignes exportées\u00a0: 1\u202f000 sur 2\u202f000");
    expect((bar.firstChild as HTMLElement).style.width).toBe("50%");

    await user.click(screen.getByRole("tab", { name: "À propos" }));
    await user.click(screen.getByRole("tab", { name: "Sauvegarde" }));
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1000");
    await command.resolve(DONE);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByText("Export terminé")).toBeInTheDocument();
  });

  it("shows an empty bar and no count for an empty database", async () => {
    const { user, button } = await open();
    held();
    await user.click(button);
    await waitFor(() => expect(calls).toHaveLength(1));
    await progress(0, 0);
    const bar = await screen.findByRole("progressbar");
    expect(bar).not.toHaveAttribute("aria-valuetext");
    expect((bar.firstChild as HTMLElement).style.width).toBe("0%");
    expect(screen.queryByText(/Lignes exportées/)).toBeNull();
  });

  it("still exports when the progress cannot be listened to", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(events.exportProgress, "listen").mockRejectedValue(new Error("no"));
    const { user, button } = await open();
    await user.click(button);
    expect(await screen.findByText("Export terminé")).toBeInTheDocument();
  });
});

describe("the warning", () => {
  const needs = (reason: string) => (args: Args) => (args.confirm ? DONE : { status: "needs_confirmation", reason });

  it.each([
    ["icloud", "Exporter dans iCloud Drive\u00a0?", /À cet emplacement, iCloud le copiera/],
    ["synced_folder", "Exporter dans un dossier synchronisé avec iCloud\u00a0?", /votre Bureau ou vos Documents/],
  ])("%s: three stacked buttons, focus on « Annuler »", async (reason, title, body) => {
    exportAll = needs(reason);
    const { user, button } = await open();
    await user.click(button);
    const dialog = await screen.findByRole("alertdialog", { name: title });
    expect(dialog).toHaveAccessibleDescription(body);
    expect(dialog).toHaveAccessibleDescription(/secret professionnel/);
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Choisir un autre emplacement", "Annuler", "Exporter quand même"]);
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Annuler" })).toHaveFocus());
    expect(screen.queryByRole("progressbar", { hidden: true })).toBeNull();
  });

  it.each(["{Enter}", "{Escape}"])("%s cancels: nothing more is sent, focus back on the button", async (key) => {
    exportAll = needs("icloud");
    const { user, button } = await open();
    await user.click(button);
    await screen.findByRole("alertdialog");
    await user.keyboard(key);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(button).toHaveFocus();
    expect(calls).toEqual([{ format: "json", confirm: false }]);
    await nothingAnnounced();
  });

  it("« Exporter quand même » closes at once and exports to the kept destination, in the same format", async () => {
    exportAll = needs("icloud");
    const { user, button } = await open();
    await user.click(radio(/^CSV/));
    await user.click(button);
    await user.click(await screen.findByRole("button", { name: "Exporter quand même" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(await screen.findByText("Export terminé")).toBeInTheDocument();
    expect(calls).toEqual([
      { format: "csv", confirm: false },
      { format: "csv", confirm: true },
    ]);
    expect(button).toHaveFocus();
  });

  it("« Choisir un autre emplacement » opens the panel again", async () => {
    exportAll = needs("synced_folder");
    const { user, button } = await open();
    await user.click(button);
    exportAll = () => ({ status: "cancelled" });
    await user.click(await screen.findByRole("button", { name: "Choisir un autre emplacement" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toEqual({ format: "json", confirm: false });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(button).toHaveFocus();
  });
});

describe("the warning when the section changes", () => {
  const tab = (name: string) => screen.getByRole("tab", { name, hidden: true });
  const change = () =>
    act(async () => {
      fireEvent.keyDown(window, { code: "BracketRight", metaKey: true, shiftKey: true });
    });

  it("stays open, then gives focus to the selected section and does not come back", async () => {
    exportAll = () => ({ status: "needs_confirmation", reason: "icloud" });
    const { user, button } = await open();
    await user.click(button);
    await screen.findByRole("alertdialog");
    await change();
    expect(tab("Connecteur Claude")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(tab("Connecteur Claude")).toHaveFocus();
    await user.click(tab("Sauvegarde"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(calls).toEqual([{ format: "json", confirm: false }]);
  });

  it("opens over another section when the panel answers there, and can export", async () => {
    const command = held();
    const { user, button } = await open();
    await user.click(button);
    await waitFor(() => expect(calls).toHaveLength(1));
    await act(() => events.settingsNavigate.emit({ section: "about" }));
    await command.resolve({ status: "needs_confirmation", reason: "synced_folder" });
    await screen.findByRole("alertdialog");
    expect(calls).toHaveLength(1);
    exportAll = () => DONE;
    await user.click(screen.getByRole("button", { name: "Exporter quand même" }));
    await waitFor(() => expect(calls[1]).toEqual({ format: "json", confirm: true }));
    expect(tab("À propos")).toHaveFocus();
    await user.click(tab("Sauvegarde"));
    expect(screen.getByText("Export terminé")).toBeInTheDocument();
  });
});

describe("errors", () => {
  const RETRY = "Cliquez sur « Exporter… » pour recommencer.".replace("« ", "«\u00a0").replace(" »", "\u00a0»");

  it.each([
    [{ kind: "conflict", key: "export.in_progress" }, "conflict.export.in_progress", false],
    [{ kind: "conflict", key: "export.nothing_to_confirm" }, "conflict.export.nothing_to_confirm", false],
    [{ kind: "validation", field: "destination", key: "export.no_space" }, "validation.export.no_space", false],
    [{ kind: "validation", field: "destination", key: "export.not_writable" }, "validation.export.not_writable", false],
    [{ kind: "storage" }, "error.storage", false],
    [{ kind: "internal" }, "error.internal", true],
    [{ kind: "permission_denied", resource: "export" }, "error.permission_denied", true],
    [{ kind: "conflict", key: "export.unknown" }, "error.conflict", true],
  ] as const)("%o", async (error, key, hint) => {
    exportAll = fail(error);
    const { user, button } = await open();
    await user.click(button);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(catalogs.fr[key] + (hint ? RETRY : ""));
    expect(button).toHaveFocus();
    expect(button).not.toHaveAttribute("aria-disabled");
    // It stays across sections, until the next export.
    await user.click(screen.getByRole("tab", { name: "À propos" }));
    await user.click(screen.getByRole("tab", { name: "Sauvegarde" }));
    expect(screen.getByRole("alert").textContent).toBe(alert.textContent);
    held();
    await user.click(screen.getByRole("button", { name: "Exporter…" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("« Afficher dans le Finder »", () => {
  async function exported() {
    const view = await open();
    await view.user.click(view.button);
    const reveal = await screen.findByRole("button", { name: "Afficher dans le Finder" });
    return { ...view, reveal };
  }

  it("is one Tab away from the button and reveals the export", async () => {
    const { user, reveal } = await exported();
    await user.tab();
    expect(reveal).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(reveals).toBe(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says the export cannot be found, under the button, until it is found again", async () => {
    exportReveal = fail({ kind: "not_found" });
    const { user, reveal } = await exported();
    await user.click(reveal);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/^L’export est introuvable/);
    expect(reveal).toHaveAccessibleDescription(/introuvable/);
    expect(reveal).toHaveFocus();
    expect(screen.getByText("Export terminé")).toBeInTheDocument();
    await user.click(reveal);
    await waitFor(() => expect(screen.getByRole("alert")).not.toBe(alert));
    exportReveal = () => null;
    await user.click(reveal);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("shows any other failure in the same place", async () => {
    exportReveal = fail({ kind: "internal" });
    const { user, reveal } = await exported();
    await user.click(reveal);
    expect(await screen.findByRole("alert")).toHaveTextContent("Une erreur inattendue est survenue.");
  });

  it("drops an answer that arrives after a new export", async () => {
    let answer: (error: unknown) => void = () => {};
    exportReveal = () => new Promise((_, reject) => (answer = reject));
    const { user, reveal, button } = await exported();
    await user.click(reveal);
    await waitFor(() => expect(reveals).toBe(1));
    await user.click(button);
    await act(async () => answer({ kind: "not_found" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("maintenance", () => {
  const change = (active: boolean) => act(() => events.maintenanceChanged.emit({ active, restart_required: false }));

  it("disables the controls, keeps the result and « Afficher dans le Finder », then re-enables", async () => {
    const { user, button } = await open();
    await user.click(button);
    await screen.findByText("Export terminé");
    maintenance = true;
    await change(true);
    expect(button).toBeDisabled();
    expect(radio(/^JSON/)).toBeDisabled();
    expect(screen.getByRole("button", { name: "Afficher dans le Finder" })).toBeEnabled();
    maintenance = false;
    await change(false);
    expect(button).toBeEnabled();
    expect(calls).toHaveLength(1);
  });

  it("cancelling the warning gives focus to the selected section, as « Exporter… » is disabled", async () => {
    exportAll = () => ({ status: "needs_confirmation", reason: "icloud" });
    const { user, button } = await open();
    await user.click(button);
    await screen.findByRole("alertdialog");
    maintenance = true;
    await change(true);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(button).toBeDisabled();
    expect(screen.getByRole("tab", { name: "Sauvegarde" })).toHaveFocus();
  });

  it("a `maintenance` answer raises the banner, with no inline error", async () => {
    exportAll = fail({ kind: "maintenance" });
    maintenance = false;
    const { user, button } = await open();
    maintenance = true;
    await user.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
