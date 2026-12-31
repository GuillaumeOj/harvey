import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DuplicateCandidate } from "@/bindings";
import { events } from "@/lib/ipc";
import { company, FakeContacts, person } from "@/test/contacts";
import { renderContactsApp, setUpContactsApp } from "@/test/contactsApp";

let server: FakeContacts;
let tearDown: () => Promise<void>;

beforeEach(() => {
  server = new FakeContacts();
  tearDown = setUpContactsApp();
});

afterEach(async () => {
  await tearDown();
});

const dialog = (name: string) => screen.findByRole("dialog", { name });
const field = (name: RegExp) => within(screen.getByRole("dialog")).getByRole("textbox", { name });
const pressNew = () =>
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "n", metaKey: true });
  });
const sent = (cmd: string) => server.of(cmd).map((args) => args.input);

describe("Nouvelle personne", () => {
  it("is created by keyboard from the « + » menu, then its page's heading takes the focus", async () => {
    const { router, user } = await renderContactsApp("/");
    screen.getByRole("button", { name: /^Nouveau/ }).focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("menuitem", { name: "Nouvelle personne" })).toHaveFocus();
    await user.keyboard("{Enter}");
    await dialog("Nouvelle personne");
    expect(field(/^Nom/)).toHaveFocus();
    await user.keyboard(" Aubry {Tab}Hélène{Tab}{Enter}");
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await user.tab();
    await user.keyboard("Gérante{Tab}h.aubry@exemple.fr{Tab}06 12 34 56 78{Enter}");

    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/personnes\/new/));
    expect(sent("person_create")).toEqual([
      {
        last_name: "Aubry",
        first_name: "Hélène",
        civility: expect.stringMatching(/madame|monsieur/),
        profession: "Gérante",
        contact_points: [
          { kind: "email", value: "h.aubry@exemple.fr", is_primary: true },
          { kind: "phone", value: "06 12 34 56 78", is_primary: true },
        ],
      },
    ]);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    expect(screen.getAllByText("Personne créée")[0]).toBeInTheDocument();
  });

  it("opens with ⌘N on the list, only the name being required", async () => {
    const { router, user } = await renderContactsApp("/personnes");
    pressNew();
    await dialog("Nouvelle personne");
    expect(screen.getByRole("combobox", { name: /^Civilité/ })).toHaveTextContent("Non renseigné");
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Saisissez le nom.")).toBeInTheDocument();
    expect(field(/^Nom/)).toHaveFocus();
    expect(server.of("person_create")).toHaveLength(0);
    await user.keyboard("Aubry{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/personnes\/new/));
    expect(sent("person_create")).toEqual([{ last_name: "Aubry", contact_points: [] }]);
  });

  it("takes a chosen civility back with « Non renseigné », which is not sent", async () => {
    const { user } = await renderContactsApp("/personnes");
    pressNew();
    await dialog("Nouvelle personne");
    await user.keyboard("Aubry{Tab}{Tab}{Enter}");
    await user.click(await screen.findByRole("option", { name: "Madame" }));
    await user.click(screen.getByRole("combobox", { name: /^Civilité/ }));
    await user.click(await screen.findByRole("option", { name: "Non renseigné" }));
    await user.click(field(/^Nom/));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(sent("person_create")).toEqual([{ last_name: "Aubry", contact_points: [] }]));
  });

  it("puts a server error on the field of the point sent at its index", async () => {
    const { user } = await renderContactsApp("/personnes");
    pressNew();
    await dialog("Nouvelle personne");
    server.fail("person_create", {
      kind: "validation",
      field: "contact_points.0.value",
      key: "contact_point.phone_invalid",
    });
    await user.type(field(/^Nom/), "Aubry");
    await user.type(field(/^Téléphone/), "abc{Enter}");
    expect(await screen.findByText("Saisissez un numéro avec au moins un chiffre.")).toBeInTheDocument();
    expect(field(/^Téléphone/)).toHaveAttribute("aria-invalid", "true");
    expect(field(/^Téléphone/)).toHaveFocus();
  });

  it("shows any other failure in the form's banner", async () => {
    const { user } = await renderContactsApp("/personnes");
    pressNew();
    await dialog("Nouvelle personne");
    server.fail("person_create");
    await user.type(field(/^Nom/), "Aubry{Enter}");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("Nouvelle société", () => {
  it("opens with ⌘N, offers the legal forms and accepts a free one", async () => {
    const { router, user } = await renderContactsApp("/societes");
    pressNew();
    await dialog("Nouvelle société");
    expect(field(/^Nom/)).toHaveFocus();
    await user.keyboard("Atelier{Tab}");
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("option", { name: "SASU" })).toBeInTheDocument();
    // `↩` chooses first, in an open combobox.
    await user.keyboard("{ArrowDown}{Enter}");
    expect(server.of("company_create")).toHaveLength(0);
    const combobox = screen.getByRole("combobox", { name: /^Forme juridique/ });
    expect(combobox).toHaveValue("SARL");
    await user.clear(combobox);
    await user.type(combobox, "GIE{Tab}732 829 320{Tab}c@exemple.fr{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/societes\/new/));
    expect(sent("company_create")).toEqual([
      {
        name: "Atelier",
        legal_form: "GIE",
        siren: "732829320",
        contact_points: [{ kind: "email", value: "c@exemple.fr", is_primary: true }],
      },
    ]);
    expect(screen.getAllByText("Société créée")[0]).toBeInTheDocument();
  });

  it("requires the name and puts a SIREN error under its field", async () => {
    const { user } = await renderContactsApp("/societes");
    pressNew();
    await dialog("Nouvelle société");
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Saisissez le nom de la société.")).toBeInTheDocument();
    server.fail("company_create", { kind: "validation", field: "siren", key: "company.siren_invalid" });
    await user.keyboard("Atelier");
    await user.type(field(/^SIREN/), "123456788{Enter}");
    expect(await screen.findByText("Ce SIREN n’est pas valide. Il comporte 9 chiffres.")).toBeInTheDocument();
    expect(field(/^SIREN/)).toHaveFocus();
  });
});

const PERSON = {
  kind: "person",
  title: "Nouvelle personne",
  list: "/personnes",
  record: "/personnes/dup",
  created: /^\/personnes\/new/,
  create: "person_create",
  name: "Aubry",
  existing: "Hélène Aubry",
  draft: { kind: "person", last_name: "Aubry", first_name: "", emails: ["a@exemple.fr"], phones: [""] },
} as const;

const COMPANY = {
  kind: "company",
  title: "Nouvelle société",
  list: "/societes",
  record: "/societes/dup",
  created: /^\/societes\/new/,
  create: "company_create",
  name: "Atelier",
  existing: "Atelier Aubry",
  draft: { kind: "company", name: "Atelier", siren: "", emails: ["a@exemple.fr"], phones: [""] },
} as const;

/** A check comes 300 ms after the last change: room for a loaded machine. */
const CHECKED = { timeout: 5000 };

describe.each([PERSON, COMPANY])("the duplicate warning of « $title »", (c) => {
  const existing = (over: Partial<DuplicateCandidate> = {}): DuplicateCandidate => ({
    kind: c.kind,
    id: "dup",
    display_name: c.existing,
    criteria: ["email"],
    archived: false,
    ...over,
  });
  const inDialog = () => within(screen.getByRole("dialog", { name: c.title }));
  const button = (name: string) => inDialog().getByRole("button", { name });
  const openButton = () => inDialog().findByRole("button", { name: `Ouvrir la fiche : ${c.existing}` }, CHECKED);
  const checksMade = (count: number) => waitFor(() => expect(checks()).toHaveLength(count), CHECKED);
  const checks = () => server.of("contact_find_duplicates");
  const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
  const STATUS = "Recherche de doublons…";

  async function openModal() {
    server.persons.set("dup", person({ id: "dup", last_name: "Aubry", first_name: "Hélène" }));
    server.companies.set("dup", company({ id: "dup", name: "Atelier Aubry" }));
    const app = await renderContactsApp(c.list);
    pressNew();
    await dialog(c.title);
    return app;
  }

  /** Fills a draft that can match, in one change once it can, so that one check follows; the focus stays in the email. */
  async function typeDraft(user: Awaited<ReturnType<typeof openModal>>["user"]) {
    await user.type(field(/^Nom/), c.name);
    await user.click(field(/^Courriel/));
    await user.paste("a@exemple.fr");
  }

  async function openWithMatch() {
    server.duplicates = [existing()];
    const app = await openModal();
    await typeDraft(app.user);
    await openButton();
    return app;
  }

  it("shows the panel and « Créer quand même », the hint staying « Créer », until the field is cleared", async () => {
    const { user } = await openWithMatch();
    expect(checks().at(-1)).toEqual({ draft: c.draft });
    expect(inDialog().getAllByText("Un contact semblable existe déjà")).toHaveLength(2);
    expect(button("Créer quand même")).toBeInTheDocument();
    expect(inDialog().getByText("Créer")).toBeInTheDocument();
    expect(field(/^Courriel/)).toHaveFocus();

    await user.clear(field(/^Courriel/));
    expect(inDialog().queryByText("Un contact semblable existe déjà")).not.toBeInTheDocument();
    expect(button("Créer")).toBeInTheDocument();
    expect(inDialog().queryByRole("button", { name: "Créer quand même" })).not.toBeInTheDocument();
  });

  it.each(["↩", "the button"])("creates with %s while candidates show", async (route) => {
    const { router, user } = await openWithMatch();
    if (route === "↩") await user.keyboard("{Enter}");
    else await user.click(button("Créer quand même"));
    await waitFor(() => expect(router.state.location.pathname).toMatch(c.created));
    expect(server.of(c.create)).toHaveLength(1);
  });

  it.each(["↩", "the button"])("creates with %s without waiting for the check", async (route) => {
    const { router, user } = await openModal();
    const release = server.hold("contact_find_duplicates");
    await typeDraft(user);
    await checksMade(1);
    if (route === "↩") await user.keyboard("{Enter}");
    else await user.click(button("Créer"));
    await waitFor(() => expect(router.state.location.pathname).toMatch(c.created));
    release();
  });

  it("shows the status line only while a check runs with no candidates", async () => {
    server.duplicates = [existing()];
    const { user } = await openModal();
    const releaseFirst = server.hold("contact_find_duplicates");
    await typeDraft(user);
    expect(await inDialog().findByText(STATUS, {}, CHECKED)).toBeInTheDocument();
    releaseFirst();
    await openButton();
    expect(inDialog().queryByText(STATUS)).not.toBeInTheDocument();

    const releaseSecond = server.hold("contact_find_duplicates");
    await user.type(field(/^Courriel/), "x");
    await checksMade(2);
    // Longer than the delay before a check is shown as running.
    await pause(300);
    expect(inDialog().queryByText(STATUS)).not.toBeInTheDocument();
    expect(button("Créer quand même")).toBeInTheDocument();
    releaseSecond();
  });

  it("shows nothing when the check fails, and still creates", async () => {
    server.duplicates = [existing()];
    server.fail("contact_find_duplicates");
    const { router, user } = await openModal();
    await typeDraft(user);
    await checksMade(1);
    await pause(50);
    expect(inDialog().queryByText("Un contact semblable existe déjà")).not.toBeInTheDocument();
    expect(inDialog().queryByRole("alert")).not.toBeInTheDocument();
    await user.click(button("Créer"));
    await waitFor(() => expect(router.state.location.pathname).toMatch(c.created));
  });

  it("asks before leaving for the record, then opens it", async () => {
    const { router, user } = await openWithMatch();
    await user.click(await openButton());
    await user.click(await screen.findByRole("button", { name: "Abandonner" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(c.record));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(server.of(c.create)).toHaveLength(0);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
  });

  it("forgets the record when the user keeps typing, then cancels", async () => {
    const { router, user } = await openWithMatch();
    await user.click(await openButton());
    await user.click(await screen.findByRole("button", { name: "Continuer la saisie" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await user.click(button("Annuler"));
    await user.click(await screen.findByRole("button", { name: "Abandonner" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await pause(50);
    expect(router.state.location.pathname).toBe(c.list);
  });

  it("focuses the heading when the record is the page behind the modal", async () => {
    const { router, user } = await openWithMatch();
    await user.click(await openButton());
    await user.click(await screen.findByRole("button", { name: "Abandonner" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(c.record));
    await user.click(screen.getByRole("button", { name: /^Nouveau/ }));
    await user.click(await screen.findByRole("menuitem", { name: c.title }));
    await dialog(c.title);
    await typeDraft(user);
    await user.click(await openButton());
    await user.click(await screen.findByRole("button", { name: "Abandonner" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    expect(router.state.location.pathname).toBe(c.record);
  });

  it("runs « Ouvrir la fiche » with ↩, without submitting", async () => {
    const { user } = await openWithMatch();
    (await openButton()).focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(server.of(c.create)).toHaveLength(0);
  });

  it("never lists the record just created", async () => {
    const { router, user } = await openModal();
    await typeDraft(user);
    await checksMade(1);
    await pause(50);
    const release = server.hold(c.create);
    await user.keyboard("{Enter}");
    await inDialog().findByRole("button", { name: "Création…" });
    // The event of the write comes before its answer.
    server.duplicates = [existing({ id: "new" })];
    await act(() => events.entityChanged.emit({ entity: c.kind, ids: ["new"], source: "app" }));
    await pause(500);
    expect(checks()).toHaveLength(1);
    expect(inDialog().queryByText("Un contact semblable existe déjà")).not.toBeInTheDocument();
    release();
    await waitFor(() => expect(router.state.location.pathname).toMatch(c.created));
    await pause(500);
    expect(checks()).toHaveLength(1);
  });

  it("keeps the panel during a creation, and checks again after a failed one", async () => {
    const { user } = await openWithMatch();
    let fail = () => {};
    server.before(c.create, () => new Promise((_, reject) => (fail = () => reject({ kind: "storage" }))));
    await user.keyboard("{Enter}");
    await inDialog().findByRole("button", { name: "Création…" });
    expect(await openButton()).toBeInTheDocument();
    await act(async () => fail());
    expect(await inDialog().findByRole("alert")).toBeInTheDocument();
    expect(button("Créer quand même")).toBeInTheDocument();

    server.duplicates = [];
    await user.type(field(/^Courriel/), "x");
    await waitFor(() => expect(button("Créer")).toBeInTheDocument(), CHECKED);
    expect(inDialog().queryByText("Un contact semblable existe déjà")).not.toBeInTheDocument();
  });
});
