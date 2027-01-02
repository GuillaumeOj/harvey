import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { events } from "@/bindings";
import { flushAll } from "@/components/editor/autosave/registry";
import type { EditorDocument } from "@/components/editor/schema";
import { getToasts } from "@/components/ui-kit";
import { doc, texts } from "@/test/autosave";
import { settle } from "@/test/backup";
import { press, renderContactsApp } from "@/test/contactsApp";
import { typeAtEnd } from "@/test/editor";
import { areaTag, matter } from "@/test/matters";
import { FakeMattersApp, setUpMattersApp } from "@/test/mattersApp";
import fixture from "../../../../tests/fixtures/long-note-50p.json";
import { registerPinButton } from "./PinButton";
import { registerMatterAction, registerMatterHeaderSlot, registerMatterTab } from "./registry";
import { registerSummaryTab } from "./summary";

let app: FakeMattersApp;
let tearDown: () => Promise<void>;
const removals: (() => void)[] = [];

// The page loads the editor on demand: a loaded machine may need many seconds for the first import.
beforeAll(() => import("./SummaryTab"), 30_000);

beforeEach(() => {
  app = new FakeMattersApp();
  tearDown = setUpMattersApp();
  removals.push(registerSummaryTab());
  app.matters.add(
    matter({ summary: doc("Premier jet") as unknown as ReturnType<typeof matter>["summary"] }),
    matter({ id: "other", reference: "2026-0009", title: "Autre" }),
  );
});

afterEach(async () => {
  // First: it unmounts the page.
  await tearDown();
  for (const remove of removals.splice(0)) remove();
  vi.restoreAllMocks();
});

const heading = (name = "Divorce Martin") => screen.findByRole("heading", { level: 1, name });
const editor = () => screen.findByRole("textbox", { name: "Résumé du dossier" }, { timeout: 10_000 });
const title = () => screen.getByRole("textbox", { name: "Intitulé" }) as HTMLTextAreaElement;
const opened = () => screen.getByRole("textbox", { name: "Ouvert le" });
const field = (name: string) => screen.getByRole("combobox", { name });
const tabs = () => screen.getAllByRole("tab").map((tab) => tab.textContent);
const stored = () => app.matters.matters.get("m1") as ReturnType<typeof matter>;
const updates = () => app.matters.of("matter_update").map(({ patch }) => patch);
const toasts = () => getToasts().map((toast) => toast.message);
/** The `matter_get` calls that record an opening, and the ones that only read. */
const gets = (recording: boolean) =>
  app.matters
    .of("matter_get")
    .filter(({ options }) => (options as { record_recent: boolean }).record_recent === recording);
const changed = () => act(() => events.entityChanged.emit({ entity: "matter", ids: ["m1"], source: "mcp" }));

async function open(path = "/dossiers/m1") {
  const rendered = await renderContactsApp(path);
  await heading();
  return rendered;
}

async function choose(user: ReturnType<typeof userEvent.setup>, name: string, option: string) {
  await user.click(field(name));
  await user.click(await screen.findByRole("option", { name: option }));
}

async function menu(user: ReturnType<typeof userEvent.setup>, item: string) {
  await user.click(screen.getByRole("button", { name: "Actions sur le dossier" }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

describe("the header", () => {
  it("shows the matter, the focus on its heading and not in the field", async () => {
    const { router } = await renderContactsApp("/dossiers");
    await act(() => router.navigate({ to: "/dossiers/$id", params: { id: "m1" } }));
    await heading();
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    expect(document.title).toBe("Dossiers · Harvey");
    expect(title()).toHaveValue("Divorce Martin");
    expect(title()).toHaveAttribute("aria-required", "true");
    expect(screen.getByText("Référence : 2026-0001")).toHaveClass("sr-only");
    expect(screen.getByRole("link", { name: "Camille Martin" })).toHaveAttribute("href", "/clients/k1");
    expect(field("Statut")).toHaveTextContent("Ouvert");
    expect(field("Domaine")).toHaveTextContent("Non renseigné");
    expect(opened()).toHaveValue("01/12/2026");
    expect(screen.queryByText("Clos le")).not.toBeInTheDocument();
    expect(tabs()).toEqual(["Résumé"]);
    await editor();
    expect(
      (
        await act(() =>
          axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } }),
        )
      ).violations,
    ).toEqual([]);
  });

  it("marks a prospect and an archived client", async () => {
    app.matters.change("m1", {
      client: {
        id: "k1",
        stage: "prospect",
        kind: "person",
        display_name: "Claire",
        archived_at: "2026-01-01T09:00:00.000Z",
      },
    });
    await open();
    expect(screen.getByText("Prospect", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("Archivé", { selector: "span" })).toBeInTheDocument();
  });

  it("saves the title on ↩ or on leaving, not while typing; Échap reverts", async () => {
    const { user } = await open();
    await user.click(title());
    await user.keyboard(" et fils");
    await settle(700);
    expect(updates()).toEqual([]);
    await user.keyboard("{Escape}");
    expect(title()).toHaveValue("Divorce Martin");
    await user.keyboard(" bis{Enter}");
    await waitFor(() => expect(updates()).toEqual([{ title: "Divorce Martin bis" }]));
    expect(await heading("Divorce Martin bis")).toBeInTheDocument();
    await user.clear(title());
    await user.tab();
    expect(await screen.findByText("Saisissez l’intitulé du dossier.")).toBeInTheDocument();
    expect(updates()).toHaveLength(1);
  });

  it("keeps a title being typed, and the caret, through a refresh and another save", async () => {
    const { user } = await open();
    await user.click(title());
    await user.keyboard(" en cours");
    title().setSelectionRange(3, 3);
    app.matters.change("m1", { mcp_excluded: true });
    await changed();
    await waitFor(() => expect(gets(false).length).toBeGreaterThan(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(title()).toHaveValue("Divorce Martin en cours");
    expect(title().selectionStart).toBe(3);
  });

  it("says that the area of the matter is deactivated", async () => {
    app.matters.change("m1", { practice_area: { ...areaTag("old"), label: "Ancien domaine", active: false } });
    await open();
    expect(field("Domaine")).toHaveTextContent(/Ancien domaine\s*désactivé/);
  });

  it("saves the status, the area and the opening date", async () => {
    const { user } = await open();
    await choose(user, "Statut", "Audience fixée");
    await choose(user, "Domaine", "Famille");
    await user.clear(opened());
    await user.type(opened(), "04/01/2027{Enter}");
    await waitFor(() =>
      expect(updates()).toEqual([
        { status_id: "hearing" },
        { practice_area_id: "family" },
        { opened_date: "2027-01-04" },
      ]),
    );
  });

  it("shows and clears the closing date, and says the transitions seen here", async () => {
    const { user } = await open();
    await choose(user, "Statut", "Clos");
    expect(await screen.findByText("12/01/2027")).toBeInTheDocument();
    expect(screen.getByText("Clos le")).toBeInTheDocument();
    expect(await screen.findByText("Dossier clos le 12/01/2027.")).toBeInTheDocument();
    await choose(user, "Statut", "Ouvert");
    await waitFor(() => expect(screen.queryByText("Clos le")).not.toBeInTheDocument());
    expect(await screen.findByText("Dossier rouvert.")).toBeInTheDocument();
  });

  it("says nothing of a matter opened closed", async () => {
    app.matters.change("m1", { closed_at: "2027-01-12T09:30:00.000Z" });
    await open();
    expect(screen.getByText("12/01/2027")).toBeInTheDocument();
    expect(screen.queryByText(/Dossier clos le/)).not.toBeInTheDocument();
  });

  it("puts each field error on its own line under the values, named and tied to its field", async () => {
    const { user } = await open();
    app.matters.fail("matter_update");
    await choose(user, "Statut", "Audience fixée");
    await user.clear(opened());
    await user.type(opened(), "32/13/2027{Enter}");
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    for (const [control, name] of [
      [field("Statut"), "Statut"],
      [opened(), "Ouvert le"],
    ] as const) {
      const message = document.getElementById(
        control.getAttribute("aria-describedby")?.split(" ").at(-1) ?? "",
      ) as HTMLElement;
      expect(message).toHaveAttribute("role", "alert");
      expect(message.previousElementSibling).toHaveTextContent(name);
      expect(control.closest("div.relative")).not.toContainElement(message);
    }
  });

  it("shows the local day of a closing near midnight", async () => {
    // Whatever the zone but UTC, one of the two falls on another day than in the instant.
    for (const instant of ["2027-01-12T23:30:00.000Z", "2027-01-12T00:30:00.000Z"]) {
      app.matters.change("m1", { closed_at: instant });
      await open();
      const day = new Date(instant).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
      expect(screen.getByText("Clos le").parentElement).toHaveTextContent(day);
      cleanup();
    }
  });

  it("overwrites nothing changed elsewhere", async () => {
    const { user } = await open();
    await user.click(title());
    await user.keyboard(" local");
    app.matters.change("m1", { title: "Ailleurs" });
    await user.keyboard("{Enter}");
    await waitFor(() => expect(app.matters.of("matter_get").length).toBeGreaterThan(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(stored().title).toBe("Ailleurs");
    expect(title()).toHaveValue("Divorce Martin local");
  });

  it("saves a title and a summary together, without a conflict", async () => {
    const { user } = await open();
    typeAtEnd(await editor(), " fin");
    await user.click(title());
    await user.keyboard(" bis{Enter}");
    await act(() => flushAll());
    await waitFor(() => expect(stored().title).toBe("Divorce Martin bis"));
    await waitFor(() => expect(texts(stored().summary as unknown as EditorDocument)).toEqual(["Premier jet fin"]));
    expect(screen.queryByText(/ailleurs/i)).not.toBeInTheDocument();
  });
});

describe("the « … » menu", () => {
  it("archives with « Annuler », then restores from the banner, the page still editable", async () => {
    const { user } = await open();
    await menu(user, "Archiver");
    expect(await screen.findByText(/^Dossier archivé le .* Il est masqué dans les listes\.$/)).toBeInTheDocument();
    expect(toasts()).toContain("Dossier archivé");
    expect(title()).toBeEnabled();
    expect(screen.queryByRole("menuitem", { name: "Supprimer" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(stored().archived_at).toBeNull());
    await menu(user, "Archiver");
    await user.click(await screen.findByRole("button", { name: "Restaurer" }));
    await waitFor(() => expect(screen.queryByText(/^Dossier archivé le/)).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    expect(toasts()).toContain("Dossier restauré");
  });

  it("changes the reference, says a taken one, refuses an empty one", async () => {
    const { user } = await open();
    await menu(user, "Modifier la référence…");
    const dialog = await screen.findByRole("dialog", { name: "Modifier la référence" });
    const input = within(dialog).getByRole("textbox", { name: "Référence" }) as HTMLInputElement;
    await waitFor(() => expect(input).toHaveFocus());
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 9]);
    const save = within(dialog).getByRole("button", { name: "Enregistrer" });
    await user.clear(input);
    await user.click(save);
    expect(await within(dialog).findByText("Saisissez la référence.")).toBeInTheDocument();
    await user.type(input, "2026-0009");
    await user.click(save);
    expect(await within(dialog).findByText("Cette référence est déjà utilisée.")).toBeInTheDocument();
    await waitFor(() => expect(input).toHaveFocus());
    await user.clear(input);
    await user.type(input, "A-1{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByText("Référence : A-1")).toBeInTheDocument();
    expect(await screen.findByText("Référence enregistrée.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Actions sur le dossier" })).toHaveFocus());
  });

  it("writes nothing for an unchanged reference", async () => {
    const { user } = await open();
    await menu(user, "Modifier la référence…");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(updates()).toEqual([]);
  });

  it("does not write over a reference changed elsewhere, then saves what was typed when asked again", async () => {
    const { user } = await open();
    await menu(user, "Modifier la référence…");
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByRole("textbox");
    await waitFor(() => expect(input).toHaveFocus());
    await user.keyboard("MIEN");
    app.matters.change("m1", { reference: "AILLEURS" });
    await user.keyboard("{Enter}");
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    expect(stored().reference).toBe("AILLEURS");
    expect(input).toHaveValue("MIEN");
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(stored().reference).toBe("MIEN");
  });

  it("takes a reference changed elsewhere into an untouched field, and saves the next one", async () => {
    const { user } = await open();
    await menu(user, "Modifier la référence…");
    const input = within(await screen.findByRole("dialog")).getByRole("textbox");
    app.matters.change("m1", { reference: "AILLEURS" });
    await changed();
    await waitFor(() => expect(input).toHaveValue("AILLEURS"));
    await user.clear(input);
    await user.type(input, "B-2{Enter}");
    await waitFor(() => expect(stored().reference).toBe("B-2"));
  });
});

describe("what features register", () => {
  it("shows a tab at its place, takes its ⌘N, and forgets it once removed", async () => {
    const onNew = vi.fn();
    removals.push(
      registerMatterTab({
        id: "notes",
        label: "contacts.group.notes",
        order: 30,
        component: ({ matter: shown }) => <button type="button">{shown.reference}</button>,
        onNew,
      }),
    );
    const early = registerMatterTab({ id: "agenda", label: "nav.agenda", order: 20, component: () => <p>Agenda</p> });
    removals.push(early);
    const { user, router } = await open();
    expect(tabs()).toEqual(["Résumé", "Agenda", "Notes"]);
    await user.click(screen.getByRole("tab", { name: "Notes" }));
    expect(router.state.location.pathname).toBe("/dossiers/m1/notes");
    expect(screen.getByRole("button", { name: "2026-0001" })).toBeInTheDocument();
    press("n");
    expect(onNew).toHaveBeenCalledWith(expect.objectContaining({ id: "m1" }));
    act(() => early());
    expect(tabs()).toEqual(["Résumé", "Notes"]);
  });

  it("opens « Nouveau dossier » with ⌘N on a tab without its own", async () => {
    await open();
    press("n");
    expect(await screen.findByRole("dialog", { name: "Nouveau dossier" })).toBeInTheDocument();
  });

  it.each(["/dossiers/m1/inconnu", "/dossiers/m1/resume"])(
    "shows the first tab at %s and corrects it",
    async (path) => {
      const { router } = await open(path);
      await waitFor(() => expect(router.state.location.pathname).toBe("/dossiers/m1"));
      expect(screen.getByRole("tab", { name: "Résumé" })).toHaveAttribute("aria-selected", "true");
    },
  );

  it("keeps the new entry of an id when the replaced one is removed", async () => {
    const tab = (label: "nav.agenda" | "nav.facturation") =>
      registerMatterTab({ id: "x", label, order: 40, component: () => null });
    const first = tab("nav.agenda");
    removals.push(tab("nav.facturation"));
    first();
    await open();
    expect(tabs()).toEqual(["Résumé", "Facturation"]);
  });

  it("fills the header slots and the menu, in their places", async () => {
    const onSelect = vi.fn();
    removals.push(
      registerMatterHeaderSlot("pin", () => <button type="button">Épingler</button>),
      registerMatterHeaderSlot("timer", ({ matter: shown }) => <button type="button">Chrono {shown.id}</button>),
      registerMatterAction({ id: "duplicate", label: "nav.agenda", order: 1, onSelect }),
    );
    const { user } = await open();
    const names = screen
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    const from = names.indexOf("Chrono m1");
    expect(names.slice(from, from + 3)).toEqual(["Chrono m1", "Épingler", "Actions sur le dossier"]);
    await user.click(screen.getByRole("button", { name: "Actions sur le dossier" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Modifier la référence…",
      "Agenda",
      "Archiver",
    ]);
    await user.click(screen.getByRole("menuitem", { name: "Agenda" }));
    await waitFor(() => expect(onSelect).toHaveBeenCalled());
    expect(onSelect.mock.calls[0]?.[1]).toBe(screen.getByRole("button", { name: "Actions sur le dossier" }));
  });
});

describe("the summary", () => {
  it("is saved on leaving the page", async () => {
    const { router } = await open();
    typeAtEnd(await editor(), " fin");
    await act(() => router.navigate({ to: "/dossiers" }));
    await waitFor(() => expect(texts(stored().summary as unknown as EditorDocument)).toEqual(["Premier jet fin"]));
  });

  it.each([
    ["merges what was appended elsewhere", ["Premier jet", "Ajout"], /ajouté/i, false],
    ["takes a rewrite made elsewhere, the local text copyable", ["Autre texte"], /.*/, true],
  ] as const)("%s", async (_, there, message, copy) => {
    await open();
    typeAtEnd(await editor(), " fin");
    app.matters.change("m1", { summary: doc(...there) as unknown as ReturnType<typeof matter>["summary"] });
    await act(() => flushAll().catch(() => {}));
    const notice = await screen.findByRole("group", { name: /./ });
    expect(notice).toHaveTextContent(message);
    expect(within(notice).queryByRole("button", { name: "Copier ma version" }) !== null).toBe(copy);
    expect(texts(stored().summary as unknown as EditorDocument)[0]).toBe(
      there[0] === "Autre texte" ? there[0] : "Premier jet fin",
    );
  });

  it("keeps an unsaved text copyable once the matter is gone", async () => {
    await open();
    typeAtEnd(await editor(), " perdu");
    app.matters.matters.delete("m1");
    await changed();
    expect(await screen.findByRole("heading", { level: 1, name: "Élément supprimé" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Copier ma version" })).toBeInTheDocument();
  });

  it("says a refused save without its reason", async () => {
    await open();
    app.matters.fail("matter_update", { kind: "validation", field: "summary", key: "rich_text.invalid" });
    typeAtEnd(await editor(), " fin");
    await act(() => flushAll().catch(() => {}));
    expect(await screen.findByText("Non enregistré")).toBeInTheDocument();
  });

  it("holds the 50-page fixture", async () => {
    app.matters.change("m1", { summary: fixture as unknown as ReturnType<typeof matter>["summary"] });
    await open();
    const box = await editor();
    await waitFor(() => expect(box.querySelectorAll(".bn-block-outer").length).toBeGreaterThan(2_000), {
      timeout: 20_000,
    });
  });
});

describe("the states", () => {
  it("shows loading, then a read error with « Réessayer »", async () => {
    const release = app.matters.hold("matter_get", { kind: "storage" });
    const { user } = await renderContactsApp("/dossiers/m1", { settled: false });
    expect(await screen.findByText("Chargement du dossier")).toBeInTheDocument();
    await act(async () => release());
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Impossible d’afficher ce dossier");
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await heading()).toBeInTheDocument();
  });

  it("says an unknown matter deleted", async () => {
    await renderContactsApp("/dossiers/nope");
    expect(await screen.findByRole("heading", { level: 1, name: "Élément supprimé" })).toBeInTheDocument();
    expect(screen.getByText("Ce dossier a été supprimé ou n’existe pas.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Retour aux dossiers" })).toHaveAttribute("href", "/dossiers");
  });
});

describe("the recording of openings", () => {
  const ids = () => gets(true).map(({ id }) => id);

  it("records once per opening, not on a refetch, a saved field or a tab change", async () => {
    removals.push(registerMatterTab({ id: "x", label: "nav.agenda", order: 40, component: () => null }));
    const { user, router } = await open();
    await user.click(screen.getByRole("tab", { name: "Agenda" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/dossiers/m1/x"));
    await user.click(title());
    await user.keyboard(" bis{Enter}");
    await waitFor(() => expect(updates()).toHaveLength(1));
    const reads = gets(false).length;
    await changed();
    await waitFor(() => expect(gets(false).length).toBeGreaterThan(reads));
    expect(ids()).toEqual(["m1"]);
  });

  it("records again at each new opening, of a matter already in the cache too", async () => {
    const { router } = await open();
    const go = (id: string) => act(() => router.navigate({ to: "/dossiers/$id", params: { id } }));
    await go("other");
    await heading("Autre");
    await go("m1");
    await heading();
    expect(ids()).toEqual(["m1", "other", "m1"]);
  });

  it("shows a cached matter without waiting for the recording, and one whose recording fails", async () => {
    const { router } = await open();
    await act(() => router.navigate({ to: "/dossiers" }));
    const release = app.matters.hold("matter_get", { kind: "storage" });
    await act(() => router.navigate({ to: "/dossiers/$id", params: { id: "m1" } }));
    await heading();
    expect(ids()).toEqual(["m1", "m1"]);
    await act(async () => release());
    expect(title()).toHaveValue("Divorce Martin");
    expect(toasts()).toEqual([]);
  });
});

describe("the pin button", () => {
  const pin = () => screen.getByRole("button", { name: "Épingler" });
  const unpin = () => screen.getByRole("button", { name: "Désépingler" });
  const writes = () => app.matters.calls.map(({ cmd }) => cmd).filter((cmd) => /matter_(un)?pin/.test(cmd));

  beforeEach(() => {
    removals.push(registerPinButton());
  });

  it("pins and unpins, with its name as tooltip and a filled icon once pinned", async () => {
    const { user } = await open();
    expect(pin().querySelector("svg")).not.toHaveClass("fill-current");
    await user.tab();
    act(() => pin().focus());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(writes()).toEqual(["matter_pin"]));
    expect(unpin()).toHaveFocus();
    expect(unpin()).toHaveClass("text-primary");
    expect(unpin().querySelector("svg")).toHaveClass("fill-current");
    await user.unhover(unpin());
    await user.hover(unpin());
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Désépingler");
    await user.click(unpin());
    await waitFor(() => expect(writes()).toEqual(["matter_pin", "matter_unpin"]));
    expect(pin()).toBeInTheDocument();
    expect(stored().pinned).toBe(false);
  });

  it("answers at once and keeps the last choice while the writes are sent", async () => {
    const { user } = await open();
    const release = app.matters.hold("matter_pin");
    await user.click(pin());
    await user.click(unpin());
    await user.click(pin());
    expect(unpin()).toBeInTheDocument();
    await act(async () => release());
    await waitFor(() => expect(writes()).toEqual(["matter_pin", "matter_unpin", "matter_pin"]));
    await waitFor(() => expect(stored().pinned).toBe(true));
    expect(unpin()).toBeInTheDocument();
  });

  it("never shows the old state once the write is stored", async () => {
    const { user } = await open();
    const release = app.matters.hold("matter_pin");
    await user.click(pin());
    const renamed = vi.fn();
    const observer = new MutationObserver(renamed);
    observer.observe(unpin(), { attributeFilter: ["aria-label"] });
    release();
    // Outside `act`, which would render only once everything has settled.
    await waitFor(() => new Promise((resolve) => setTimeout(resolve, 50)));
    observer.disconnect();
    expect(renamed).not.toHaveBeenCalled();
    expect(stored().pinned).toBe(true);
  });

  it("goes back and says why when the command fails", async () => {
    const { user } = await open();
    const release = app.matters.hold("matter_pin", { kind: "validation", field: "matter_id", key: "matter.archived" });
    await user.click(pin());
    expect(unpin()).toBeInTheDocument();
    await act(async () => release());
    await waitFor(() => expect(pin()).toBeInTheDocument());
    expect(toasts()).toEqual(["Ce dossier est archivé. Restaurez-le pour l’épingler."]);
  });

  it("follows a pin made elsewhere", async () => {
    await open();
    app.matters.matters.set("m1", { ...stored(), pinned: true });
    await act(() => events.entityChanged.emit({ entity: "pinned_matter", ids: ["m1"], source: "mcp" }));
    expect(await screen.findByRole("button", { name: "Désépingler" })).toBeInTheDocument();
  });

  it("is not there for an archived matter", async () => {
    app.matters.change("m1", { archived_at: "2026-01-01T09:00:00.000Z" });
    await open();
    expect(screen.queryByRole("button", { name: /pingler/ })).not.toBeInTheDocument();
  });
});
