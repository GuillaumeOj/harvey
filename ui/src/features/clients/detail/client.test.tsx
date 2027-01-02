import { act, screen, waitFor, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { events } from "@/bindings";
import { getToasts } from "@/components/ui-kit";
import type { Client } from "@/features/contacts/keys";
import { BILLING_REFUSAL, clientRecord, tag } from "@/test/clients";
import { FakeApp, setUpClientsApp } from "@/test/clientsApp";
import { affiliation, company, contactPoint, person } from "@/test/contacts";
import { renderContactsApp, stubGridViewport } from "@/test/contactsApp";
import { registerClientTab } from "./tabs";

type User = ReturnType<typeof userEvent.setup>;

let app: FakeApp;
let tearDown: () => Promise<void>;

const ADDRESS = { line1: "12 rue des Lilas", line2: null, postal_code: "44000", city: "Nantes", country: "FR" };
const POINTS = [
  contactPoint("work", { value: "bureau@exemple.fr" }),
  contactPoint("home", { value: "h.aubry@exemple.fr", is_primary: true, label: "Personnel" }),
  contactPoint("phone", { kind: "phone", value: "06 12 34 56 78" }),
];

/** Hélène Aubry, a prospect. */
const prospect = (fields: Partial<Client> = {}) =>
  clientRecord({
    contact: { kind: "person", id: "p1", display_name: "Hélène Aubry", archived_at: null },
    contact_points: POINTS,
    billing: { name: "Hélène Aubry", address: ADDRESS, siren: null, vat_number: null },
    ...fields,
  });

/** Benali Conseil, a professional whose company has every number. */
const NUMBERS = { siren: "552081317", vat_number: "FR23552081317" };
const firm = (fields: Partial<Client> = {}) =>
  clientRecord({
    contact: { kind: "company", id: "c1", display_name: "Benali Conseil", archived_at: null },
    is_professional: true,
    billing: { name: "Benali Conseil", address: ADDRESS, ...NUMBERS },
    ...fields,
  });
const asClient = (fields: Partial<Client> = {}): Partial<Client> => ({
  stage: "client",
  prospect_status: null,
  client_status: { ...tag("active"), label: "Actif", semantic: null },
  ...fields,
});

beforeEach(() => {
  stubGridViewport();
  app = new FakeApp();
  tearDown = setUpClientsApp();
  app.contacts.persons.set(
    "p1",
    person({
      first_name: "Hélène",
      last_name: "Aubry",
      profession: "Gérante",
      contact_points: POINTS,
      affiliations: [
        affiliation({ is_primary_contact: true }),
        affiliation({
          id: "a2",
          active: false,
          end_date: "2020-01-31",
          company: { id: "c2", display_name: "Ancienne SARL", archived: false },
        }),
      ],
    }),
  );
  app.contacts.companies.set("c1", company({ name: "Benali Conseil", legal_form: "SAS", ...NUMBERS }));
  app.clients.fallbacks.set("k1", { address: ADDRESS, ...NUMBERS });
  app.clients.add(prospect());
});

afterEach(async () => {
  await tearDown();
  vi.restoreAllMocks();
});

/** Settled: a change made elsewhere is only seen when a test says so, not by the second read of a page just opened. */
const show = (...record: Client[]) => {
  app.clients.add(...record);
  return renderContactsApp("/clients/k1", { settled: true });
};
const heading = (name: string) => screen.findByRole("heading", { level: 1, name });
/** The card of the loaded page, not its skeleton. */
const group = async (name: string) => {
  await waitFor(() => expect(document.querySelector("[aria-busy]")).toBeNull());
  return screen.findByRole("group", { name });
};
const list = (name: string) => screen.findByRole("combobox", { name });
const text = (name: string) => screen.findByRole("textbox", { name });
const button = (name: string) => screen.getByRole("button", { name });
const tabs = () => screen.getAllByRole("tab");
const tab = (name: string) => screen.getByRole("tab", { name });
const inDialog = () => within(screen.getByRole("dialog"));
const stored = () => app.clients.records.get("k1") as Client;
const patches = () => app.clients.of("client_update").map((args) => args.patch);
const changed = () => act(() => events.entityChanged.emit({ entity: "client", ids: ["k1"], source: "mcp" }));
const messages = () => getToasts().map((item) => item.message);
const section = () =>
  within(screen.getByRole("navigation", { name: /principale/i }))
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page")
    .map((link) => link.textContent);
const breadcrumb = (name: string) => within(screen.getByRole("main")).getByRole("link", { name });

async function pick(user: User, name: string, option: string) {
  await user.click(await list(name));
  await user.click(await screen.findByRole("option", { name: option }));
}

describe("the page", () => {
  it("of a prospect: section, header, the first e-mail and phone, no violation", async () => {
    await show();
    await heading("Hélène Aubry");
    expect(document.title).toBe("Prospects · Harvey");
    expect(breadcrumb("Prospects")).toHaveAttribute("href", expect.stringContaining("/prospects"));
    expect(section()).toEqual(["Prospects"]);
    expect(screen.getByText("Prospect · Personne")).toBeInTheDocument();
    const header = within(screen.getByRole("banner", { hidden: true }) ?? document.body);
    expect(header.getByRole("link", { name: "Écrire à h.aubry@exemple.fr" })).toBeInTheDocument();
    expect(header.queryByRole("link", { name: /bureau@/ })).not.toBeInTheDocument();
    expect(header.getByRole("link", { name: "Appeler 06 12 34 56 78" })).toBeInTheDocument();
    await screen.findByText("Gérante");
    const main = screen.getByRole("main");
    expect((await axe.run(main, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
  });

  it("of a client: its section, no conversion, « Nouveau dossier » described as not ready", async () => {
    await show(prospect(asClient({ converted_at: "2026-02-02T10:00:00Z", contact_points: [] })));
    await heading("Hélène Aubry");
    expect(document.title).toBe("Clients · Harvey");
    expect(section()).toEqual(["Clients"]);
    expect(screen.queryByRole("button", { name: "Convertir en client" })).not.toBeInTheDocument();
    const matter = button("Nouveau dossier");
    expect(matter).toHaveAttribute("aria-disabled", "true");
    expect(matter).toHaveAccessibleDescription("Bientôt disponible");
    expect(screen.getByText("Converti le").parentElement).toHaveTextContent("02/02/2026");
    expect(screen.queryByRole("combobox", { name: "Source" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Premier contact" })).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/redevenir|prospect\b.*reconvertir/i);
  });

  it("opened from a list belongs to that list while it loads", async () => {
    const { router } = await renderContactsApp("/prospects");
    await screen.findByText("Hélène Aubry");
    const release = app.clients.hold("client_get");
    await act(() => router.navigate({ to: "/clients/$id", params: { id: "k1" } }));
    await heading("Chargement de la fiche");
    expect(section()).toEqual(["Prospects"]);
    expect(tabs()).toHaveLength(7);
    expect(await screen.findByRole("heading", { level: 2, name: "Suivi" })).toBeInTheDocument();
    act(release);
    expect(await heading("Hélène Aubry")).toHaveFocus();
  });

  it("says that the contact is archived", async () => {
    const contact = {
      kind: "person",
      id: "p1",
      display_name: "Hélène Aubry",
      archived_at: "2026-01-01T00:00:00Z",
    } as const;
    await show(prospect({ contact }));
    expect(await screen.findByText("Prospect · Personne · Fiche personne archivée")).toBeInTheDocument();
  });

  it("of a record that does not exist leads back to the clients", async () => {
    await renderContactsApp("/clients/nobody");
    await heading("Élément supprimé");
    expect(screen.getByRole("link", { name: "Retour aux clients" })).toBeInTheDocument();
    expect(section()).toEqual(["Clients"]);
  });

  it("deleted elsewhere says so", async () => {
    await show();
    await heading("Hélène Aubry");
    app.clients.records.clear();
    await changed();
    expect(await heading("Élément supprimé")).toHaveFocus();
  });
});

describe("the tabs", () => {
  it("are seven, moved with the keyboard, and replace the address without moving the focus", async () => {
    const { router, user } = await renderContactsApp("/prospects");
    await screen.findByText("Hélène Aubry");
    await act(() => router.navigate({ to: "/clients/$id", params: { id: "k1" } }));
    await heading("Hélène Aubry");
    expect(tabs().map((item) => item.textContent)).toEqual([
      "Aperçu",
      "Dossiers",
      "Notes",
      "Agenda",
      "Fichiers",
      "Facturation",
      "Liens",
    ]);
    act(() => tab("Aperçu").focus());
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/clients/k1/liens"));
    expect(tab("Liens")).toHaveFocus();
    expect(tab("Liens")).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/clients/k1"));
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/clients/k1/dossiers"));
    expect(tab("Dossiers")).toHaveFocus();
    const panel = screen.getByRole("tabpanel", { name: "Dossiers" });
    expect(within(panel).getByRole("heading", { level: 2, name: "Bientôt disponible" })).toBeInTheDocument();
    expect(panel).toHaveAttribute("tabindex", "0");
    act(() => router.history.back());
    await screen.findByRole("heading", { level: 1, name: "Prospects" });
  });

  it("replaces « Bientôt disponible » by one registration", async () => {
    const remove = registerClientTab({
      id: "notes",
      component: ({ record }) => <button type="button">{record.contact.display_name}</button>,
    });
    await renderContactsApp("/clients/k1/notes");
    expect(await screen.findByRole("button", { name: "Hélène Aubry" })).toBeInTheDocument();
    expect(screen.getByRole("tabpanel")).not.toHaveAttribute("tabindex");
    remove();
  });

  it("« Liens » shows the contact and its affiliations, to read only", async () => {
    await renderContactsApp("/clients/k1/liens");
    const links = await group("Sociétés");
    expect(await within(links).findByRole("link", { name: "Atelier Durand" })).toBeInTheDocument();
    expect(within(links).getByRole("list", { name: "Passés" })).toHaveTextContent("Ancienne SARL");
    expect(within(links).getByText("Contact principal")).toBeInTheDocument();
    expect(within(links).queryByRole("button")).not.toBeInTheDocument();
    expect(within(await group("Personne")).getByRole("link", { name: "Hélène Aubry" })).toHaveAttribute(
      "href",
      expect.stringContaining("/personnes/p1"),
    );
  });
});

describe("« Suivi »", () => {
  it("saves a choice, takes it back, and never offers a converted status", async () => {
    const { user } = await show();
    await user.click(await list("Statut"));
    await screen.findByRole("option", { name: "met" });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["new", "met", "lost", "dropped"]);
    await user.click(screen.getByRole("option", { name: "met" }));
    await waitFor(() => expect(patches()).toEqual([{ prospect_status_id: "met" }]));
    await pick(user, "Domaine envisagé", "Affaires");
    await waitFor(() => expect(patches().at(-1)).toEqual({ expected_area_id: "business" }));
    await waitFor(async () => expect(await list("Domaine envisagé")).toHaveTextContent("Affaires"));
    await pick(user, "Domaine envisagé", "Non renseigné");
    await waitFor(() => expect(patches().at(-1)).toEqual({ expected_area_id: "" }));
  });

  it("shows a colour dot on the status only", async () => {
    const website = { id: "website", label: "Site web", color: "bordeaux", semantic: null, active: true } as const;
    const business = { id: "business", label: "Affaires", color: "ardoise", semantic: null, active: true } as const;
    await show(prospect({ source: website, expected_area: business }));
    const dot = async (name: string) => (await list(name)).querySelector(".rounded-full");
    expect(await dot("Statut")).not.toBeNull();
    expect(await list("Source")).toHaveTextContent("Site web");
    expect(await dot("Source")).toBeNull();
    expect(await list("Domaine envisagé")).toHaveTextContent("Affaires");
    expect(await dot("Domaine envisagé")).toBeNull();
  });

  it("writes the short code in capitals and shows a taken one under its field", async () => {
    app.clients.before("client_update", () => {
      throw { kind: "conflict", key: "client.short_code_taken" };
    });
    const { user } = await show();
    const code = await text("Code court");
    expect(code).toHaveAccessibleDescription("1 à 10 lettres majuscules ou chiffres.");
    await user.type(code, "aubry{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce code est déjà utilisé par une autre fiche.");
    expect(patches()).toEqual([{ short_code: "AUBRY" }]);
  });

  it("refuses a date that does not exist, and saves a good one", async () => {
    const { user } = await show();
    const date = await text("Premier contact");
    await user.type(date, "31/02/2026{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Cette date n’existe pas");
    await user.clear(date);
    await user.type(date, "02/03/2026{Enter}");
    await waitFor(() => expect(patches()).toEqual([{ first_contact_date: "2026-03-02" }]));
  });

  it("keeps the source of a client on screen once emptied", async () => {
    const website = { id: "website", label: "Site web", color: "bordeaux", semantic: null, active: true } as const;
    const { user } = await show(prospect(asClient({ source: website })));
    await pick(user, "Source", "Non renseigné");
    await waitFor(() => expect(patches()).toEqual([{ source_id: "" }]));
    await waitFor(() => expect(stored().source).toBeNull());
    expect(await list("Source")).toHaveTextContent("Non renseigné");
  });

  it("asks for the reason of a loss; cancelled, the status stays", async () => {
    const { user } = await show();
    await pick(user, "Statut", "lost");
    await screen.findByRole("dialog", { name: "Marquer comme perdu" });
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(/^Hélène Aubry passera au statut «\s?lost\s?»\.$/);
    expect(inDialog().getByText("0 / 500")).toBeInTheDocument();
    await waitFor(() => expect(inDialog().getByRole("textbox", { name: "Motif" })).toHaveFocus());
    await user.click(inDialog().getByRole("button", { name: "Marquer comme perdu" }));
    expect(await inDialog().findByText("Saisissez le motif.")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const statusList = await list("Statut");
    expect(statusList).toHaveTextContent("new");
    await waitFor(() => expect(statusList).toHaveFocus());
    expect(await screen.findByText("Déplacement annulé.")).toBeInTheDocument();
    expect(patches()).toEqual([]);
  });

  it("records the loss with its reason, then edits it in place", async () => {
    const { user } = await show();
    await pick(user, "Statut", "lost");
    await screen.findByRole("dialog");
    await user.keyboard("Trop cher{Enter}pour lui{Meta>}{Enter}{/Meta}");
    await waitFor(() =>
      expect(patches()).toEqual([{ prospect_status_id: "lost", lost_reason: "Trop cher\npour lui" }]),
    );
    const reason = await text("Motif");
    expect(reason).toHaveValue("Trop cher\npour lui");
    await user.click(reason);
    await user.keyboard("{Enter}Fin{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(patches().at(-1)).toEqual({ lost_reason: "Trop cher\npour lui\nFin" }));
    await pick(user, "Statut", "dropped");
    await waitFor(() => expect(patches().at(-1)).toEqual({ prospect_status_id: "dropped" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the reason typed when the status changed elsewhere; sent again, it is recorded", async () => {
    const { user } = await show();
    await pick(user, "Statut", "lost");
    await screen.findByRole("dialog");
    await user.keyboard("Trop cher");
    app.clients.change("k1", { prospect_status: tag("met") });
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(await inDialog().findByRole("alert")).toHaveTextContent("modifié entre-temps");
    expect(inDialog().getByRole("textbox", { name: "Motif" })).toHaveValue("Trop cher");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(stored()).toMatchObject({ prospect_status: { id: "lost" }, lost_reason: "Trop cher" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("says that a status was deleted from its list meanwhile, and still takes other changes", async () => {
    const { user } = await show();
    app.clients.fail("client_update", { kind: "not_found" });
    await pick(user, "Statut", "met");
    expect(await screen.findByRole("alert")).toHaveTextContent("Cette valeur n’existe plus.");
    await user.type(await text("Code court"), "AUB{Enter}");
    await waitFor(() => expect(patches().at(-1)).toEqual({ short_code: "AUB" }));
  });

  it("keeps the reason typed when the status was deleted from its list meanwhile", async () => {
    const { user } = await show();
    await pick(user, "Statut", "lost");
    await screen.findByRole("dialog");
    await user.keyboard("Trop cher");
    app.clients.fail("client_update", { kind: "not_found" });
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(await inDialog().findByRole("alert")).toHaveTextContent("Cette valeur n’existe plus.");
    expect(inDialog().getByRole("textbox", { name: "Motif" })).toHaveValue("Trop cher");
  });

  it("records a loss chosen while the status before it is saving, without a conflict", async () => {
    const { user } = await show();
    const release = app.clients.hold("client_update");
    await pick(user, "Statut", "met");
    await pick(user, "Statut", "lost");
    act(release);
    await screen.findByRole("dialog");
    await user.keyboard("Trop cher{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(stored()).toMatchObject({ prospect_status: { id: "lost" }, lost_reason: "Trop cher" });
  });

  it("asks for the reason of a loss chosen again while the prospect is leaving « lost »", async () => {
    const { user } = await show(prospect({ prospect_status: tag("lost"), lost_reason: "Trop cher" }));
    const release = app.clients.hold("client_update");
    await pick(user, "Statut", "met");
    await pick(user, "Statut", "lost");
    release();
    await screen.findByRole("dialog", { name: "Marquer comme perdu" });
    await user.type(inDialog().getByRole("textbox", { name: /^Motif/ }), "Parti ailleurs");
    await user.click(inDialog().getByRole("button", { name: "Marquer comme perdu" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(stored()).toMatchObject({ prospect_status: { id: "lost" }, lost_reason: "Parti ailleurs" });
  });

  it("keeps the reason of a loss whose change to another status was refused", async () => {
    const { user } = await show(prospect({ prospect_status: tag("lost"), lost_reason: "Trop cher" }));
    app.clients.fail("client_update");
    await pick(user, "Statut", "met");
    await waitFor(() => expect(patches()).toHaveLength(1));
    await pick(user, "Statut", "dropped");
    await waitFor(() => expect(stored()).toMatchObject({ prospect_status: { id: "dropped" } }));
    expect(stored().lost_reason).toBe("Trop cher");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the loss recorded in place of a choice refused before it", async () => {
    const { user } = await show();
    app.clients.fail("client_update");
    await pick(user, "Statut", "met");
    await screen.findByRole("alert");
    await pick(user, "Statut", "lost");
    await screen.findByRole("dialog");
    await user.keyboard("Trop cher{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await list("Statut")).toHaveTextContent("lost");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the reason of a new loss in place of one that could not be saved before it", async () => {
    const { user } = await show(prospect({ prospect_status: tag("lost"), lost_reason: "Trop cher" }));
    await user.click(await text("Motif"));
    app.clients.fail("client_update");
    await user.keyboard(" pour lui{Meta>}{Enter}{/Meta}");
    await screen.findByRole("alert");
    // Leaving the field tries again.
    app.clients.fail("client_update");
    await pick(user, "Statut", "met");
    await waitFor(() => expect(stored()).toMatchObject({ prospect_status: { id: "met" } }));
    await pick(user, "Statut", "lost");
    await screen.findByRole("dialog");
    await user.keyboard("Parti ailleurs{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await text("Motif")).toHaveValue("Parti ailleurs");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(stored().lost_reason).toBe("Parti ailleurs");
  });

  it("keeps the caret where a letter was typed in the code", async () => {
    const { user } = await show(prospect({ short_code: "ABCD" }));
    const code = (await text("Code court")) as HTMLTextAreaElement;
    await user.type(code, "x", { initialSelectionStart: 1, initialSelectionEnd: 1 });
    expect(code.selectionStart).toBe(2);
    await user.keyboard("y{Enter}");
    await waitFor(() => expect(patches()).toEqual([{ short_code: "AXYBCD" }]));
  });

  it("closes the reason dialog when the prospect was converted elsewhere", async () => {
    const { user } = await show();
    await pick(user, "Statut", "lost");
    await screen.findByRole("dialog");
    await user.keyboard("Trop cher");
    app.clients.change("k1", asClient());
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(messages()).toEqual(["Ce prospect est déjà client."]);
    await waitFor(() => expect(breadcrumb("Clients")).toBeInTheDocument());
  });
});

describe("« Contact » and « Profil de facturation »", () => {
  it("read the contact, whose own page changes it", async () => {
    await show();
    const card = await group("Contact");
    expect(await within(card).findByText("Gérante")).toBeInTheDocument();
    expect(within(card).getByRole("list", { name: "Courriel" })).toHaveTextContent("Principal");
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
    expect(card).toHaveTextContent("se modifient sur la fiche de la personne");
    expect(screen.getByRole("link", { name: "Ouvrir la fiche de Hélène Aubry" })).toBeInTheDocument();
  });

  it("offers to read the contact again after a failure, the rest of the page being there", async () => {
    app.contacts.fail("person_get", { kind: "internal" });
    const { user } = await show();
    const card = await group("Contact");
    const retry = await within(card).findByRole("button", { name: "Réessayer" });
    expect(await list("Statut")).toBeInTheDocument();
    await user.click(retry);
    expect(await within(card).findByText("Gérante")).toBeInTheDocument();
  });

  it("says that the database is unavailable when the contact cannot be read", async () => {
    app.contacts.fail("person_get", { kind: "storage" });
    await show();
    const card = await group("Contact");
    expect(await within(card).findByRole("alert")).toHaveTextContent(
      "La base de données est momentanément indisponible.",
    );
  });

  it("marks what follows the contact, and what a professional client in France misses", async () => {
    await show(
      firm(asClient({ billing: { name: "Benali Conseil", address: ADDRESS, siren: "552081317", vat_number: null } })),
    );
    const card = await group("Profil de facturation");
    expect(within(card).getAllByText("Suit la fiche")).toHaveLength(3);
    expect(card).toHaveTextContent("12 rue des Lilas, 44000 Nantes");
    expect(card).toHaveTextContent("Il manque le SIREN ou le numéro de TVA.");
  });

  it.each([
    ["a prospect", firm({ billing: { name: "B", address: ADDRESS, siren: null, vat_number: null } })],
    [
      "a foreign client",
      firm(asClient({ billing: { name: "B", address: { ...ADDRESS, country: "BE" }, siren: null, vat_number: null } })),
    ],
    [
      "a consumer",
      firm(asClient({ is_professional: false, billing: { name: "B", address: null, siren: null, vat_number: null } })),
    ],
  ])("does not ask %s for the numbers", async (_, record) => {
    await show(record);
    expect(await group("Profil de facturation")).not.toHaveTextContent("Il manque");
  });
});

describe("the billing dialog", () => {
  const openBilling = async (record: Client) => {
    const { user } = await show(record);
    await user.click(await screen.findByRole("button", { name: "Modifier le profil de facturation" }));
    await screen.findByRole("dialog", { name: "Profil de facturation" });
    return user;
  };
  const field = (name: RegExp) => inDialog().getByRole("textbox", { name });
  const save = (user: User) => user.click(inDialog().getByRole("button", { name: "Enregistrer" }));

  it("says what an empty field takes from the contact, and saves what is typed", async () => {
    const user = await openBilling(firm(asClient()));
    await waitFor(() => expect(inDialog().getByRole("radio", { name: "Professionnel" })).toHaveFocus());
    expect(field(/^Nom de facturation/)).toHaveAccessibleDescription(/^Laissez vide pour reprendre\s: Benali Conseil$/);
    expect(inDialog().getByRole("group", { name: /Adresse de facturation/ })).toHaveAccessibleDescription(
      /^Laissez vide pour reprendre l’adresse de la fiche\s: 12 rue des Lilas, 44000 Nantes$/,
    );
    expect(field(/^SIREN/)).toHaveAccessibleDescription(/^Laissez vide pour reprendre\s: 552\s081\s317$/);
    expect(
      (await axe.run(screen.getByRole("dialog"), { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
    await user.type(field(/^Nom de facturation/), "Benali SAS");
    await user.type(field(/^Adresse/), "1 place Royale");
    await save(user);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(patches()).toEqual([
      {
        is_professional: true,
        billing_name: "Benali SAS",
        billing_address: { line1: "1 place Royale", line2: "", postal_code: "", city: "", country: "FR" },
        billing_siren: "",
        billing_vat_number: "",
      },
    ]);
    expect(await screen.findByText("Profil de facturation enregistré.")).toBeInTheDocument();
    await waitFor(() => expect(button("Modifier le profil de facturation")).toHaveFocus());
    expect(await group("Profil de facturation")).toHaveTextContent("Benali SAS");
  });

  it("asks for the two numbers in France only", async () => {
    app.contacts.companies.set("c1", company({ name: "Benali Conseil" }));
    app.clients.fallbacks.clear();
    const bare = { name: "Benali Conseil", address: null, siren: null, vat_number: null };
    const user = await openBilling(firm(asClient({ billing: bare })));
    expect(inDialog().getByText("La fiche n’a pas d’adresse.")).toBeInTheDocument();
    await save(user);
    expect(await inDialog().findByText(/Le SIREN est obligatoire/)).toBeInTheDocument();
    expect(inDialog().getByText(/Le numéro de TVA est obligatoire/)).toBeInTheDocument();
    await waitFor(() => expect(field(/^SIREN/)).toHaveFocus());
    expect(patches()).toEqual([]);
    await user.type(field(/^Ville/), "Bruxelles");
    const country = inDialog().getByRole("combobox", { name: "Pays" });
    await user.clear(country);
    await user.type(country, "Belg");
    await user.click(await screen.findByRole("option", { name: /Belgique/ }));
    expect(field(/^SIREN/)).toHaveAccessibleName(/facultatif/);
    await save(user);
    await waitFor(() => expect(stored().billing_address).toMatchObject({ city: "Bruxelles", country: "BE" }));
  });

  it.each([
    ["billing_siren", "client.siren_invalid", /^SIREN/, "Ce SIREN n’est pas valide."],
    ["billing_vat_number", "client.vat_siren_mismatch", /^N° de TVA/, "doivent être le SIREN"],
    ["billing_address.city", "client.too_long", /^Ville/, "Ce texte est trop long."],
  ] as const)("shows a refusal of %s (%s) on its field", async (name, key, label, message) => {
    const user = await openBilling(firm(asClient()));
    app.clients.fail("client_update", { kind: "validation", field: name, key });
    await save(user);
    await waitFor(() => expect(field(label)).toHaveAccessibleDescription(expect.stringContaining(message)));
    expect(field(label)).toHaveFocus();
  });

  it("hides the numbers of a consumer and does not send them, unless some are stored", async () => {
    const user = await openBilling(prospect({ is_professional: true }));
    await user.click(inDialog().getByRole("radio", { name: "Particulier" }));
    expect(inDialog().queryByRole("textbox", { name: /^SIREN/ })).not.toBeInTheDocument();
    await save(user);
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]).not.toHaveProperty("billing_siren");
  });

  it("keeps the stored numbers of a consumer on screen", async () => {
    await openBilling(
      prospect({
        billing_siren: "552081317",
        billing: { name: "H", address: null, siren: "552081317", vat_number: null },
      }),
    );
    expect(field(/^SIREN/)).toHaveDisplayValue(/^552\s081\s317$/);
  });

  it("on a version changed elsewhere: untouched fields take the stored values, and saving again works", async () => {
    const user = await openBilling(firm(asClient()));
    await user.type(field(/^Nom de facturation/), "Benali SAS");
    app.clients.change("k1", { billing_siren: "732829320" });
    await save(user);
    expect(await inDialog().findByRole("alert")).toHaveTextContent("modifié entre-temps");
    expect(field(/^Nom de facturation/)).toHaveValue("Benali SAS");
    expect(field(/^SIREN/)).toHaveDisplayValue(/^732\s829\s320$/);
    await save(user);
    await waitFor(() => expect(stored()).toMatchObject({ billing_name: "Benali SAS", billing_siren: "732829320" }));
  });

  it("follows a change of something else without a conflict", async () => {
    const user = await openBilling(firm(asClient()));
    await user.type(field(/^Nom de facturation/), "Benali SAS");
    app.clients.change("k1", { short_code: "BEN" });
    await changed();
    await waitFor(() => expect(app.clients.of("client_get").length).toBeGreaterThan(1));
    await waitFor(async () => expect(screen.getByDisplayValue("BEN")).toBeInTheDocument());
    await save(user);
    await waitFor(() => expect(stored().billing_name).toBe("Benali SAS"));
    expect(patches()).toHaveLength(1);
  });

  it("on a record deleted elsewhere: the page says so", async () => {
    const user = await openBilling(firm(asClient()));
    app.clients.records.clear();
    await save(user);
    expect(await heading("Élément supprimé")).toBeInTheDocument();
  });
});

describe("the conversion", () => {
  const convert = async (user: User) => user.click(await screen.findByRole("button", { name: "Convertir en client" }));

  it("makes a client of the prospect, says it without a link, and moves to the section of clients", async () => {
    const { user } = await show();
    const release = app.clients.hold("prospect_convert");
    expect(await screen.findByRole("button", { name: "Convertir en client" })).toHaveAccessibleDescription(
      "La conversion est définitive.",
    );
    await convert(user);
    expect(await screen.findByRole("button", { name: "Conversion…" })).toHaveAttribute("aria-busy", "true");
    await user.click(button("Conversion…"));
    act(release);
    await waitFor(() => expect(breadcrumb("Clients")).toBeInTheDocument());
    expect(app.clients.of("prospect_convert")).toHaveLength(1);
    expect(getToasts()).toMatchObject([{ kind: "success", message: "Prospect converti en client" }]);
    expect(getToasts()[0]?.action).toBeUndefined();
    expect(await heading("Hélène Aubry")).toHaveFocus();
    expect(section()).toEqual(["Clients"]);
  });

  const refuse = (field: string, key: string) =>
    app.clients.fail("prospect_convert", { kind: "validation", field, key });

  it("refused for its billing: the dialog says why, saves, converts, then gives the focus to the name", async () => {
    app.contacts.companies.set("c1", company({ name: "Benali Conseil" }));
    app.clients.fallbacks.clear();
    refuse("billing_siren", "client.professional_requires_siren");
    refuse("billing_vat_number", "client.vat_siren_mismatch");
    const { user } = await show(
      firm({ billing: { name: "Benali Conseil", address: ADDRESS, siren: null, vat_number: null } }),
    );
    await convert(user);
    await screen.findByRole("dialog", { name: "Profil de facturation" });
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(/pour convertir ce prospect/);
    const siren = inDialog().getByRole("textbox", { name: /^SIREN/ });
    await waitFor(() => expect(siren).toHaveFocus());
    expect(siren).toHaveAccessibleDescription(expect.stringContaining("Le SIREN est obligatoire"));
    await user.type(siren, "552081317");
    const vat = inDialog().getByRole("textbox", { name: /^N° de TVA/ });
    await user.type(vat, "FR40732829320");
    await user.click(inDialog().getByRole("button", { name: "Enregistrer et convertir" }));
    await waitFor(() => expect(vat).toHaveAccessibleDescription(expect.stringContaining("doivent être le SIREN")));
    await waitFor(() => expect(vat).toHaveFocus());
    expect(stored()).toMatchObject({ stage: "prospect", billing_siren: "552081317" });
    await user.clear(vat);
    await user.type(vat, "FR23552081317");
    await user.click(inDialog().getByRole("button", { name: "Enregistrer et convertir" }));
    await waitFor(() => expect(stored()).toMatchObject({ stage: "client", billing_vat_number: "FR23552081317" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(messages()).toEqual(["Prospect converti en client"]));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
  });

  it("refused, then given up: nothing is converted, the focus goes back to the button", async () => {
    refuse("billing_siren", "client.professional_requires_siren");
    const { user } = await show(firm());
    await convert(user);
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(button("Convertir en client")).toHaveFocus());
    expect(stored().stage).toBe("prospect");
  });

  it("keeps what was saved when the conversion then fails", async () => {
    refuse("billing_siren", "client.professional_requires_siren");
    app.clients.fail("prospect_convert", { kind: "internal" });
    const { user } = await show(firm());
    await convert(user);
    await screen.findByRole("dialog");
    await user.type(inDialog().getByRole("textbox", { name: /^Nom/ }), "Benali SAS");
    await user.click(inDialog().getByRole("button", { name: "Enregistrer et convertir" }));
    expect(await inDialog().findByRole("alert")).toHaveTextContent("Une erreur inattendue");
    expect(stored()).toMatchObject({ stage: "prospect", billing_name: "Benali SAS" });
  });

  it("waits for a status chosen again while the first one is saving", async () => {
    const { user } = await show();
    const release = app.clients.hold("client_update");
    await pick(user, "Statut", "met");
    await waitFor(() => expect(app.clients.of("client_update")).toHaveLength(1));
    await pick(user, "Statut", "new");
    await convert(user);
    act(release);
    await waitFor(() => expect(stored().stage).toBe("client"));
    expect(patches()).toEqual([{ prospect_status_id: "met" }, { prospect_status_id: "new" }]);
    await waitFor(() => expect(messages()).toEqual(["Prospect converti en client"]));
  });

  it("follows the save of a status just chosen", async () => {
    const { user } = await show();
    const release = app.clients.hold("client_update");
    await pick(user, "Statut", "met");
    await convert(user);
    act(release);
    await waitFor(() => expect(stored().stage).toBe("client"));
    await waitFor(() => expect(messages()).toEqual(["Prospect converti en client"]));
  });

  it("that fails after the save: a later change of the saved profile shows, and is not written over", async () => {
    refuse("billing_siren", "client.professional_requires_siren");
    app.clients.fail("prospect_convert", { kind: "internal" });
    const { user } = await show(firm());
    await convert(user);
    await screen.findByRole("dialog");
    const name = inDialog().getByRole("textbox", { name: /^Nom/ });
    await user.type(name, "Benali SAS");
    await user.click(inDialog().getByRole("button", { name: "Enregistrer et convertir" }));
    await inDialog().findByRole("alert");
    expect(name).toHaveValue("Benali SAS");
    app.clients.change("k1", { billing_name: "Benali Avocats" });
    await changed();
    await waitFor(() => expect(name).toHaveValue("Benali Avocats"));
    await user.click(inDialog().getByRole("button", { name: "Enregistrer et convertir" }));
    await waitFor(() => expect(stored()).toMatchObject({ stage: "client", billing_name: "Benali Avocats" }));
  });

  it("of a prospect converted elsewhere: says so and shows the client", async () => {
    const { user } = await show();
    await screen.findByRole("button", { name: "Convertir en client" });
    app.clients.change("k1", asClient());
    await convert(user);
    await waitFor(() => expect(messages()).toEqual(["Ce prospect est déjà client."]));
    await waitFor(() => expect(breadcrumb("Clients")).toBeInTheDocument());
  });

  it("of a prospect whose status changed elsewhere: nothing is converted", async () => {
    const { user } = await show();
    await screen.findByRole("button", { name: "Convertir en client" });
    app.clients.change("k1", { prospect_status: tag("met") });
    await convert(user);
    await waitFor(() => expect(messages()).toEqual(["Cet élément a été modifié entre-temps."]));
    expect(stored().stage).toBe("prospect");
  });

  it("that fails says why", async () => {
    app.clients.fail("prospect_convert", { kind: "internal" });
    const { user } = await show();
    await convert(user);
    await waitFor(() => expect(messages()).toEqual(["Une erreur inattendue est survenue."]));
  });

  it("refused for its billing once the user has left the page: still says why", async () => {
    const { user, router } = await show(firm());
    const release = app.clients.hold("prospect_convert", BILLING_REFUSAL);
    await convert(user);
    await waitFor(() => expect(app.clients.of("prospect_convert")).toHaveLength(1));
    await act(() => router.navigate({ to: "/personnes" }));
    await heading("Personnes");
    act(release);
    await waitFor(() => expect(getToasts()).toMatchObject([{ kind: "error" }]));
    expect(messages()[0]).toContain("Le SIREN est obligatoire");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("done once the user has left the page: says so and leaves the focus where it is", async () => {
    const { user, router } = await show();
    const release = app.clients.hold("prospect_convert");
    await convert(user);
    await waitFor(() => expect(app.clients.of("prospect_convert")).toHaveLength(1));
    await act(() => router.navigate({ to: "/personnes" }));
    await heading("Personnes");
    const search = screen.getByRole("textbox", { name: "Rechercher dans la liste" });
    await user.click(search);
    act(release);
    await waitFor(() => expect(messages()).toEqual(["Prospect converti en client"]));
    expect(search).toHaveFocus();
  });
});

describe("archive and delete", () => {
  const act_ = async (user: User, menu: string, item: string) => {
    await user.click(await screen.findByRole("button", { name: menu }));
    await user.click(await screen.findByRole("menuitem", { name: item }));
  };

  it("archives with « Annuler », and restores", async () => {
    const { user } = await show();
    await act_(user, "Actions sur le prospect", "Archiver");
    expect(await screen.findByText(/^Prospect archivé le .* dans le kanban\.$/)).toBeInTheDocument();
    expect(screen.getByText("Archivé")).toBeInTheDocument();
    expect(messages()).toEqual(["Prospect archivé"]);
    await user.click(button("Annuler"));
    await waitFor(() => expect(stored().archived_at).toBeNull());
    await waitFor(() => expect(messages()).toEqual(["Archivage annulé"]));
  });

  it("deletes after a confirmation that says what stays, then shows the list of the stage", async () => {
    const { router, user } = await show();
    await act_(user, "Actions sur le prospect", "Supprimer définitivement…");
    const confirm = await screen.findByRole("alertdialog", { name: /^Supprimer ce prospect/ });
    expect(confirm).toHaveTextContent("La personne, ses coordonnées et ses notes sont conservées.");
    await user.click(within(confirm).getByRole("button", { name: "Supprimer définitivement" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/prospects"));
    expect(messages()).toEqual(["Prospect supprimé"]);
  });

  it("explains a refusal and offers to archive", async () => {
    app.clients.fail("client_delete", { kind: "conflict", key: "client.has_linked_data" });
    const { user } = await show(prospect(asClient()));
    await act_(user, "Actions sur le client", "Supprimer définitivement…");
    await user.click(await screen.findByRole("button", { name: "Supprimer définitivement" }));
    const refused = await screen.findByRole("alertdialog", { name: "Suppression impossible" });
    expect(refused).toHaveTextContent("Cette fiche est liée à d’autres données, par exemple un dossier.");
    await user.click(within(refused).getByRole("button", { name: "Archiver à la place" }));
    await waitFor(() => expect(stored().archived_at).not.toBeNull());
  });
});
