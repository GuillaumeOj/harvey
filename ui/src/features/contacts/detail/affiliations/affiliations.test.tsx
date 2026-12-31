import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { events } from "@/bindings";
import { affiliation, company, contactPoint, FakeContacts, person, role } from "@/test/contacts";
import { renderContactsApp, setUpContactsApp, stubGridViewport } from "@/test/contactsApp";

let server: FakeContacts;
let tearDown: () => Promise<void>;

const HELENE = { id: "p1", display_name: "Hélène Aubry", archived: false };
const ATELIER = { id: "c1", display_name: "Atelier Aubry", archived: false };
const SCI = { id: "c2", display_name: "SCI des Tilleuls", archived: false };

const manager = affiliation({ id: "a1", person: HELENE, company: ATELIER, start_date: "2021-03-01" });

beforeAll(() => import("../NotesSection"));

beforeEach(() => {
  server = new FakeContacts();
  server.settings["contacts.person_identity_fields_enabled"] = false;
  server.persons.set("p1", person({ id: "p1", first_name: "Hélène", last_name: "Aubry", affiliations: [manager] }));
  server.persons.set("p2", person({ id: "p2", first_name: "Paul", last_name: "Benali", profession: "Notaire" }));
  server.companies.set("c1", company({ id: "c1", name: "Atelier Aubry", affiliations: [manager] }));
  server.companies.set("c2", company({ id: "c2", name: "SCI des Tilleuls" }));
  tearDown = setUpContactsApp();
  stubGridViewport();
});

afterEach(async () => {
  vi.useRealTimers();
  await tearDown();
  vi.restoreAllMocks();
});

type User = Awaited<ReturnType<typeof renderContactsApp>>["user"];

const changed = (entity: "person_company" | "ref_value") =>
  act(() => events.entityChanged.emit({ entity, ids: ["a1"], source: "mcp" }));
/** The loaded section: its skeleton has the same title, without the button. */
const section = async (name: "Sociétés" | "Personnes rattachées") => {
  await screen.findByRole("button", { name: "Ajouter un rattachement" });
  return within(screen.getByRole("group", { name }));
};
const button = (name: string) => screen.findByRole("button", { name });
const EDIT = (name: string, label = "Gérant") => `Modifier le rattachement : ${name}, ${label}`;
const REMOVE = (name: string, label = "Gérant") => `Retirer le rattachement : ${name}, ${label}`;
const dialog = async () => within(await screen.findByRole("dialog"));
const field = async (label: RegExp) => (await dialog()).getByRole("textbox", { name: label });
const primaryBox = async () => (await dialog()).getByRole("checkbox", { name: "Contact principal" });
const submit = async (user: User, name: "Ajouter" | "Enregistrer") =>
  user.click((await dialog()).getByRole("button", { name }));
const closed = () => waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

async function openAdd(user: User) {
  await user.click(await button("Ajouter un rattachement"));
  return dialog();
}

/** Picks the other side in the combobox. */
async function pick(user: User, label: "Société" | "Personne", text: string, option: RegExp) {
  const box = (await dialog()).getByRole("combobox", { name: label });
  await user.type(box, text);
  await user.click(await screen.findByRole("option", { name: option }));
}

async function pickRole(user: User, name: string | RegExp) {
  await user.click((await dialog()).getByRole("combobox", { name: "Rôle" }));
  await user.click(await screen.findByRole("option", { name }));
}

describe("the section", () => {
  it("says there is nothing, on each side", async () => {
    const { router } = await renderContactsApp("/personnes/p2");
    expect((await section("Sociétés")).getByText("Aucune société rattachée.")).toBeInTheDocument();
    await act(() => router.navigate({ to: "/societes/$id", params: { id: "c2" } }));
    expect((await section("Personnes rattachées")).getByText("Aucune personne rattachée.")).toBeInTheDocument();
  });

  it("splits current and past links in the server's order, with what each one carries", async () => {
    const old = { ...manager, active: false, start_date: "2015-09-01", end_date: "2019-08-31" };
    server.change("p1", {
      affiliations: [
        { ...manager, is_primary_contact: true },
        affiliation({ id: "a2", company: SCI, start_date: "2999-01-01" }),
        affiliation({ id: "a3", company: { ...SCI, display_name: "Benali Conseil", archived: true } }),
        { ...old, id: "a4", role: { ...old.role, label: "Salarié", active: false } },
        { ...old, id: "a5", start_date: null, end_date: "2010-01-31" },
      ],
    });
    await renderContactsApp("/personnes/p1");
    const group = await section("Sociétés");
    expect(group.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["En cours", "Passés"]);
    const rows = group.getAllByRole("listitem").map((row) => row.textContent);
    expect(rows).toEqual([
      expect.stringContaining("Atelier AubryContact principalGérantDepuis le 01/03/2021"),
      expect.stringContaining("SCI des TilleulsGérantÀ partir du 01/01/2999"),
      "Benali ConseilArchivéeGérant",
      expect.stringContaining("Salarié· désactivéDu 01/09/2015 au 31/08/2019"),
      expect.stringContaining("Jusqu’au 31/01/2010"),
    ]);
  });

  it("has no sub-headings without a past link, and each name leads to the other side", async () => {
    const { user, router } = await renderContactsApp("/personnes/p1");
    const group = await section("Sociétés");
    expect(group.queryByRole("heading", { level: 3 })).not.toBeInTheDocument();
    await user.click(group.getByRole("link", { name: "Atelier Aubry" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/societes/c1"));
    await user.click((await section("Personnes rattachées")).getByRole("link", { name: "Hélène Aubry" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/personnes/p1"));
  });
});

describe("adding", () => {
  it("adds from a person, with the default role, and focuses the new row", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    const form = await openAdd(user);
    expect(form.getByRole("combobox", { name: "Société" })).toHaveFocus();
    await pick(user, "Société", "tilleuls", /SCI des Tilleuls/);
    await user.type(await field(/Date de début/), "02/01/2024");
    await submit(user, "Ajouter");
    await closed();
    expect(server.of("affiliation_create")[0]?.input).toEqual({
      person_id: "p1",
      company_id: "c2",
      role_id: "r1",
      start_date: "2024-01-02",
      is_primary_contact: false,
    });
    expect(server.of("company_list").at(-1)?.filter).toMatchObject({ archived: "exclude" });
    await changed("person_company");
    await waitFor(async () => expect(await button(EDIT("SCI des Tilleuls"))).toHaveFocus());
    expect(await screen.findByText("Rattachement ajouté.")).toBeInTheDocument();
  });

  it("adds from a company, where a new primary contact replaces the old one", async () => {
    server.setAffiliation("a1", { ...manager, is_primary_contact: true });
    const { user } = await renderContactsApp("/societes/c1");
    await openAdd(user);
    await pick(user, "Personne", "benali", /Paul Benali.*Notaire/);
    await pickRole(user, "Associé");
    const note = "Le contact principal actuel de la société, s’il y en a un, sera remplacé.";
    expect(screen.queryByText(note)).not.toBeInTheDocument();
    await user.click(await primaryBox());
    expect(screen.getByText(note)).toBeInTheDocument();
    await submit(user, "Ajouter");
    await closed();
    await changed("person_company");
    await waitFor(async () => {
      const rows = (await section("Personnes rattachées")).getAllByRole("listitem");
      expect(rows.map((row) => row.textContent?.includes("Contact principal"))).toEqual([false, true]);
    });
  });

  it("says nothing of a replacement when the company has no primary contact, and always says it from a person", async () => {
    const { user, router } = await renderContactsApp("/societes/c1");
    await openAdd(user);
    await user.click(await primaryBox());
    expect(screen.queryByText(/sera remplacé/)).not.toBeInTheDocument();
    await user.click((await dialog()).getByRole("button", { name: "Annuler" }));
    await user.click(await screen.findByRole("button", { name: "Abandonner" }));
    await closed();
    await waitFor(async () => expect(await button("Ajouter un rattachement")).toHaveFocus());
    await act(() => router.navigate({ to: "/personnes/$id", params: { id: "p2" } }));
    await screen.findByRole("heading", { level: 1, name: "Paul Benali" });
    await openAdd(user);
    await user.click(await primaryBox());
    expect(screen.getByText(/sera remplacé/)).toBeInTheDocument();
  });

  it("says nothing of a replacement on the link that is already the primary contact", async () => {
    server.setAffiliation("a1", { ...manager, is_primary_contact: true });
    const { user } = await renderContactsApp("/personnes/p1");
    await user.click(await button(EDIT("Atelier Aubry")));
    expect(await primaryBox()).toBeChecked();
    expect(screen.queryByText(/sera remplacé/)).not.toBeInTheDocument();
  });

  it("tells companies apart by their city", async () => {
    const head = contactPoint("h1", { kind: "address", label: "Siège social", city: "Nantes" });
    server.companies.set("c2", company({ id: "c2", name: "SCI des Tilleuls", contact_points: [head] }));
    const { user } = await renderContactsApp("/personnes/p2");
    await openAdd(user);
    await pick(user, "Société", "tilleuls", /SCI des Tilleuls.*Nantes/);
  });

  it("asks for the other side and the role", async () => {
    server.roles = [role("r2", "Associé")];
    const { user } = await renderContactsApp("/personnes/p1");
    const form = await openAdd(user);
    await submit(user, "Ajouter");
    await waitFor(() => expect(form.getAllByText("Ce champ est obligatoire.")).toHaveLength(2));
    expect(server.of("affiliation_create")).toHaveLength(0);
  });
});

describe("editing", () => {
  it.each([
    ["/personnes/p1", "Atelier Aubry", "Société"],
    ["/societes/c1", "Hélène Aubry", "Personne"],
  ])("from %s sends the changed fields only, the other side being fixed", async (path, other, label) => {
    const { user } = await renderContactsApp(path);
    await user.click(await button(EDIT(other)));
    const form = await dialog();
    expect(form.getByRole("combobox", { name: "Rôle" })).toHaveFocus();
    expect(form.queryByRole("combobox", { name: label })).not.toBeInTheDocument();
    expect(form.getByText(label).nextElementSibling).toHaveTextContent(other);
    await user.type(await field(/Date de fin/), "31/12/2099");
    await user.clear(await field(/Date de début/));
    await submit(user, "Enregistrer");
    await closed();
    expect(server.of("affiliation_update")[0]?.patch).toEqual({ start_date: "", end_date: "2099-12-31" });
    await waitFor(async () => expect(await button(EDIT(other))).toHaveFocus());
    expect(await screen.findByText("Rattachement enregistré.")).toBeInTheDocument();
  });

  it("changes the role and the primary contact", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    await user.click(await button(EDIT("Atelier Aubry")));
    await pickRole(user, "Associé");
    await user.click(await primaryBox());
    await submit(user, "Enregistrer");
    await closed();
    expect(server.of("affiliation_update")[0]?.patch).toEqual({ role_id: "r2", is_primary_contact: true });
  });

  it("shows a deactivated role on its link, and offers it to that link only", async () => {
    server.roles = [role("r1", "Gérant", { active: false }), role("r2", "Associé", { is_default: true })];
    server.setAffiliation("a1", { ...manager, role: { ...manager.role, active: false } });
    const { user } = await renderContactsApp("/personnes/p1");
    expect((await section("Sociétés")).getByText("· désactivé")).toBeInTheDocument();
    await openAdd(user);
    await user.click((await dialog()).getByRole("combobox", { name: "Rôle" }));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Associé"]);
    await user.keyboard("{Escape}");
    await user.click((await dialog()).getByRole("button", { name: "Annuler" }));
    await closed();
    await user.click(await button(EDIT("Atelier Aubry")));
    await user.click((await dialog()).getByRole("combobox", { name: "Rôle" }));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Gérant désactivé", "Associé"]);
    // Two words, not « Gérantdésactivé », for a screen reader.
    expect(screen.getByRole("option", { name: "Gérant désactivé" })).toBeInTheDocument();
  });
});

describe("errors", () => {
  async function editEnd(end = "31/12/2099") {
    const rendered = await renderContactsApp("/personnes/p1");
    await rendered.user.click(await button(EDIT("Atelier Aubry")));
    await rendered.user.type(await field(/Date de fin/), end);
    return rendered;
  }

  it.each([
    ["end_date", "affiliation.end_before_start", /Date de fin/, "La date de fin ne peut pas précéder"],
    ["start_date", "affiliation.date_invalid", /Date de début/, "Cette date n’existe pas."],
    ["role_id", "ref.inactive", /Rôle/, "Cette valeur est désactivée."],
    ["role_id", "ref.wrong_list", /Rôle/, "Cette valeur n’est pas disponible"],
  ])("puts an error on %s under its field", async (name, key, label, message) => {
    const { user } = await editEnd();
    server.fail("affiliation_update", { kind: "validation", field: name, key });
    await submit(user, "Enregistrer");
    const form = await dialog();
    expect(await form.findByText(new RegExp(message))).toBeInTheDocument();
    const control = name === "role_id" ? form.getByRole("combobox", { name: label }) : await field(label);
    expect(control).toHaveAttribute("aria-invalid", "true");
  });

  it.each([
    ["affiliation.duplicate", "Ce rattachement existe déjà"],
    ["affiliation.overlap", "Cette personne a déjà ce rôle"],
  ])("shows %s in a banner, keeps the form and focuses the submit button", async (key, message) => {
    const { user } = await editEnd();
    server.fail("affiliation_update", { kind: "conflict", key });
    await submit(user, "Enregistrer");
    expect(await (await dialog()).findByRole("alert")).toHaveTextContent(message);
    expect(await field(/Date de fin/)).toHaveValue("31/12/2099");
    await waitFor(async () => expect((await dialog()).getByRole("button", { name: "Enregistrer" })).toHaveFocus());
  });

  it.each([true, false])("keeps what was typed over a change made elsewhere (refetched: %s)", async (refetched) => {
    const { user } = await editEnd();
    server.setAffiliation("a1", {
      ...manager,
      start_date: "2022-05-05",
      end_date: "2030-01-01",
      updated_at: server.stamp(),
    });
    if (refetched) await changed("person_company");
    await submit(user, "Enregistrer");
    expect(await (await dialog()).findByRole("alert")).toHaveTextContent("Cet élément a été modifié entre-temps.");
    expect(await field(/Date de fin/)).toHaveValue("31/12/2099");
    expect(await field(/Date de début/)).toHaveValue("05/05/2022");
    expect(server.persons.get("p1")?.affiliations[0]?.end_date).toBe("2030-01-01");
    // Seen now: sending again writes what was typed, and only that.
    await submit(user, "Enregistrer");
    await closed();
    expect(server.of("affiliation_update").at(-1)?.patch).toEqual({ end_date: "2099-12-31" });
  });

  it("still asks before dropping what was kept over a change made elsewhere", async () => {
    const { user } = await editEnd();
    server.setAffiliation("a1", { ...manager, end_date: "2030-01-01", updated_at: server.stamp() });
    await submit(user, "Enregistrer");
    expect(await (await dialog()).findByRole("alert")).toHaveTextContent("Cet élément a été modifié entre-temps.");
    await user.click((await dialog()).getByRole("button", { name: "Annuler" }));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
  });

  it("says that the link was deleted elsewhere and no longer submits", async () => {
    const { user } = await editEnd();
    server.setAffiliation("a1", null);
    await submit(user, "Enregistrer");
    expect(await (await dialog()).findByRole("alert")).toHaveTextContent("Ce rattachement a été supprimé ailleurs.");
    const send = (await dialog()).getByRole("button", { name: "Enregistrer" });
    expect(send).toHaveAttribute("aria-disabled", "true");
    const sent = server.of("affiliation_update").length;
    await user.click(send);
    expect(server.of("affiliation_update")).toHaveLength(sent);
  });

  it("puts a role that no longer exists under « Rôle » when the link is still there", async () => {
    const { user } = await editEnd();
    server.fail("affiliation_update", { kind: "not_found" });
    await submit(user, "Enregistrer");
    expect(await (await dialog()).findByText(/Cette valeur n’existe plus/)).toBeInTheDocument();
  });

  it("says that the other side has gone, under its field", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    await openAdd(user);
    await pick(user, "Société", "tilleuls", /SCI des Tilleuls/);
    server.companies.delete("c2");
    await submit(user, "Ajouter");
    expect(await (await dialog()).findByText(/Cette fiche n’existe plus/)).toBeInTheDocument();
    expect((await dialog()).getByRole("combobox", { name: "Société" })).toHaveAttribute("aria-invalid", "true");
  });

  it("says that the role has gone when the other side is still there", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    await openAdd(user);
    await pick(user, "Société", "tilleuls", /SCI des Tilleuls/);
    server.fail("affiliation_create", { kind: "not_found" });
    await submit(user, "Ajouter");
    expect(await (await dialog()).findByText(/Cette valeur n’existe plus/)).toBeInTheDocument();
  });

  it("shows any other failure in the banner, the other side's included", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    await openAdd(user);
    await pick(user, "Société", "tilleuls", /SCI des Tilleuls/);
    server.fail("affiliation_create", { kind: "not_found" });
    server.fail("company_get");
    await submit(user, "Ajouter");
    expect(await (await dialog()).findByRole("alert")).toBeInTheDocument();
  });
});

describe("removing", () => {
  it.each([
    ["/personnes/p1", "Atelier Aubry", "Sociétés", "Aucune société rattachée."],
    ["/societes/c1", "Hélène Aubry", "Personnes rattachées", "Aucune personne rattachée."],
  ] as const)(
    "from %s asks first, removes without « Annuler » and focuses the add button",
    async (path, other, title, empty) => {
      const { user } = await renderContactsApp(path);
      await user.click(await button(REMOVE(other)));
      const confirm = within(await screen.findByRole("alertdialog", { name: "Retirer ce rattachement ?" }));
      expect(
        confirm.getByText(/Le rattachement entre Hélène Aubry et Atelier Aubry \(Gérant\) sera supprimé\./),
      ).toBeInTheDocument();
      await user.click(confirm.getByRole("button", { name: "Annuler" }));
      await waitFor(async () => expect(await button(REMOVE(other))).toHaveFocus());
      expect(server.of("affiliation_delete")).toHaveLength(0);

      await user.click(await button(REMOVE(other)));
      await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Retirer" }));
      expect(await (await section(title)).findByText(empty)).toBeInTheDocument();
      await waitFor(async () => expect(await button("Ajouter un rattachement")).toHaveFocus());
      expect(await screen.findByText("Rattachement retiré.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Annuler" })).not.toBeInTheDocument();
    },
  );

  it("focuses the next row, else the previous one, also when the link had gone elsewhere", async () => {
    server.change("p1", { affiliations: [manager, affiliation({ id: "a2", person: HELENE, company: SCI })] });
    const { user } = await renderContactsApp("/personnes/p1");
    const confirm = async () =>
      user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Retirer" }));
    await user.click(await button(REMOVE("SCI des Tilleuls")));
    server.fail("affiliation_delete", { kind: "not_found" });
    server.setAffiliation("a2", null);
    await confirm();
    await waitFor(async () => expect(await button(EDIT("Atelier Aubry"))).toHaveFocus());
  });

  it("keeps the confirmation open with the error when it fails", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    await user.click(await button(REMOVE("Atelier Aubry")));
    server.fail("affiliation_delete");
    const confirm = within(await screen.findByRole("alertdialog"));
    await user.click(confirm.getByRole("button", { name: "Retirer" }));
    expect(await confirm.findByRole("alert")).toBeInTheDocument();
  });
});

describe("changes made elsewhere", () => {
  it.each([
    ["/personnes/p1", "Sociétés"],
    ["/societes/c1", "Personnes rattachées"],
  ] as const)("`person_company` refreshes %s", async (path, title) => {
    await renderContactsApp(path);
    await section(title);
    server.setAffiliation("a1", { ...manager, start_date: "2000-01-01" });
    await changed("person_company");
    expect(await (await section(title)).findByText("Depuis le 01/01/2000")).toBeInTheDocument();
  });

  it.each([
    ["/personnes", "person_list"],
    ["/societes", "company_list"],
  ])("`person_company` reads the list %s again", async (path, command) => {
    await renderContactsApp(path);
    const other = path === "/personnes" ? "Atelier Aubry" : "Hélène Aubry";
    await screen.findByText(other);
    const reads = server.of(command).length;
    server.setAffiliation("a1", null);
    await changed("person_company");
    await waitFor(() => expect(screen.queryByText(other)).not.toBeInTheDocument());
    expect(server.of(command).length).toBeGreaterThan(reads);
  });
});

describe("with a changed contact form open", () => {
  async function openChangedForm() {
    server.change("p1", { contact_points: [contactPoint("e1")] });
    const rendered = await renderContactsApp("/personnes/p1");
    await rendered.user.click(await button("Modifier e1@exemple.fr"));
    const value = await screen.findByDisplayValue("e1@exemple.fr");
    await rendered.user.type(value, "x");
    return rendered;
  }

  it("opens the affiliation dialog without a question, and keeps the form", async () => {
    const { user } = await openChangedForm();
    await user.click(await button(EDIT("Atelier Aubry")));
    await dialog();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await user.click((await dialog()).getByRole("button", { name: "Annuler" }));
    await closed();
    expect(screen.getByDisplayValue("e1@exemple.frx")).toBeInTheDocument();
  });

  it("asks before a click on the other side's name leaves the page", async () => {
    const { user, router } = await openChangedForm();
    await user.click(screen.getByRole("link", { name: "Atelier Aubry" }));
    const ask = within(await screen.findByRole("alertdialog", { name: /^Abandonner la saisie\s\?$/ }));
    expect(router.state.location.pathname).toBe("/personnes/p1");
    await user.click(ask.getByRole("button", { name: "Abandonner" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/societes/c1"));
  });
});
