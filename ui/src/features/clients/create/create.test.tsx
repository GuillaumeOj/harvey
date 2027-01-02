import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientStage, DuplicateCandidate } from "@/bindings";
import { getToasts } from "@/components/ui-kit";
import { todayLocalDate } from "@/lib/format";
import { deferred } from "@/test/autosave";
import { tag } from "@/test/clients";
import { FakeApp, setUpClientsApp } from "@/test/clientsApp";
import { company, contactPoint, duplicateCandidate, person } from "@/test/contacts";
import { CHECKED, pause, renderContactsApp } from "@/test/contactsApp";
import { openNewClient } from "./register";

type User = ReturnType<typeof userEvent.setup>;

let app: FakeApp;
let tearDown: () => Promise<void>;

beforeEach(() => {
  app = new FakeApp();
  tearDown = setUpClientsApp();
  app.contacts.persons.set("p1", person({ id: "p1", first_name: "Hélène", last_name: "Aubry", profession: "Gérante" }));
  app.contacts.companies.set("c1", company({ id: "c1", name: "Aubry Conseil" }));
});

afterEach(async () => {
  await tearDown();
  vi.restoreAllMocks();
});

const dialog = () => screen.getByRole("dialog");
const field = (name: RegExp) => within(dialog()).getByRole("textbox", { name });
const queryField = (name: RegExp) => within(dialog()).queryByRole("textbox", { name });
const list = (name: RegExp) => within(dialog()).getByRole("combobox", { name });
const contactSearch = () => list(/^Contact/);
const button = (name: string) => within(dialog()).getByRole("button", { name });
const sent = () => app.clients.of("client_create").map((args) => args.input);
const today = () => todayLocalDate();

async function open(stage: "clients" | "prospects") {
  const app = await renderContactsApp(`/${stage}`);
  act(() => {
    fireEvent.keyDown(document.body, { key: "n", metaKey: true });
  });
  await screen.findByRole("dialog", { name: stage === "clients" ? "Nouveau client" : "Nouveau prospect" });
  return app;
}

async function choose(user: User, name: RegExp) {
  await user.clear(contactSearch());
  await user.type(contactSearch(), "aubry");
  await user.click(await screen.findByRole("option", { name }));
  await waitFor(() => expect(within(dialog()).getByRole("group", { name: "Contact" })).toBeInTheDocument());
}

async function pick(user: User, name: RegExp, option: string) {
  await user.click(list(name));
  await user.click(await screen.findByRole("option", { name: option }));
}

describe("the contact", () => {
  it("is searched among persons and companies, live ones, under their heading", async () => {
    app.contacts.persons.set("gone", person({ id: "gone", last_name: "Aubry", archived_at: "2026-01-01T00:00:00Z" }));
    const { user } = await open("prospects");
    await waitFor(() => expect(contactSearch()).toHaveFocus());
    await user.keyboard("aubry");
    const persons = await screen.findByRole("group", { name: "Personnes" });
    expect(within(persons).getAllByRole("option")).toHaveLength(1);
    expect(within(persons).getByRole("option", { name: /Hélène.*personne/ })).toBeInTheDocument();
    expect(
      within(screen.getByRole("group", { name: "Sociétés" })).getByRole("option", { name: /Aubry Conseil.*société/ }),
    ).toBeInTheDocument();
    expect(
      (await act(() => axe.run(dialog(), { rules: { "color-contrast": { enabled: false } } }))).violations,
    ).toEqual([]);
  });

  it("is required", async () => {
    const { user } = await open("prospects");
    await user.click(button("Créer"));
    expect(await screen.findByText("Choisissez un contact ou créez-en un.")).toBeInTheDocument();
    expect(contactSearch()).toHaveFocus();
    expect(sent()).toEqual([]);
  });

  it("says that nothing matches, also once the field is left, and hands the text to « Nouvelle personne »", async () => {
    const { user } = await open("prospects");
    await user.type(contactSearch(), "Zimmer");
    expect(await screen.findByText("Aucun contact ne correspond.")).toBeInTheDocument();
    await user.tab();
    expect(screen.getByText("Aucun contact ne correspond.")).toBeInTheDocument();
    expect(contactSearch()).toHaveValue("Zimmer");
    await user.click(button("Nouvelle personne"));
    expect(field(/^Nom/)).toHaveValue("Zimmer");
    expect(field(/^Nom/)).toHaveFocus();
  });

  it("takes « nothing matches » back when the same search then fails", async () => {
    const { user } = await open("prospects");
    await user.type(contactSearch(), "Zimmer");
    expect(await screen.findByText("Aucun contact ne correspond.")).toBeInTheDocument();
    await user.tab();
    app.contacts.fail("person_list");
    await user.click(contactSearch());
    expect(await screen.findByText(/La recherche a échoué/, { selector: "p" })).toBeInTheDocument();
    expect(screen.queryByText("Aucun contact ne correspond.")).not.toBeInTheDocument();
  });

  it("does not say that nothing matches before something is typed, on an empty database", async () => {
    app.contacts.persons.clear();
    app.contacts.companies.clear();
    const { user } = await open("prospects");
    await waitFor(() => expect(contactSearch()).toHaveFocus());
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(app.contacts.of("company_list").length).toBeGreaterThan(0));
    await act(async () => {});
    expect(screen.queryByText("Aucun contact ne correspond.")).not.toBeInTheDocument();
    await user.keyboard("z");
    expect(await screen.findByText("Aucun contact ne correspond.")).toBeInTheDocument();
    await user.clear(contactSearch());
    await waitFor(() => expect(screen.queryByText("Aucun contact ne correspond.")).not.toBeInTheDocument());
  });

  it("keeps what was typed for a new contact and for the search, both ways", async () => {
    const { user } = await open("prospects");
    await user.type(contactSearch(), "Zimmer");
    await user.click(button("Nouvelle société"));
    await user.type(field(/^Nom/), " SA");
    await user.click(button("Chercher un contact existant"));
    expect(contactSearch()).toHaveValue("Zimmer");
    expect(contactSearch()).toHaveFocus();
    await user.click(button("Nouvelle société"));
    expect(field(/^Nom/)).toHaveValue("Zimmer SA");
  });

  it("puts a new search text in « Nom » unless the user changed it, for each kind on its own", async () => {
    const { user } = await open("prospects");
    const startNew = async (text: string, kind: string) => {
      await user.clear(contactSearch());
      await user.type(contactSearch(), text);
      await user.click(button(kind));
    };
    const back = () => user.click(button("Chercher un contact existant"));
    await startNew("Zim", "Nouvelle personne");
    await back();
    await startNew("Acme", "Nouvelle société");
    expect(field(/^Nom/)).toHaveValue("Acme");
    await back();
    await startNew("Martin", "Nouvelle personne");
    expect(field(/^Nom/)).toHaveValue("Martin");
    await user.clear(field(/^Nom/));
    await user.type(field(/^Nom/), "Durand");
    await back();
    await startNew("Durand", "Nouvelle personne");
    await back();
    await startNew("Petit", "Nouvelle personne");
    expect(field(/^Nom/)).toHaveValue("Durand");
  });

  it("still says that nothing matches when the answer to an earlier text arrives last", async () => {
    const { user } = await open("prospects");
    await waitFor(() => expect(contactSearch()).toHaveFocus());
    const release = app.contacts.hold("person_list");
    const before = app.contacts.of("person_list").length;
    await user.keyboard("aubry");
    await waitFor(() => expect(app.contacts.of("person_list").length).toBeGreaterThan(before));
    await user.keyboard("x");
    expect(await screen.findByText("Aucun contact ne correspond.")).toBeInTheDocument();
    await act(async () => {
      release();
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    });
    expect(screen.getByText("Aucun contact ne correspond.")).toBeInTheDocument();
  });

  it("can be changed once chosen", async () => {
    const { user } = await open("prospects");
    await choose(user, /Hélène/);
    expect(list(/^Source/)).toHaveFocus();
    await user.click(button("Changer"));
    expect(contactSearch()).toHaveValue("aubry");
    expect(contactSearch()).toHaveFocus();
  });
});

describe("Nouveau prospect", () => {
  it("is created for an existing contact, then its page opens", async () => {
    const { router, user } = await open("prospects");
    await choose(user, /Hélène/);
    await pick(user, /^Source/, "Réseau");
    await pick(user, /^Domaine envisagé/, "Affaires");
    await user.click(field(/^Premier contact/));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/clients\/n/));
    expect(sent()).toEqual([
      {
        stage: "prospect",
        person_id: "p1",
        source_id: "network",
        first_contact_date: today(),
        expected_area_id: "business",
      },
    ]);
    expect(getToasts().map((toast) => toast.message)).toEqual(["Prospect créé"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("shows the source and the area without a colour dot", async () => {
    const { user } = await open("prospects");
    await choose(user, /Hélène/);
    await user.click(list(/^Source/));
    const option = await screen.findByRole("option", { name: "Réseau" });
    expect(option.querySelector(".rounded-full")).toBeNull();
    await user.click(option);
    expect(list(/^Source/).querySelector(".rounded-full")).toBeNull();
    await user.click(list(/^Domaine/));
    const areas = await screen.findAllByRole("option");
    for (const area of areas) expect(area.querySelector(".rounded-full")).toBeNull();
    await user.keyboard("{Escape}");
  });

  it("is created with a new person in one call, and an emptied date is sent as none", async () => {
    const { user } = await open("prospects");
    await user.click(button("Nouvelle personne"));
    await user.keyboard(" Zimmer ");
    await user.type(field(/^Courriel/), "z@exemple.fr");
    await user.clear(field(/^Premier contact/));
    await user.click(button("Créer"));
    await waitFor(() =>
      expect(sent()).toEqual([
        {
          stage: "prospect",
          new_person: {
            last_name: "Zimmer",
            contact_points: [{ kind: "email", value: "z@exemple.fr", is_primary: true }],
          },
          first_contact_date: "",
        },
      ]),
    );
    expect(app.contacts.of("person_create")).toEqual([]);
  });

  it("keeps what is about the follow-up from one contact to another", async () => {
    const { user } = await open("prospects");
    await choose(user, /Hélène/);
    await user.clear(field(/^Premier contact/));
    await user.type(field(/^Premier contact/), "03/02/2026");
    await user.click(button("Changer"));
    expect(contactSearch()).toHaveValue("aubry");
    await choose(user, /Conseil/);
    expect(field(/^Premier contact/)).toHaveValue("03/02/2026");
  });

  it("asks for the name of a new contact", async () => {
    const { user } = await open("prospects");
    await user.click(button("Nouvelle personne"));
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Saisissez le nom.")).toBeInTheDocument();
    expect(field(/^Nom/)).toHaveFocus();
    expect(sent()).toEqual([]);
  });

  it.each([
    ["new_person.contact_points.0.value", "contact_point.phone_invalid", /^Téléphone/],
    ["new_person.last_name", "person.last_name_required", /^Nom/],
  ])("puts the server's error on %s on its field", async (path, key, name) => {
    const { user } = await open("prospects");
    await user.click(button("Nouvelle personne"));
    await user.keyboard("Zimmer");
    await user.type(field(/^Téléphone/), "abc");
    app.clients.fail("client_create", { kind: "validation", field: path, key });
    await user.click(button("Créer"));
    await waitFor(() => expect(field(name)).toHaveAttribute("aria-invalid", "true"));
    expect(field(name)).toHaveFocus();
  });

  it("shows any other failure in the banner, and stays open", async () => {
    const { user } = await open("prospects");
    await choose(user, /Hélène/);
    app.clients.fail("client_create");
    await user.click(button("Créer"));
    expect(await within(dialog()).findByRole("alert")).toBeInTheDocument();
  });

  it("says which value was deleted from its list meanwhile", async () => {
    const { user } = await open("prospects");
    await choose(user, /Hélène/);
    await pick(user, /^Source/, "Réseau");
    app.contacts.refs.prospect_source = app.contacts.refs.prospect_source?.slice(0, 1) ?? [];
    app.clients.fail("client_create", { kind: "not_found" });
    await user.click(button("Créer"));
    expect(await screen.findByText("Cette valeur n’existe plus. Choisissez-en une autre.")).toBeInTheDocument();
    expect(list(/^Source/)).toHaveTextContent("Non renseigné");
  });
});

describe("Nouveau client", () => {
  const type = (name: string) => within(dialog()).getByRole("radio", { name });

  it("follows the kind of contact: a person is a consumer, without SIREN nor VAT number", async () => {
    const { user } = await open("clients");
    await choose(user, /Hélène/);
    expect(type("Particulier")).toBeChecked();
    expect(queryField(/^SIREN/)).not.toBeInTheDocument();
    await user.click(button("Créer"));
    await waitFor(() => expect(sent()).toEqual([{ stage: "client", person_id: "p1", is_professional: false }]));
  });

  it("requires both numbers of a professional, and sends them compact", async () => {
    const { user } = await open("clients");
    await choose(user, /Conseil/);
    await waitFor(() => expect(type("Professionnel")).toBeChecked());
    await user.click(button("Créer"));
    expect(await screen.findByText("Le SIREN est obligatoire pour un client professionnel en France.")).toBeVisible();
    expect(
      screen.getByText("Le numéro de TVA est obligatoire pour un client professionnel en France."),
    ).toBeInTheDocument();
    expect(sent()).toEqual([]);
    await user.type(field(/^SIREN/), "732 829 320");
    await user.type(field(/^N° de TVA/), "fr44 732 829 320");
    await user.click(button("Créer"));
    await waitFor(() =>
      expect(sent()).toEqual([
        {
          stage: "client",
          company_id: "c1",
          is_professional: true,
          billing_siren: "732829320",
          billing_vat_number: "FR44732829320",
        },
      ]),
    );
  });

  it("takes the numbers the company already has", async () => {
    app.contacts.companies.set(
      "c1",
      company({ id: "c1", name: "Aubry Conseil", siren: "732829320", vat_number: "FR44732829320" }),
    );
    const { user } = await open("clients");
    await choose(user, /Conseil/);
    expect(await screen.findByText(/^Laissez vide pour reprendre\s*:\s*732.829.320$/)).toBeInTheDocument();
    await user.click(button("Créer"));
    await waitFor(() => expect(sent()).toEqual([{ stage: "client", company_id: "c1", is_professional: true }]));
  });

  it("requires no number of a contact abroad", async () => {
    app.contacts.companies.set(
      "c1",
      company({
        id: "c1",
        name: "Aubry Conseil",
        contact_points: [contactPoint("a", { kind: "address", value: null, country: "BE" })],
      }),
    );
    const { user } = await open("clients");
    await choose(user, /Conseil/);
    await waitFor(() => expect(field(/^SIREN/)).not.toBeRequired());
    await user.click(button("Créer"));
    await waitFor(() => expect(sent()).toHaveLength(1));
  });

  it("puts the SIREN of a new company on the company, and its server error there", async () => {
    const { user } = await open("clients");
    await user.click(button("Nouvelle société"));
    await user.keyboard("Zimmer");
    expect(type("Professionnel")).toBeChecked();
    expect(within(dialog()).getAllByRole("textbox", { name: /^SIREN/ })).toHaveLength(1);
    await user.click(button("Créer"));
    expect(await screen.findByText("Le SIREN est obligatoire pour un client professionnel en France.")).toBeVisible();
    await user.type(field(/^SIREN/), "732 829 320");
    await user.type(field(/^N° de TVA/), "FR44732829320");
    app.clients.fail("client_create", { kind: "validation", field: "billing_siren", key: "client.siren_invalid" });
    await user.click(button("Créer"));
    expect(await screen.findByText("Ce SIREN n’est pas valide. Il comporte 9 chiffres.")).toBeInTheDocument();
    expect(field(/^SIREN/)).toHaveFocus();
    expect(sent()).toEqual([
      {
        stage: "client",
        new_company: { name: "Zimmer", siren: "732829320", contact_points: [] },
        is_professional: true,
        billing_vat_number: "FR44732829320",
      },
    ]);
  });

  it("keeps the type the user picked, and forgets the numbers of a consumer", async () => {
    const { user } = await open("clients");
    await choose(user, /Conseil/);
    await user.type(field(/^SIREN/), "1");
    await user.click(type("Particulier"));
    await user.click(button("Changer"));
    await choose(user, /Conseil/);
    expect(type("Particulier")).toBeChecked();
    await user.click(button("Créer"));
    await waitFor(() => expect(sent()).toEqual([{ stage: "client", company_id: "c1", is_professional: false }]));
  });

  /** The company c1, a professional: its numbers typed, then « Changer ». */
  async function typeThenChange(user: User) {
    await choose(user, /Conseil/);
    await user.type(await within(dialog()).findByRole("textbox", { name: /^SIREN/ }), "732829320");
    await user.type(field(/^N° de TVA/), "FR44732829320");
    await user.click(button("Changer"));
  }
  const expectEmptyNumbers = () => {
    expect(field(/^SIREN/)).toHaveValue("");
    expect(field(/^N° de TVA/)).toHaveValue("");
  };

  it("does not send what was typed for one contact with another", async () => {
    const { user } = await open("clients");
    await typeThenChange(user);
    await choose(user, /Hélène/);
    expect(type("Particulier")).toBeChecked();
    await user.click(type("Professionnel"));
    expectEmptyNumbers();
    await user.click(type("Particulier"));
    await user.click(button("Créer"));
    await waitFor(() => expect(sent()).toEqual([{ stage: "client", person_id: "p1", is_professional: false }]));
  });

  it("empties the numbers and the picked type from a person to a company, their errors with them", async () => {
    const { user } = await open("clients");
    await choose(user, /Hélène/);
    await user.click(type("Professionnel"));
    await user.type(field(/^SIREN/), "732829320");
    await user.click(button("Créer"));
    const missing = "Le numéro de TVA est obligatoire pour un client professionnel en France.";
    expect(await screen.findByText(missing)).toBeInTheDocument();
    await user.click(button("Changer"));
    await user.click(type("Particulier"));
    await choose(user, /Conseil/);
    expect(type("Professionnel")).toBeChecked();
    expectEmptyNumbers();
    expect(screen.queryByText(missing)).not.toBeInTheDocument();
  });

  it("keeps the numbers when « Changer » leads back to the same contact", async () => {
    const { user } = await open("clients");
    await typeThenChange(user);
    await choose(user, /Conseil/);
    expect(field(/^SIREN/)).toHaveValue("732829320");
    expect(field(/^N° de TVA/)).toHaveValue("FR44732829320");
  });

  it.each(["Nouvelle société", "Nouvelle personne"])("empties them for « %s », and on the way back", async (kind) => {
    const { user } = await open("clients");
    await typeThenChange(user);
    await user.click(button(kind));
    // A person is a consumer until the user says otherwise.
    if (kind === "Nouvelle personne") {
      expect(type("Particulier")).toBeChecked();
      await user.click(type("Professionnel"));
    }
    expectEmptyNumbers();
    await user.type(field(/^N° de TVA/), "FR1");
    await user.click(button("Chercher un contact existant"));
    await choose(user, /Conseil/);
    expectEmptyNumbers();
  });
});

describe("a contact that already has a record", () => {
  const link = (stage: "client" | "prospect", archived_at: string | null = null) => ({
    id: "k9",
    stage,
    status: tag("new"),
    archived_at,
  });

  it("is said as soon as it is chosen, with the way to the record, and nothing can be created", async () => {
    app.contacts.change("c1", { client: link("prospect") });
    const { router, user } = await open("clients");
    await choose(user, /Conseil/);
    const notice = await screen.findByText("Cette société a déjà une fiche prospect.");
    expect(list.bind(null, /^Domaine/)).toThrow();
    expect(button("Créer")).toHaveAttribute("aria-disabled", "true");
    expect(button("Créer")).toHaveAttribute("aria-describedby", notice.id);
    await user.click(button("Créer"));
    expect(sent()).toEqual([]);
    await user.click(within(dialog()).getByRole("link", { name: "Ouvrir la fiche" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/clients/k9"));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("is also said for an archived record", async () => {
    app.contacts.change("p1", { client: link("client", "2026-01-01T00:00:00Z") });
    const { user } = await open("prospects");
    await choose(user, /Hélène/);
    expect(
      await screen.findByText("Cette personne a déjà une fiche client. La fiche est archivée."),
    ).toBeInTheDocument();
  });

  it("is said when the record was created meanwhile", async () => {
    const { user } = await open("prospects");
    await choose(user, /Hélène/);
    app.clients.before("client_create", () => {
      app.contacts.change("p1", { client: link("prospect") });
      throw { kind: "conflict", key: "client.already_exists" };
    });
    await user.click(button("Créer"));
    expect(await screen.findByText("Cette personne a déjà une fiche prospect.")).toBeInTheDocument();
    expect(within(dialog()).getAllByRole("alert")).toHaveLength(1);
  });
});

const STAGE = {
  client: { list: "clients", firstField: /^Domaine envisagé/ },
  prospect: { list: "prospects", firstField: /^Source/ },
} as const;
const NEW_PERSON = {
  kind: "person",
  button: "Nouvelle personne",
  id: "p1",
  existing: "Hélène Aubry",
  page: "/personnes/p1",
  draft: { kind: "person", last_name: "Aubry", first_name: "", emails: ["a@exemple.fr"], phones: [""] },
} as const;
const NEW_COMPANY = {
  kind: "company",
  button: "Nouvelle société",
  id: "c1",
  existing: "Aubry Conseil",
  page: "/societes/c1",
  draft: { kind: "company", name: "Aubry", siren: "", emails: ["a@exemple.fr"], phones: [""] },
} as const;

describe.each([
  { stage: "client", c: NEW_PERSON },
  { stage: "client", c: NEW_COMPANY },
  { stage: "prospect", c: NEW_PERSON },
  { stage: "prospect", c: NEW_COMPANY },
] as { stage: ClientStage; c: typeof NEW_PERSON | typeof NEW_COMPANY }[])(
  "the duplicate warning of a new $stage, « $c.button »",
  ({ stage, c }) => {
    const TITLE = "Un contact semblable existe déjà";
    const existing = (over: Partial<DuplicateCandidate> = {}) =>
      duplicateCandidate({ kind: c.kind, id: c.id, display_name: c.existing, ...over });
    const checks = () => app.contacts.of("contact_find_duplicates");
    const checksMade = (count: number) => waitFor(() => expect(checks()).toHaveLength(count), CHECKED);
    const findUse = () =>
      within(dialog()).findByRole("button", { name: `Utiliser ce contact : ${c.existing}` }, CHECKED);
    const openButton = () => button(`Ouvrir la fiche : ${c.existing}`);
    const expectNoPanel = () => {
      expect(within(dialog()).queryByText(TITLE)).not.toBeInTheDocument();
      expect(within(dialog()).queryByRole("button", { name: "Créer quand même" })).not.toBeInTheDocument();
    };
    /** What a professional client must have, so that the creation is sent. */
    const fillNumbers = async (user: User) => {
      if (stage !== "client" || c.kind !== "company") return;
      await user.type(field(/^SIREN/), "732829320");
      await user.type(field(/^N° de TVA/), "FR44732829320");
      // The SIREN starts a check of its own.
      await pause(400);
    };

    /** The draft can match from the paste on, so one check follows; the focus stays in the email. */
    async function typeDraft(user: User) {
      await user.type(field(/^Nom/), "Aubry");
      await user.click(field(/^Courriel/));
      await user.paste("a@exemple.fr");
    }

    async function openWithMatch(over: Partial<DuplicateCandidate> = {}) {
      app.contacts.duplicates = [existing(over)];
      const opened = await open(STAGE[stage].list);
      await opened.user.click(button(c.button));
      await typeDraft(opened.user);
      await findUse();
      return opened;
    }

    it("shows under the contact's fields, the label and the hint with it, until the email is cleared", async () => {
      const { user } = await openWithMatch();
      expect(checks()).toEqual([{ draft: c.draft }]);
      const panel = within(dialog()).getByRole("list", { name: TITLE });
      const follows = (a: Element, b: Element) =>
        Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(follows(field(/^Téléphone/), panel)).toBe(true);
      expect(follows(panel, within(dialog()).getByRole("separator"))).toBe(true);
      expect(button("Créer quand même")).toBeInTheDocument();
      expect(within(dialog()).queryByText("↩")).not.toBeInTheDocument();
      expect(field(/^Courriel/)).toHaveFocus();
      expect(
        (await act(() => axe.run(dialog(), { rules: { "color-contrast": { enabled: false } } }))).violations,
      ).toEqual([]);

      await user.clear(field(/^Courriel/));
      expectNoPanel();
      expect(button("Créer")).toBeInTheDocument();
      expect(within(dialog()).getByText("↩")).toBeInTheDocument();
    });

    it("has its live region before the first candidates", async () => {
      app.contacts.duplicates = [existing()];
      const { user } = await open(STAGE[stage].list);
      await user.click(button(c.button));
      const regions = within(dialog()).getAllByRole("status");
      await typeDraft(user);
      await findUse();
      expect(regions.filter((region) => region.textContent === TITLE)).toHaveLength(1);
    });

    it("still creates the new contact with ↩", async () => {
      const { router, user } = await openWithMatch();
      await fillNumbers(user);
      await user.click(field(/^Courriel/));
      await user.keyboard("{Enter}");
      await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/clients\/n/));
      expect(sent()).toEqual([expect.objectContaining({ stage, [`new_${c.kind}`]: expect.anything() })]);
    });

    it("does not wait for a check to create, and says « Créer » until its answer", async () => {
      const { router, user } = await open(STAGE[stage].list);
      await user.click(button(c.button));
      await fillNumbers(user);
      const release = app.contacts.hold("contact_find_duplicates");
      const before = checks().length;
      await typeDraft(user);
      await checksMade(before + 1);
      await user.click(button("Créer"));
      await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/clients\/n/));
      release();
    });

    it("« Utiliser ce contact » chooses it as the search does", async () => {
      const { user } = await openWithMatch();
      await user.click(await findUse());
      expect(within(dialog()).getByRole("group", { name: "Contact" })).toHaveTextContent(c.existing);
      expectNoPanel();
      await waitFor(() => expect(list(STAGE[stage].firstField)).toHaveFocus());
      const made = checks().length;
      await pause(400);
      expect(checks()).toHaveLength(made);
      if (stage === "client" && c.kind === "company") return;
      await user.click(button("Créer"));
      await waitFor(() => expect(sent()).toEqual([expect.objectContaining({ stage, [`${c.kind}_id`]: c.id })]));
      expect(sent()[0]).not.toHaveProperty(`new_${c.kind}`);
    });

    it("« Utiliser ce contact » says that the contact is archived, and it can be used", async () => {
      app.contacts.change(c.id, { archived_at: "2026-01-01T00:00:00Z" });
      const { user } = await openWithMatch({ archived: true });
      await user.click(await findUse());
      const chosen = within(dialog()).getByRole("group", { name: "Contact" });
      expect(await within(chosen).findByText("Archivée")).toBeInTheDocument();
      expect(button("Créer")).not.toHaveAttribute("aria-disabled");
    });

    it("« Utiliser ce contact » shows the notice of a contact that has a record, archived too", async () => {
      app.contacts.change(c.id, {
        archived_at: "2026-01-01T00:00:00Z",
        client: { id: "k9", stage: "client", status: tag("active"), archived_at: null },
      });
      const { user } = await openWithMatch({ archived: true });
      await user.click(await findUse());
      expect(await screen.findByText(/^Cette (personne|société) a déjà une fiche client\.$/)).toBeInTheDocument();
      expect(button("Créer")).toHaveAttribute("aria-disabled", "true");
      await waitFor(() => expect(within(dialog()).getByRole("link", { name: "Ouvrir la fiche" })).toHaveFocus());
    });

    it("« Ouvrir la fiche » asks first, then opens the contact's page", async () => {
      const { router, user } = await openWithMatch();
      await user.click(openButton());
      await user.click(await screen.findByRole("button", { name: "Continuer la saisie" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(field(/^Courriel/)).toHaveValue("a@exemple.fr");
      expect(router.state.location.pathname).toBe(`/${STAGE[stage].list}`);

      await user.click(openButton());
      await user.click(await screen.findByRole("button", { name: "Abandonner" }));
      await waitFor(() => expect(router.state.location.pathname).toBe(c.page));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(sent()).toEqual([]);
      await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    });

    it("pauses during the creation, and checks again after a failed one", async () => {
      const { user } = await openWithMatch();
      await fillNumbers(user);
      await findUse();
      const made = checks().length;
      const failure = deferred<never>();
      app.clients.before("client_create", () => failure.promise);
      await user.click(button("Créer quand même"));
      await within(dialog()).findByRole("button", { name: "Création…" });
      // Nothing changes under the creation.
      await user.click(await findUse());
      await user.click(openButton());
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(field(/^Courriel/)).toBeInTheDocument();
      await pause(400);
      expect(checks()).toHaveLength(made);

      await act(async () => failure.reject({ kind: "storage" }));
      expect(await within(dialog()).findByRole("alert")).toBeInTheDocument();
      expect(button("Créer quand même")).toBeInTheDocument();
      app.contacts.duplicates = [];
      await user.type(field(/^Courriel/), "x");
      await waitFor(expectNoPanel, CHECKED);
      expect(checks().length).toBeGreaterThan(made);
    });

    it("goes away with the search, and keeps nothing for the other kind", async () => {
      const { user } = await openWithMatch();
      await user.click(button("Chercher un contact existant"));
      expectNoPanel();
      const made = checks().length;
      await pause(400);
      expect(checks()).toHaveLength(made);

      const other = c.kind === "person" ? NEW_COMPANY : NEW_PERSON;
      const release = app.contacts.hold("contact_find_duplicates");
      await user.click(button(other.button));
      expectNoPanel();
      await typeDraft(user);
      await checksMade(made + 1);
      expect(checks().at(-1)).toEqual({ draft: other.draft });
      expectNoPanel();
      release();
    });
  },
);

it("empties the type and the numbers typed for the new contact when a similar one is used", async () => {
  app.contacts.duplicates = [duplicateCandidate({ id: "p1", display_name: "Hélène Aubry" })];
  const { user } = await open("clients");
  const professional = () => within(dialog()).getByRole("radio", { name: "Professionnel" });
  await user.click(button("Nouvelle personne"));
  await user.keyboard("Aubry");
  await user.type(field(/^Courriel/), "a@exemple.fr");
  await user.click(professional());
  await user.type(field(/^SIREN/), "732829320");
  await user.type(field(/^N° de TVA/), "FR44732829320");
  await user.click(await screen.findByRole("button", { name: "Utiliser ce contact : Hélène Aubry" }, CHECKED));
  expect(professional()).not.toBeChecked();
  await user.click(professional());
  expect(field(/^SIREN/)).toHaveValue("");
  expect(field(/^N° de TVA/)).toHaveValue("");
});

it("keeps the contact during the creation", async () => {
  const { user } = await open("prospects");
  await choose(user, /Hélène/);
  const release = app.clients.hold("client_create", { kind: "storage" });
  await user.click(button("Créer"));
  await within(dialog()).findByRole("button", { name: "Création…" });
  await user.click(button("Changer"));
  expect(within(dialog()).getByRole("group", { name: "Contact" })).toHaveTextContent("Hélène Aubry");

  release();
  expect(await within(dialog()).findByRole("alert")).toBeInTheDocument();
  await user.click(button("Changer"));
  expect(contactSearch()).toBeInTheDocument();
});

it("opens with a contact already chosen, on the first field of the record", async () => {
  const { user } = await renderContactsApp("/");
  act(() => openNewClient("prospect", { kind: "company", id: "c1", name: "Aubry Conseil" }));
  await screen.findByRole("dialog", { name: "Nouveau prospect" });
  expect(within(dialog()).getByRole("group", { name: "Contact" })).toHaveTextContent("Aubry Conseil");
  await waitFor(() => expect(list(/^Source/)).toHaveFocus());
  await user.click(button("Créer"));
  await waitFor(() => expect(sent()).toEqual([expect.objectContaining({ company_id: "c1" })]));
});

it.each([
  ["an archived contact", "2026-01-01T00:00:00Z", 1],
  ["a live contact", null, 0],
])("opens for %s, and marks it only when it is archived", async (_label, archived_at, pills) => {
  app.contacts.change("c1", { archived_at });
  await renderContactsApp("/");
  act(() => openNewClient("client", { kind: "company", id: "c1", name: "Aubry Conseil" }));
  await screen.findByRole("dialog", { name: "Nouveau client" });
  await waitFor(() => expect(app.contacts.of("company_get")).not.toEqual([]));
  await pause(50);
  const chosen = within(dialog()).getByRole("group", { name: "Contact" });
  expect(within(chosen).queryAllByText("Archivée")).toHaveLength(pills);
});

it("is in the « + » menu, for clients and prospects", async () => {
  const { user } = await renderContactsApp("/");
  await user.click(screen.getByRole("button", { name: /^Nouveau/ }));
  expect(await screen.findByRole("menuitem", { name: "Nouveau client" })).toBeInTheDocument();
  await user.click(screen.getByRole("menuitem", { name: "Nouveau prospect" }));
  expect(await screen.findByRole("dialog", { name: "Nouveau prospect" })).toBeInTheDocument();
});
