import { act, screen, waitFor, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { events, type MatterParty_Serialize } from "@/bindings";
import { doc } from "@/test/autosave";
import { company, duplicateCandidate, person } from "@/test/contacts";
import { renderContactsApp } from "@/test/contactsApp";
import { matter, party } from "@/test/matters";
import { FakeMattersApp, setUpMattersApp } from "@/test/mattersApp";
import { registerPartiesTab } from "../partiesTab";

let app: FakeMattersApp;
let tearDown: () => Promise<void>;
let unregister: () => void;

// The tab is loaded on demand: a loaded machine may need many seconds for the first import.
beforeAll(() => import("./PartiesTab"), 30_000);

const tag = (id: string) => app.matters.partyRole(id);

const adam = (fields: Partial<MatterParty_Serialize> = {}) =>
  party({
    id: "adam",
    kind: "person",
    person_id: "marc",
    display_name: "Marc Adam",
    role: tag("defendant"),
    court: "Tribunal judiciaire de Nantes",
    chamber: "2e chambre",
    case_number: "26/04567",
    other_references: "Portalis 1234",
    ...fields,
  });
const zerbib = () =>
  party({
    id: "zerbib",
    kind: "company",
    company_id: "atelier",
    display_name: "Atelier Zerbib",
    archived: true,
    role: tag("witness"),
    position: 1,
  });
const clerk = () => party({ id: "clerk", display_name: "Greffe civil", role: tag("opponent"), position: 2 });

beforeEach(() => {
  app = new FakeMattersApp();
  tearDown = setUpMattersApp();
  unregister = registerPartiesTab();
  app.matters.add(matter());
  app.contacts.persons.set("marc", person({ id: "marc", first_name: "Marc", last_name: "Adam" }));
  app.contacts.persons.set("zoe", person({ id: "zoe", first_name: "Zoé", last_name: "Bernard" }));
  app.contacts.companies.set("atelier", company({ id: "atelier", name: "Atelier Zerbib" }));
  app.contacts.companies.set("delta", company({ id: "delta", name: "Delta" }));
});

afterEach(async () => {
  // First: it unmounts the page.
  await tearDown();
  unregister();
  vi.restoreAllMocks();
});

type User = ReturnType<typeof userEvent.setup>;

const addButton = () => screen.findByRole("button", { name: "Ajouter une partie" });
const dialog = () => screen.getByRole("dialog");
const within_ = () => within(dialog());
const radio = (name: string) => within_().getByRole("radio", { name });
const box = (name: string | RegExp) => within_().getByRole("textbox", { name });
const roleBox = () => within_().getByRole("combobox", { name: "Rôle" });
const ownerBox = (name: "Personne" | "Société") => within_().getByRole("combobox", { name });
const submit = (user: User, name: string | RegExp = /^(Ajouter|Enregistrer)$/) =>
  user.click(within_().getByRole("button", { name }));
const closed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
const sent = (cmd: string) => app.matters.of(cmd);
const parties = () => [...app.matters.parties.values()];
const put = (...records: MatterParty_Serialize[]) => {
  for (const record of records) app.matters.parties.set(record.id, record);
};
const lines = () => within(screen.getByRole("list", { name: "Parties" })).getAllByRole("listitem");

async function open() {
  const rendered = await renderContactsApp("/dossiers/m1");
  await rendered.user.click(await screen.findByRole("tab", { name: "Parties" }));
  await addButton();
  return rendered;
}

async function openAdd() {
  const rendered = await open();
  await rendered.user.click(await addButton());
  await screen.findByRole("dialog");
  return rendered;
}

async function openEdit(name: string) {
  const rendered = await open();
  await rendered.user.click(await screen.findByRole("button", { name: new RegExp(`^Modifier la partie ${name},`) }));
  await screen.findByRole("dialog");
  return rendered;
}

async function chooseRole(user: User, name: string) {
  await user.click(roleBox());
  await user.click(await screen.findByRole("option", { name }));
}

async function chooseOwner(user: User, kind: "Personne" | "Société", text: string, name: RegExp) {
  await user.type(ownerBox(kind), text);
  await user.click(await screen.findByRole("option", { name }));
}

describe("the list", () => {
  it("shows the parties in the server's order, with a link to the contact", async () => {
    put(clerk(), zerbib(), adam({ notes: doc("Joignable le matin") as unknown as MatterParty_Serialize["notes"] }));
    const { user } = await open();
    await screen.findByRole("list", { name: "Parties" });
    const [first, second, third] = lines() as [HTMLElement, HTMLElement, HTMLElement];
    expect(first).toHaveTextContent(
      "Marc AdamPersonneDéfendeurTribunal judiciaire de Nantes · 2e chambre · RG 26/04567Autres références : Portalis 1234",
    );
    expect(within(first).getByRole("link", { name: "Marc Adam" })).toHaveAttribute("href", "/personnes/marc");
    expect(within(second).getByRole("link", { name: "Atelier Zerbib" })).toHaveAttribute("href", "/societes/atelier");
    expect(second).toHaveTextContent("Archivée");
    expect(second).toHaveTextContent(/Témoin.*désactivé/);
    expect(within(third).queryByRole("link")).toBeNull();
    expect(third).toHaveTextContent("Greffe civilNom libre");
    expect(within(second).queryByRole("button", { name: "Notes" })).toBeNull();

    const notes = within(first).getByRole("button", { name: "Notes" });
    expect(notes).toHaveAttribute("aria-expanded", "false");
    await user.click(notes);
    expect(notes).toHaveAttribute("aria-expanded", "true");
    expect(await within(first).findByRole("textbox", { name: "Notes" })).toHaveTextContent("Joignable le matin");

    const results = await act(() =>
      axe.run(document.body, {
        rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
      }),
    );
    expect(results.violations).toEqual([]);
  });

  it("says there is none, and that the client is not added by itself", async () => {
    await open();
    expect(await screen.findByText("Aucune partie.")).toBeInTheDocument();
    expect(screen.getByText(/Le client n’y figure pas automatiquement/)).toBeInTheDocument();
  });

  it("says why it could not be read, and reads again", async () => {
    app.matters.fail("matter_party_list", { kind: "internal" });
    const { user } = await open();
    expect(await screen.findByText("Impossible d’afficher les parties")).toBeInTheDocument();
    put(clerk());
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText("Greffe civil")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Ajouter une partie" })).toHaveFocus());
  });
});

describe("adding", () => {
  it("adds a person, every field sent, the focus then on its line", async () => {
    const { user } = await openAdd();
    expect(radio("Personne")).toBeChecked();
    expect(ownerBox("Personne")).toHaveFocus();
    // No role is chosen for the user, even with a default in the list.
    expect(roleBox()).toHaveTextContent("Choisir…");
    await user.click(roleBox());
    expect(screen.queryByRole("option", { name: /Témoin/ })).toBeNull();
    await user.keyboard("{Escape}");

    await chooseOwner(user, "Personne", "Zo", /Zoé Bernard/);
    await waitFor(() => expect(roleBox()).toHaveFocus());
    await chooseRole(user, "Défendeur");
    await user.type(box(/^Juridiction/), " Cour d’appel ");
    await user.type(box(/^Chambre/), "1re");
    await user.type(box(/^N° RG/), "26/1");
    await user.type(box(/^Autres références/), "Portalis 9");
    await submit(user);
    await closed();

    expect(sent("matter_party_add")).toEqual([
      {
        matterId: "m1",
        input: {
          person_id: "zoe",
          role_id: "defendant",
          court: "Cour d’appel",
          chamber: "1re",
          case_number: "26/1",
          other_references: "Portalis 9",
        },
      },
    ]);
    expect(await screen.findByText("Partie ajoutée.")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Modifier la partie Zoé Bernard, Défendeur" })).toHaveFocus(),
    );
  });

  it("asks for the owner of the kind and for the role", async () => {
    const { user } = await openAdd();
    await submit(user);
    expect(await within_().findAllByText("Ce champ est obligatoire.")).toHaveLength(2);
    await user.click(radio("Nom libre"));
    await submit(user);
    expect(await within_().findAllByText("Ce champ est obligatoire.")).toHaveLength(2);
    expect(sent("matter_party_add")).toEqual([]);
  });

  it("keeps each kind's owner, sends the one of the kind shown, and leaves the focus on the radios", async () => {
    const { user } = await openAdd();
    await chooseOwner(user, "Personne", "Zo", /Zoé Bernard/);
    await user.type(box(/^Juridiction/), "TJ");

    await user.click(radio("Société"));
    expect(radio("Société")).toHaveFocus();
    expect(ownerBox("Société")).toHaveValue("");
    await chooseOwner(user, "Société", "Del", /Delta/);

    await user.click(radio("Nom libre"));
    expect(radio("Nom libre")).toHaveFocus();
    await user.type(box("Nom"), "Greffe");
    await user.click(radio("Personne"));
    expect(within_().getByRole("group", { name: "Personne" })).toHaveTextContent("Zoé Bernard");
    await user.click(radio("Société"));
    expect(within_().getByRole("group", { name: "Société" })).toHaveTextContent("Delta");
    expect(box(/^Juridiction/)).toHaveValue("TJ");

    await chooseRole(user, "Partie adverse");
    await submit(user);
    await closed();
    expect(sent("matter_party_add")[0]?.input).toEqual({ company_id: "delta", role_id: "opponent", court: "TJ" });
  });

  it("adds a free name", async () => {
    const { user } = await openAdd();
    await user.click(radio("Nom libre"));
    expect(box("Nom")).toHaveAccessibleDescription(/n’est pas ajouté/);
    await user.type(box("Nom"), "Greffe civil");
    await chooseRole(user, "Défendeur");
    await submit(user);
    await closed();
    expect(sent("matter_party_add")[0]?.input).toEqual({ free_name: "Greffe civil", role_id: "defendant" });
  });

  it("keeps the form of a duplicate, and says it", async () => {
    put(adam());
    const { user } = await openAdd();
    await chooseOwner(user, "Personne", "Marc", /Marc Adam/);
    await chooseRole(user, "Défendeur");
    await submit(user);
    expect(await within_().findByRole("alert")).toHaveTextContent("a déjà ce rôle dans ce dossier");
    await waitFor(() => expect(within_().getByRole("button", { name: "Ajouter" })).toHaveFocus());
    expect(roleBox()).toHaveTextContent("Défendeur");
    expect(parties()).toHaveLength(1);
  });
});

describe("a contact created in the dialog", () => {
  async function newPerson(user: User) {
    await user.type(ownerBox("Personne"), "Nadia");
    await user.click(within_().getByRole("button", { name: "Nouvelle personne" }));
    expect(box("Nom")).toHaveValue("Nadia");
    expect(box("Nom")).toHaveFocus();
  }

  it("is created before the party, and once when the party is refused then sent again", async () => {
    const { user } = await openAdd();
    await newPerson(user);
    await user.type(box(/^Prénom/), "Ana");
    await chooseRole(user, "Défendeur");
    app.matters.fail("matter_party_add", { kind: "storage" });
    await submit(user, "Ajouter");

    const alert = await within_().findByRole("alert");
    expect(alert).toHaveTextContent("La fiche de Ana Nadia a été créée, mais la partie n’a pas été enregistrée.");
    expect(within_().getByRole("group", { name: "Personne" })).toHaveTextContent("Ana Nadia");
    expect(app.contacts.of("person_create")).toHaveLength(1);

    await submit(user, "Ajouter");
    await closed();
    expect(app.contacts.of("person_create")).toHaveLength(1);
    const [record] = [...app.contacts.persons.values()].filter((p) => p.last_name === "Nadia");
    expect(parties()).toMatchObject([{ person_id: record?.id, display_name: "Ana Nadia" }]);
  });

  it("leaves nothing of a created person for the next one, and gives the focus to « Changer »", async () => {
    const { user } = await openAdd();
    await newPerson(user);
    await user.type(box(/^Prénom/), "Ana");
    await user.type(box(/^Courriel/), "ana@x.fr");
    await chooseRole(user, "Défendeur");
    app.matters.fail("matter_party_add", { kind: "storage" });
    await user.type(box(/^Téléphone/), "0102030405{Enter}");
    await within_().findByRole("alert");
    await waitFor(() => expect(within_().getByRole("button", { name: "Changer" })).toHaveFocus());

    await user.click(radio("Société"));
    await user.click(radio("Personne"));
    await user.click(within_().getByRole("button", { name: "Changer" }));
    await user.type(ownerBox("Personne"), "Paul");
    await user.click(within_().getByRole("button", { name: "Nouvelle personne" }));
    expect(box("Nom")).toHaveValue("Paul");
    for (const name of [/^Prénom/, /^Courriel/, /^Téléphone/]) expect(box(name)).toHaveValue("");
    await submit(user, "Ajouter");
    await closed();
    expect(app.contacts.of("person_create")[1]?.input).toEqual({ last_name: "Paul", contact_points: [] });
  });

  it("leaves nothing of a created company either", async () => {
    const { user } = await openAdd();
    await user.click(radio("Société"));
    await user.click(within_().getByRole("button", { name: "Nouvelle société" }));
    await user.type(box("Nom"), "Epsilon");
    await user.type(box(/^SIREN/), "732829320");
    await chooseRole(user, "Défendeur");
    app.matters.fail("matter_party_add", { kind: "storage" });
    await submit(user, "Ajouter");
    await within_().findByRole("alert");
    await user.click(within_().getByRole("button", { name: "Changer" }));
    await user.click(within_().getByRole("button", { name: "Nouvelle société" }));
    expect(box("Nom")).toHaveValue("");
    expect(box(/^SIREN/)).toHaveValue("");
  });

  it("is not created while the party is invalid", async () => {
    const { user } = await openAdd();
    await newPerson(user);
    await chooseRole(user, "Défendeur");
    await user.click(box(/^Juridiction/));
    await user.paste("a".repeat(201));
    await submit(user, "Ajouter");
    await waitFor(() => expect(box(/^Juridiction/)).toHaveAttribute("aria-invalid", "true"));
    expect(app.contacts.of("person_create")).toEqual([]);
    expect(sent("matter_party_add")).toEqual([]);
  });

  it("puts the refusal of the contact on its field, and adds no party", async () => {
    const { user } = await openAdd();
    await newPerson(user);
    await chooseRole(user, "Défendeur");
    app.contacts.fail("person_create", { kind: "validation", field: "last_name", key: "person.last_name_required" });
    await submit(user, "Ajouter");
    await waitFor(() => expect(box("Nom")).toHaveAttribute("aria-invalid", "true"));
    expect(sent("matter_party_add")).toEqual([]);
  });

  it("warns of a company that looks the same, which can be used instead", async () => {
    app.contacts.duplicates = [duplicateCandidate({ kind: "company", id: "atelier", display_name: "Atelier Zerbib" })];
    const { user } = await openAdd();
    await user.click(radio("Société"));
    await user.click(within_().getByRole("button", { name: "Nouvelle société" }));
    await user.type(box("Nom"), "Atelier Zerbib");
    await user.type(box(/^SIREN/), "732829320");
    expect(await within_().findByRole("button", { name: "Créer quand même" }, { timeout: 3000 })).toBeInTheDocument();
    await user.click(within_().getByRole("button", { name: /Utiliser ce contact/ }));
    expect(within_().getByRole("group", { name: "Société" })).toHaveTextContent("Atelier Zerbib");
    await chooseRole(user, "Défendeur");
    await submit(user, "Ajouter");
    await closed();
    expect(app.contacts.of("company_create")).toEqual([]);
    expect(sent("matter_party_add")[0]?.input).toEqual({ company_id: "atelier", role_id: "defendant" });
  });

  it("goes back to the search on demand", async () => {
    const { user } = await openAdd();
    await newPerson(user);
    await user.click(within_().getByRole("button", { name: "Chercher une personne existante" }));
    expect(ownerBox("Personne")).toHaveValue("Nadia");
    expect(ownerBox("Personne")).toHaveFocus();
  });
});

describe("editing", () => {
  it("opens on the stored values, the focus on « Rôle », and clears what is emptied", async () => {
    put(adam());
    const { user } = await openEdit("Marc Adam");
    await waitFor(() => expect(roleBox()).toHaveFocus());
    expect(within_().getByRole("group", { name: "Personne" })).toHaveTextContent("Marc Adam");
    expect(box(/^N° RG/)).toHaveValue("26/04567");
    await user.clear(box(/^Chambre/));
    await chooseRole(user, "Partie adverse");
    await submit(user);
    await closed();
    expect(sent("matter_party_update")[0]?.patch).toEqual({
      person_id: "marc",
      role_id: "opponent",
      court: "Tribunal judiciaire de Nantes",
      chamber: "",
      case_number: "26/04567",
      other_references: "Portalis 1234",
    });
    expect(await screen.findByText("Partie enregistrée.")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Modifier la partie Marc Adam, Partie adverse" })).toHaveFocus(),
    );
  });

  it("keeps a deactivated role of a company", async () => {
    put(zerbib());
    const { user } = await openEdit("Atelier Zerbib");
    expect(roleBox()).toHaveTextContent(/Témoin.*désactivé/);
    await user.type(box(/^Juridiction/), "TJ");
    await submit(user);
    await closed();
    expect(sent("matter_party_update")[0]?.patch).toMatchObject({ company_id: "atelier", role_id: "witness" });
  });

  it("turns a free name into a person", async () => {
    put(clerk());
    const { user } = await openEdit("Greffe civil");
    expect(box("Nom")).toHaveValue("Greffe civil");
    await user.click(radio("Personne"));
    await chooseOwner(user, "Personne", "Zo", /Zoé Bernard/);
    await submit(user);
    await closed();
    const patch = sent("matter_party_update")[0]?.patch;
    expect(patch).toMatchObject({ person_id: "zoe" });
    expect(patch).not.toHaveProperty("free_name");
    expect(parties()).toMatchObject([{ kind: "person", person_id: "zoe" }]);
  });

  it("shows the stored values after a change made elsewhere, then saves", async () => {
    put(adam());
    const { user } = await openEdit("Marc Adam");
    await user.type(box(/^Juridiction/), " (bis)");
    app.matters.changeParty("adam", { chamber: "3e chambre" });
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    await act(() => events.entityChanged.emit({ entity: "matter_party", ids: ["adam"], source: "mcp" }));
    await submit(user);

    expect(await within_().findByRole("alert")).toHaveTextContent("modifié");
    // The banner is brought into view once the focus has moved, so that the reason shows in a low window.
    await waitFor(() => expect(scrolled.mock.contexts.at(-1)).toContainElement(within_().getByRole("alert")));
    expect(box(/^Juridiction/)).toHaveValue("Tribunal judiciaire de Nantes");
    expect(box(/^Chambre/)).toHaveValue("3e chambre");
    await waitFor(() => expect(roleBox()).toHaveFocus());

    await user.type(box(/^Juridiction/), " (bis)");
    await submit(user);
    await closed();
    expect(parties()).toMatchObject([{ court: "Tribunal judiciaire de Nantes (bis)", chamber: "3e chambre" }]);
  });

  it("says that the party was removed elsewhere, and saves no more", async () => {
    put(adam());
    const { user } = await openEdit("Marc Adam");
    app.matters.parties.delete("adam");
    await submit(user);
    expect(await within_().findByRole("alert")).toHaveTextContent("Cette partie a été retirée ailleurs.");
    expect(within_().getByRole("button", { name: "Enregistrer" })).toHaveAttribute("aria-disabled", "true");
  });

  it("says under the field that the contact chosen is gone", async () => {
    put(clerk());
    const { user } = await openEdit("Greffe civil");
    await user.click(radio("Personne"));
    await chooseOwner(user, "Personne", "Zo", /Zoé Bernard/);
    app.contacts.persons.delete("zoe");
    await submit(user);
    expect(await within_().findByText("Cette fiche n’existe plus. Choisissez-en une autre.")).toBeInTheDocument();
  });
});

describe("removing", () => {
  const remove = (user: User, name: string) =>
    user.click(screen.getByRole("button", { name: new RegExp(`^Retirer la partie ${name},`) }));

  it("asks first, says the contact is kept, then gives the focus to the next line", async () => {
    put(adam(), clerk());
    const { user } = await open();
    await screen.findByRole("list", { name: "Parties" });
    await remove(user, "Marc Adam");
    const confirm = screen.getByRole("alertdialog");
    expect(confirm).toHaveTextContent("La fiche est conservée.");
    await user.click(within(confirm).getByRole("button", { name: "Annuler" }));
    expect(sent("matter_party_remove")).toEqual([]);

    await remove(user, "Marc Adam");
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Retirer" }));
    await waitFor(() => expect(lines()).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("button", { name: /^Modifier la partie Greffe civil/ })).toHaveFocus());
    expect(await screen.findByText("Partie retirée.")).toBeInTheDocument();
    expect(app.contacts.persons.has("marc")).toBe(true);

    await remove(user, "Greffe civil");
    const last = screen.getByRole("alertdialog");
    expect(last).not.toHaveTextContent("La fiche est conservée.");
    await user.click(within(last).getByRole("button", { name: "Retirer" }));
    await waitFor(async () => expect(await addButton()).toHaveFocus());
  });
});
