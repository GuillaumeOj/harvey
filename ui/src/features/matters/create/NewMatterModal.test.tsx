import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NumberingPreview_Serialize } from "@/bindings";
import { getToasts } from "@/components/ui-kit";
import { todayLocalDate } from "@/lib/format";
import { events } from "@/lib/ipc";
import { namedRecord } from "@/test/clients";
import { press, renderContactsApp, stubGridViewport } from "@/test/contactsApp";
import { matter } from "@/test/matters";
import { FakeMattersApp, setUpMattersApp } from "@/test/mattersApp";
import { openNewMatter } from "./register";

type User = ReturnType<typeof userEvent.setup>;

let app: FakeMattersApp;
let tearDown: () => Promise<void>;

beforeEach(() => {
  app = new FakeMattersApp();
  tearDown = setUpMattersApp();
  stubGridViewport();
  app.clients.add(namedRecord("k-a", "Hélène Aubry", { stage: "client" }));
  app.clients.add(namedRecord("k-p", "Claire Aubry"));
  app.clients.add(namedRecord("k-old", "Aubry Ancien", { stage: "client", archived_at: "2026-01-01T00:00:00Z" }));
  app.matters.add(matter({ id: "seed", title: "Dossier existant" }));
});

afterEach(async () => {
  await tearDown();
  vi.restoreAllMocks();
});

const preview = (reference: string | null, ...keys: string[]): NumberingPreview_Serialize => ({
  reference,
  next_value: 1,
  errors: keys.map((key) => ({ key, field: null })) as unknown as NumberingPreview_Serialize["errors"],
});
const AREA_CODE = "numbering.area_code_missing";
const CLIENT_CODE = "numbering.client_short_code_missing";

const dialog = () => screen.getByRole("dialog", { name: "Nouveau dossier" });
const clientSearch = () => within(dialog()).getByRole("combobox", { name: /^Client/ });
const title = () => within(dialog()).getByRole("textbox", { name: /^Intitulé/ });
const select = (name: RegExp) => within(dialog()).getByRole("combobox", { name });
const button = (name: string | RegExp) => within(dialog()).getByRole("button", { name });
const referenceInput = () => within(dialog()).getByRole("textbox", { name: "Référence" });
const block = () => within(dialog()).getByRole("group", { name: "Référence" });
const sent = () => app.matters.of("matter_create").map(({ input }) => input as Record<string, unknown>);
const toasts = () => getToasts().map((toast) => toast.message);

async function open() {
  const rendered = await renderContactsApp("/dossiers");
  await screen.findByText("Dossier existant");
  press("n");
  await screen.findByRole("dialog", { name: "Nouveau dossier" });
  return rendered;
}

/** Opened with « Hélène Aubry » already chosen, as from the client's page. */
async function openWithClient() {
  await renderContactsApp("/dossiers");
  act(() => openNewMatter({ id: "k-a", name: "Hélène Aubry", stage: "client", kind: "person" }));
  await screen.findByRole("dialog", { name: "Nouveau dossier" });
}

async function choose(user: User, name = /Hélène Aubry/) {
  await user.type(clientSearch(), "aubry");
  await user.click(await screen.findByRole("option", { name }));
  await waitFor(() => expect(title()).toHaveFocus());
}

async function pick(user: User, field: RegExp, option: string | RegExp) {
  await user.click(select(field));
  await user.click(await screen.findByRole("option", { name: option }));
}

describe("the client", () => {
  it("is searched among live clients and prospects, under their headings", async () => {
    const { user } = await open();
    await waitFor(() => expect(clientSearch()).toHaveFocus());
    await user.keyboard("aubry");
    const clients = await screen.findByRole("group", { name: "Clients" });
    expect(within(clients).getAllByRole("option")).toHaveLength(1);
    expect(within(clients).getByRole("option", { name: /Hélène Aubry.*client.*Personne/ })).toBeInTheDocument();
    const prospects = screen.getByRole("group", { name: "Prospects" });
    expect(within(prospects).getByRole("option", { name: /Claire Aubry.*prospect/ })).toBeInTheDocument();
    expect((await axe.run(dialog(), { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
  });

  it("shows the chosen one, and « Changer » goes back to the search with its text", async () => {
    const { user } = await open();
    await choose(user, /Claire Aubry/);
    const row = within(dialog()).getByRole("group", { name: "Client" });
    expect(row).toHaveTextContent("Claire AubryProspectChanger");
    expect(row).toHaveAccessibleDescription("Le client ne pourra pas être modifié ensuite.");
    await user.click(button("Changer"));
    expect(clientSearch()).toHaveFocus();
    expect(clientSearch()).toHaveValue("aubry");
  });

  it("gives the focus to the title when the same client is chosen again", async () => {
    await openWithClient();
    const user = userEvent.setup();
    await user.click(button("Changer"));
    await choose(user);
  });

  it("offers « Nouveau client » on a blank field when there is no client at all", async () => {
    app.clients.records.clear();
    const { user } = await open();
    await user.click(clientSearch());
    expect(await screen.findByText("Aucun client ni prospect ne correspond.")).toHaveAttribute("role", "status");
    expect(clientSearch()).toHaveAttribute("aria-expanded", "false");
    expect(button("Nouveau client")).toBeInTheDocument();
  });

  it("offers « Nouveau client » in place of the modal when nothing matches, after asking", async () => {
    const { user } = await open();
    expect(within(dialog()).queryByRole("button", { name: "Nouveau client" })).not.toBeInTheDocument();
    await user.type(title(), "Bail");
    await user.type(clientSearch(), "zerbib");
    expect(await screen.findByText("Aucun client ni prospect ne correspond.")).toBeInTheDocument();
    // No list is open over the button.
    expect(clientSearch()).toHaveAttribute("aria-expanded", "false");
    await user.click(button("Nouveau client"));
    await user.click(await screen.findByRole("button", { name: "Abandonner" }));
    expect(await screen.findByRole("dialog", { name: "Nouveau client" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Nouveau dossier" })).not.toBeInTheDocument();
    expect(sent()).toEqual([]);
  });

  it("is required, as the title", async () => {
    const { user } = await open();
    await user.click(button("Créer"));
    expect(await within(dialog()).findByText("Ce champ est obligatoire.")).toBeInTheDocument();
    expect(within(dialog()).getByText("Saisissez l’intitulé du dossier.")).toBeInTheDocument();
    await waitFor(() => expect(clientSearch()).toHaveFocus());
    expect(sent()).toEqual([]);
  });

  it("is already chosen when the modal is opened with it, the focus on the title", async () => {
    await openWithClient();
    expect(within(dialog()).getByRole("group", { name: "Client" })).toHaveTextContent("Hélène Aubry");
    await waitFor(() => expect(title()).toHaveFocus());
    expect(await within(dialog()).findByText("2026-0002")).toBeInTheDocument();
  });

  it("says that it is archived, and that the creation is refused for it", async () => {
    const { user } = await open();
    await choose(user);
    await user.type(title(), "Divorce");
    app.matters.fail("matter_create", { kind: "validation", key: "matter.client_archived", field: "client_id" });
    await user.click(button("Créer"));
    expect(
      await within(dialog()).findByText("La fiche de ce client est archivée. Restaurez-la pour ouvrir un dossier."),
    ).toBeInTheDocument();
    await waitFor(() => expect(button("Changer")).toHaveFocus());
    expect(title()).toHaveValue("Divorce");
  });

  it("is said gone when it was deleted meanwhile", async () => {
    const { user } = await open();
    await choose(user);
    await user.type(title(), "Divorce");
    app.clients.records.delete("k-a");
    app.matters.fail("matter_create", { kind: "not_found" });
    await user.click(button("Créer"));
    await waitFor(() => expect(button("Changer")).toHaveFocus());
    expect(within(dialog()).getByRole("group", { name: "Client" })).toHaveAccessibleDescription(/Erreur/);
  });
});

describe("the creation", () => {
  it("is in the « + » menu", async () => {
    const { user } = await renderContactsApp("/personnes");
    await user.click(screen.getByRole("button", { name: /^Nouveau \(/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Nouveau dossier" }));
    expect(await screen.findByRole("dialog", { name: "Nouveau dossier" })).toBeInTheDocument();
  });

  it("sends the defaults and never an untouched preview, then opens the page", async () => {
    const { user, router } = await open();
    await choose(user);
    expect(await within(dialog()).findByText("2026-0002")).toBeInTheDocument();
    expect(block()).toHaveTextContent("Aperçu. La référence définitive est attribuée à la création.");
    expect(select(/^Statut/)).toHaveTextContent("Ouvert");
    await user.type(title(), "Divorce Aubry{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/dossiers\/n/));
    expect(sent()).toEqual([
      { client_id: "k-a", title: "Divorce Aubry", status_id: "open", opened_date: todayLocalDate() },
    ]);
    expect(toasts()).toContain("Dossier créé");
    const heading = await screen.findByRole("heading", { level: 1, name: "Divorce Aubry" });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it("sends the area and the status chosen", async () => {
    const { user } = await open();
    await choose(user);
    await pick(user, /^Domaine/, "Famille");
    await pick(user, /^Statut/, "Audience fixée");
    await user.type(title(), "Divorce");
    await user.click(button("Créer"));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ practice_area_id: "family", status_id: "hearing" });
    expect(app.matters.of("matter_reference_preview").at(-1)).toEqual({ clientId: "k-a", practiceAreaId: "family" });
  });

  it("says the reference in the toast when it is not the one of the preview", async () => {
    app.matters.preview = () => preview("2026-0001");
    const { user } = await open();
    await choose(user);
    await within(dialog()).findByText("2026-0001");
    await user.type(title(), "Divorce{Enter}");
    await waitFor(() => expect(toasts()).toContain("Dossier créé avec la référence 2026-0002."));
  });

  it("keeps what was typed when refused, with a banner", async () => {
    const { user } = await open();
    await choose(user);
    await user.type(title(), "Divorce");
    app.matters.fail("matter_create");
    await user.click(button("Créer"));
    expect(await within(dialog()).findByRole("alert")).toBeInTheDocument();
    await waitFor(() => expect(button("Créer")).toHaveFocus());
    expect(title()).toHaveValue("Divorce");
    expect(within(dialog()).getByRole("group", { name: "Client" })).toHaveTextContent("Hélène Aubry");
  });

  it("drops a status deleted from its list, and says so under the field", async () => {
    const { user } = await open();
    await choose(user);
    await pick(user, /^Statut/, "Audience fixée");
    await user.type(title(), "Divorce");
    app.contacts.refs.matter_status = app.contacts.refs.matter_status?.filter(({ id }) => id !== "hearing") ?? [];
    app.matters.fail("matter_create", { kind: "not_found" });
    await user.click(button("Créer"));
    expect(
      await within(dialog()).findByText("Cette valeur n’existe plus. Choisissez-en une autre."),
    ).toBeInTheDocument();
    expect(title()).toHaveValue("Divorce");
  });
});

describe("the reference", () => {
  it("waits for a client, without asking for a preview", async () => {
    await open();
    expect(block()).toHaveTextContent("—");
    expect(block()).toHaveTextContent("Choisissez un client : la référence sera calculée.");
    expect(button("Saisir la référence")).toBeInTheDocument();
    expect(app.matters.of("matter_reference_preview")).toEqual([]);
  });

  it("shows that it is computed after 400 ms", async () => {
    const { user } = await open();
    const release = app.matters.hold("matter_reference_preview");
    await choose(user);
    expect(await within(dialog()).findByText("Calcul de la référence…")).toBeInTheDocument();
    await act(async () => release());
    expect(await within(dialog()).findByText("2026-0002")).toBeInTheDocument();
  });

  it("becomes a field filled with the preview, sent only once edited, and goes back to automatic", async () => {
    const { user } = await open();
    await choose(user);
    await within(dialog()).findByText("2026-0002");
    await user.click(button("Modifier la référence"));
    const input = referenceInput() as HTMLInputElement;
    expect(input).toHaveFocus();
    expect(input).toHaveValue("2026-0002");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 9]);
    expect(input).toHaveAccessibleDescription("Aperçu. La référence définitive est attribuée à la création.");
    await user.keyboard("AUBRY-1");
    expect(input).toHaveAccessibleDescription("Cette référence sera enregistrée telle quelle.");
    await user.click(button("Revenir à la référence automatique"));
    expect(button("Modifier la référence")).toHaveFocus();
    await user.click(button("Modifier la référence"));
    expect(referenceInput()).toHaveValue("2026-0002");
    await user.type(title(), "Divorce{Enter}");
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).not.toHaveProperty("reference");
  });

  it("is sent as typed, and said taken on its field", async () => {
    const { user } = await open();
    await choose(user);
    await user.click(button(/référence$/));
    await user.clear(referenceInput());
    await user.type(referenceInput(), "AUBRY-1");
    await user.type(title(), "Divorce");
    app.matters.fail("matter_create", { kind: "conflict", key: "matter.reference_taken" });
    await user.click(button("Créer"));
    expect(await within(dialog()).findByText("Cette référence est déjà utilisée.")).toBeInTheDocument();
    await waitFor(() => expect(referenceInput()).toHaveFocus());
    expect(referenceInput()).toHaveAttribute("aria-invalid", "true");
    expect(referenceInput()).toHaveValue("AUBRY-1");
    expect(sent()[0]).toMatchObject({ reference: "AUBRY-1", title: "Divorce" });
    await user.type(referenceInput(), "2");
    expect(within(dialog()).queryByText("Cette référence est déjà utilisée.")).not.toBeInTheDocument();
  });

  it("says what the preview lacks, each with its way out", async () => {
    app.matters.preview = (_client, area) =>
      area === "rural" ? preview(null, AREA_CODE, CLIENT_CODE) : preview(null, AREA_CODE);
    const { user, router } = await open();
    await choose(user);
    expect(await within(dialog()).findByText("Choisissez un domaine : la référence en dépend.")).toBeInTheDocument();
    await pick(user, /^Domaine/, "Droit rural");
    expect(await within(dialog()).findByText(/Le domaine « Droit rural » n’a pas de code\./)).toBeInTheDocument();
    expect(block()).toHaveTextContent("Hélène Aubry n’a pas de code court.");
    await user.click(button("Ouvrir les listes de choix"));
    expect(app.contacts.of("settings_window_open")).toEqual([{ section: "reference_lists" }]);
    await user.type(title(), "Bornage");
    await user.click(button("Ouvrir sa fiche"));
    await user.click(await screen.findByRole("button", { name: "Abandonner" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/clients/k-a"));
  });

  it("is read again once a code was added elsewhere", async () => {
    app.matters.preview = () => preview(null, CLIENT_CODE);
    const { user } = await open();
    await choose(user);
    expect(await within(dialog()).findByText(/n’a pas de code court/)).toBeInTheDocument();
    app.matters.preview = () => preview("AUB-1");
    await act(() => events.entityChanged.emit({ entity: "client", ids: ["k-a"], source: "app" }));
    expect(await within(dialog()).findByText("AUB-1")).toBeInTheDocument();
  });

  it("says a refused creation on the block and focuses the area, until the area changes", async () => {
    const { user } = await open();
    await choose(user);
    await within(dialog()).findByText("2026-0002");
    await user.type(title(), "Bornage");
    app.matters.fail("matter_create", { kind: "validation", key: AREA_CODE, field: "practice_area_id" });
    await user.click(button("Créer"));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Choisissez un domaine");
    await waitFor(() => expect(select(/^Domaine/)).toHaveFocus());
    expect(title()).toHaveValue("Bornage");
    await pick(user, /^Domaine/, "Famille");
    expect(await within(dialog()).findByText("2026-0002")).toBeInTheDocument();
    expect(within(dialog()).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("is neutral again on coming back to the choices that were refused", async () => {
    app.matters.preview = (_client, area) => (area === null ? preview(null, AREA_CODE) : preview("FAM-1"));
    const { user } = await open();
    await choose(user);
    // The block as a whole: the announcement may say the same words as the hint.
    const hint = "Choisissez un domaine : la référence en dépend.";
    await waitFor(() => expect(block()).toHaveTextContent(hint));
    await user.type(title(), "Bornage");
    app.matters.fail("matter_create", { kind: "validation", key: AREA_CODE, field: "practice_area_id" });
    await user.click(button("Créer"));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Choisissez un domaine");
    await pick(user, /^Domaine/, "Famille");
    await within(dialog()).findByText("FAM-1");
    await pick(user, /^Domaine/, "Non renseigné");
    await waitFor(() => expect(block()).toHaveTextContent(hint));
    expect(within(dialog()).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("focuses the button of the block when the client has no code, and a manual reference unblocks", async () => {
    const { user } = await open();
    await choose(user);
    await user.type(title(), "Bornage");
    app.matters.fail("matter_create", { kind: "validation", key: CLIENT_CODE, field: "client_id" });
    await user.click(button("Créer"));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("n’a pas de code court");
    await waitFor(() => expect(button("Saisir la référence")).toHaveFocus());
    await user.click(button("Saisir la référence"));
    await user.keyboard("B-1");
    await user.click(button("Créer"));
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toMatchObject({ reference: "B-1" });
  });

  it("says a preview that failed, and asks again", async () => {
    app.matters.fail("matter_reference_preview");
    const { user } = await open();
    await choose(user);
    expect(await within(dialog()).findByText("La référence n’a pas pu être calculée.")).toBeInTheDocument();
    await user.click(button("Réessayer"));
    expect(await within(dialog()).findByText("2026-0002")).toBeInTheDocument();
  });

  it("announces the preview", async () => {
    const { user } = await open();
    await choose(user);
    expect(await within(dialog()).findByText("Référence prévue : 2026-0002.")).toHaveAttribute("role", "status");
  });
});
