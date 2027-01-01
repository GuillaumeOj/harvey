import { emit } from "@tauri-apps/api/event";
import { mockWindows } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SettingsSection } from "@/bindings";
import { events } from "@/lib/ipc";
import { settle } from "@/test/backup";
import { mockNumberingBackend, refused } from "@/test/numbering";
import { teardownTauriMocks } from "@/test/tauri";
import { SettingsApp } from "./SettingsApp";
import { resetSessionList } from "./sections/ReferenceLists";
import { renderSettings } from "./testing";

let backend: ReturnType<typeof mockNumberingBackend>;
beforeEach(() => {
  mockWindows("settings");
  backend = mockNumberingBackend();
  resetSessionList();
});
afterEach(async () => {
  await teardownTauriMocks();
  vi.restoreAllMocks();
});

const tab = (name: string) => screen.getByRole("tab", { name, hidden: true });
const shown = () => screen.getByRole("heading", { level: 1, hidden: true }).textContent;
const card = (name: string) => screen.getByRole("radio", { name });
const save = () => screen.getByRole("button", { name: "Enregistrer" });
const question = (name = "Enregistrer vos modifications") =>
  screen.findByRole("alertdialog", { name: `${name}\u00a0?` });
const noQuestion = () => expect(screen.queryByRole("alertdialog")).toBeNull();
const navigate = (section: SettingsSection) => act(() => events.settingsNavigate.emit({ section }));
const requestClose = () => act(() => emit("tauri://close-requested"));
const chord = (code: string) => fireEvent.keyDown(window, { code, metaKey: true, shiftKey: true });

async function open() {
  const view = renderSettings(<SettingsApp />);
  await screen.findByRole("radio", { name: "Année et numéro" });
  await waitFor(() => expect(view.client.isFetching()).toBe(0));
  const user = userEvent.setup();
  return {
    ...view,
    user,
    answer: async (name: string) =>
      user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name })),
  };
}

/** « Format court » picked and not saved; the focus is on its card. */
async function openChanged() {
  const view = await open();
  await view.user.click(card("Format court"));
  // The window listens to its close from now on.
  await settle();
  return view;
}

const WAYS: [name: string, target: string, go: () => unknown][] = [
  ["a click", "Sauvegarde", () => userEvent.click(tab("Sauvegarde"))],
  ["↓", "Agenda & rappels", () => fireEvent.keyDown(tab("Numérotation"), { key: "ArrowDown" })],
  ["↑", "Listes de choix", () => fireEvent.keyDown(tab("Numérotation"), { key: "ArrowUp" })],
  ["Début", "Général", () => fireEvent.keyDown(tab("Numérotation"), { key: "Home" })],
  ["Fin", "À propos", () => fireEvent.keyDown(tab("Numérotation"), { key: "End" })],
  ["⌘⇧]", "Agenda & rappels", () => chord("BracketRight")],
  ["⌘⇧[", "Listes de choix", () => chord("BracketLeft")],
  ["the main window", "Général", () => navigate("general")],
];

describe("leaving Numérotation with unsaved changes", () => {
  it.each(WAYS)("asks on %s, and « Abandonner » goes there", async (_, target, go) => {
    const { answer } = await openChanged();
    await go();
    const dialog = await question();
    expect(within(dialog).getByRole("button", { name: "Annuler" })).toHaveFocus();
    expect(shown()).toBe("Numérotation");
    expect(backend.sections).toEqual([]);
    await answer("Abandonner");
    await waitFor(() => expect(tab(target)).toHaveFocus());
    expect(shown()).toBe(target);
    expect(backend.updates).toEqual([]);
  });

  it.each(WAYS)("stays after « Annuler » on %s", async (_, __, go) => {
    const { answer } = await openChanged();
    await go();
    await answer("Annuler");
    await waitFor(noQuestion);
    await settle();
    expect(shown()).toBe("Numérotation");
    expect(card("Format court")).toBeChecked();
    expect(document.activeElement).not.toBe(document.body);
  });

  it.each(WAYS)("saves, then goes, on %s", async (_, target, go) => {
    const { answer } = await openChanged();
    await go();
    await question();
    await answer("Enregistrer");
    await waitFor(() => expect(tab(target)).toHaveFocus());
    expect(shown()).toBe(target);
    expect(backend.updates).toHaveLength(1);
  });

  it("has no accessibility violation", async () => {
    await openChanged();
    chord("BracketRight");
    const result = await axe.run(await question(), { rules: { "color-contrast": { enabled: false } } });
    expect(result.violations).toEqual([]);
  });

  it("gives the focus back to the control, and to the tab from the list", async () => {
    const { user, answer } = await openChanged();
    chord("BracketRight");
    await answer("Annuler");
    await waitFor(() => expect(card("Format court")).toHaveFocus());
    await user.click(tab("Sauvegarde"));
    await question();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(tab("Numérotation")).toHaveFocus());
  });

  it("stays when the save fails, the error and the focus at « Enregistrer »", async () => {
    const { user, answer } = await openChanged();
    backend.fail("numbering_update", { kind: "storage" });
    await user.click(tab("Sauvegarde"));
    await answer("Enregistrer");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await settle();
    expect(shown()).toBe("Numérotation");
    expect(save()).toHaveFocus();
    expect(backend.sections).toEqual([]);
  });

  it("offers no « Enregistrer » for a format that is refused", async () => {
    backend.preview = ({ pattern }) =>
      pattern.startsWith("{YYYY}")
        ? { reference: "2027-0042", next_value: 42, errors: [] }
        : refused(["pattern", "numbering.pattern.seq_missing"]);
    const { user, answer } = await openChanged();
    // At once: the preview on its way decides which question it is.
    await user.click(tab("Sauvegarde"));
    const dialog = await question("Abandonner vos modifications");
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Annuler", "Abandonner"]);
    await answer("Abandonner");
    await waitFor(() => expect(shown()).toBe("Sauvegarde"));
  });

  it("offers no « Enregistrer » when the preview fails, nor once maintenance begins", async () => {
    const { answer } = await openChanged();
    backend.preview = () => {
      throw { kind: "storage" };
    };
    chord("BracketRight");
    // The checked preview may still be there: the one of this moment decides.
    await question("Abandonner vos modifications");
    await answer("Annuler");
    await waitFor(noQuestion);
    backend.preview = () => ({ reference: "27/042", next_value: 42, errors: [] });
    chord("BracketRight");
    await question();
    await act(() => events.maintenanceChanged.emit({ active: true, restart_required: false }));
    await question("Abandonner vos modifications");
  });

  it("waits for a save under way, then goes without a question", async () => {
    const { user } = await openChanged();
    await waitFor(() => expect(save()).not.toHaveAttribute("aria-disabled"));
    const release = backend.hold("numbering_update");
    await user.click(save());
    await user.click(tab("Sauvegarde"));
    await settle();
    expect(shown()).toBe("Numérotation");
    release();
    await waitFor(() => expect(shown()).toBe("Sauvegarde"));
    noQuestion();
  });

  it("asks about a change undone while a save is under way", async () => {
    const { user } = await openChanged();
    await waitFor(() => expect(save()).not.toHaveAttribute("aria-disabled"));
    const release = backend.hold("numbering_update");
    await user.click(save());
    // Back to the stored values, which the save is about to replace.
    await user.click(card("Année et numéro"));
    await settle();
    await user.click(tab("Sauvegarde"));
    await settle();
    expect(shown()).toBe("Numérotation");
    release();
    await question();
    expect(screen.getByRole("radio", { name: "Année et numéro", hidden: true })).toBeChecked();
  });

  it("does not ask without a change, nor for a typed number", async () => {
    const { user } = await open();
    await user.clear(screen.getByRole("textbox", { name: "Prochain numéro" }));
    await user.type(screen.getByRole("textbox", { name: "Prochain numéro" }), "43");
    await user.click(tab("Sauvegarde"));
    expect(shown()).toBe("Sauvegarde");
    noQuestion();
  });

  it("selects the list of « Ouvrir Listes de choix » only when it goes there", async () => {
    backend.preview = () => refused(["practice_area_id", "numbering.area_code_missing"]);
    const { user, answer } = await open();
    await user.click(card("Domaine et année"));
    const link = await screen.findByRole("button", { name: "Ouvrir Listes de choix" });
    await user.click(link);
    await answer("Annuler");
    await waitFor(() => expect(link).toHaveFocus());
    await user.click(tab("Listes de choix"));
    await answer("Abandonner");
    expect(await screen.findByRole("combobox", { name: "Liste" })).not.toHaveTextContent("Domaines d’activité");
  });
});

describe("a section asked for by the main window", () => {
  it("keeps the draft on screen when the stored section is read again before the request arrives", async () => {
    const { client } = await openChanged();
    backend.storedSection = "general";
    await act(() => client.invalidateQueries({ queryKey: ["settings"] }));
    await settle();
    expect(shown()).toBe("Numérotation");
    expect(card("Format court")).toBeChecked();
  });

  it("keeps the confirmation of « Prochain numéro » when the stored section is read again", async () => {
    const { user, client } = await open();
    const field = screen.getByRole("textbox", { name: "Prochain numéro" });
    await user.clear(field);
    await user.type(field, "43");
    const apply = screen.getByRole("button", { name: "Appliquer" });
    await waitFor(() => expect(apply).not.toHaveAttribute("aria-disabled"));
    await user.click(apply);
    await question("Passer au numéro 43");
    backend.storedSection = "general";
    await act(() => client.invalidateQueries({ queryKey: ["settings"] }));
    await settle();
    expect(shown()).toBe("Numérotation");
    await question("Passer au numéro 43");
  });

  it("is given up with « Annuler »: the section on screen is stored again", async () => {
    const { answer } = await openChanged();
    await navigate("general");
    await answer("Annuler");
    await waitFor(() => expect(backend.sections).toEqual(["numbering"]));
  });

  it("is given up when the save fails", async () => {
    const { answer } = await openChanged();
    backend.fail("numbering_update", { kind: "storage" });
    await navigate("general");
    await answer("Enregistrer");
    await waitFor(() => expect(backend.sections).toEqual(["numbering"]));
    expect(shown()).toBe("Numérotation");
  });

  it("replaces the one that waited; the section on screen does nothing", async () => {
    const { user, answer } = await openChanged();
    await user.click(tab("Sauvegarde"));
    await question();
    await navigate("about");
    await navigate("numbering");
    await answer("Abandonner");
    await waitFor(() => expect(shown()).toBe("À propos"));
    await waitFor(() => expect(backend.sections).toEqual(["about"]));
  });

  it.each([
    ["the main window", () => navigate("about"), "À propos"],
    ["⌘⇧]", () => chord("BracketRight"), "Agenda & rappels"],
  ])("waits behind the confirmation of « Prochain numéro », from %s", async (_, go, target) => {
    const { user, answer } = await open();
    const field = screen.getByRole("textbox", { name: "Prochain numéro" });
    await user.clear(field);
    await user.type(field, "43");
    const apply = screen.getByRole("button", { name: "Appliquer" });
    await waitFor(() => expect(apply).not.toHaveAttribute("aria-disabled"));
    await user.click(apply);
    await question("Passer au numéro 43");
    await go();
    await settle();
    expect(shown()).toBe("Numérotation");
    await answer("Appliquer");
    await waitFor(() => expect(tab(target)).toHaveFocus());
    expect(shown()).toBe(target);
    expect(backend.nexts).toHaveLength(1);
  });
});

describe("closing the window", () => {
  it("is not held without a change, nor after it was cancelled", async () => {
    const { user } = await open();
    await requestClose();
    await user.click(card("Format court"));
    await settle();
    await user.click(screen.getByRole("button", { name: "Annuler les modifications" }));
    await settle();
    await requestClose();
    await settle();
    noQuestion();
    // Tauri closes it by itself.
    expect(backend.closes).toBe(0);
  });

  it.each([
    ["Enregistrer", 1, 1],
    ["Abandonner", 0, 1],
    ["Annuler", 0, 0],
  ])("asks, and « %s » saves %i and closes %i", async (name, updates, closes) => {
    const { answer } = await openChanged();
    await requestClose();
    await question();
    expect(backend.closes).toBe(0);
    await answer(name);
    await waitFor(noQuestion);
    await settle();
    expect(backend.updates).toHaveLength(updates);
    expect(backend.closes).toBe(closes);
    expect(shown()).toBe("Numérotation");
  });

  it("closes once the section on screen is stored again", async () => {
    const { answer } = await openChanged();
    await navigate("general");
    await question();
    await requestClose();
    const release = backend.hold("settings_update");
    await answer("Abandonner");
    await waitFor(() => expect(backend.sections).toEqual(["numbering"]));
    await settle();
    expect(backend.closes).toBe(0);
    release();
    await waitFor(() => expect(backend.closes).toBe(1));
  });

  it("stays open when the save fails", async () => {
    const { answer } = await openChanged();
    backend.fail("numbering_update", { kind: "storage" });
    await requestClose();
    await answer("Enregistrer");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await settle();
    expect(backend.closes).toBe(0);
  });

  it("wins over a section, before or after it, and stores the section on screen", async () => {
    const { answer } = await openChanged();
    await navigate("general");
    await question();
    await requestClose();
    await navigate("about");
    await answer("Abandonner");
    await waitFor(() => expect(backend.closes).toBe(1));
    expect(shown()).toBe("Numérotation");
    expect(backend.sections).toEqual(["numbering"]);
  });
});
