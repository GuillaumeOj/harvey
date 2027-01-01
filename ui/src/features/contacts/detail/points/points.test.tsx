import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { events } from "@/bindings";
import { company, contactPoint, FakeContacts, person } from "@/test/contacts";
import { renderContactsApp, setUpContactsApp } from "@/test/contactsApp";

let server: FakeContacts;
let tearDown: () => Promise<void>;

const phone = (id: string, value: string, fields = {}) => contactPoint(id, { kind: "phone", value, ...fields });
const HEAD = contactPoint("h1", {
  kind: "address",
  label: "Siège social",
  value: null,
  address_line1: "12 rue des Lilas",
  postal_code: "44000",
  city: "Nantes",
  country: "FR",
  is_primary: true,
});

beforeEach(() => {
  server = new FakeContacts();
  server.persons.set(
    "p1",
    person({
      first_name: "Hélène",
      last_name: "Aubry",
      contact_points: [
        contactPoint("e1", { value: "h.aubry@exemple.fr", label: "Professionnel", is_primary: true }),
        contactPoint("e2", { value: "helene@exemple.org" }),
        contactPoint("e3", { value: "aubry@exemple.net" }),
        phone("t1", "+33 (0)6 12 34 56 78", { label: "Mobile", is_primary: true }),
      ],
    }),
  );
  server.companies.set("c1", company({ name: "Atelier Aubry", contact_points: [] }));
  tearDown = setUpContactsApp();
});

afterEach(() => tearDown());

const button = (name: string | RegExp) => screen.findByRole("button", { name });
const input = (name: string | RegExp) => screen.findByRole("textbox", { name });
const h1 = (name: string) => screen.findByRole("heading", { level: 1, name });
const points = (id = "p1") => (server.persons.get(id) ?? server.companies.get(id))?.contact_points ?? [];
const order = (id = "p1") => points(id).map((point) => point.id);
const changed = (entity: "person" | "company" | "contact_point", id: string) =>
  act(() => events.entityChanged.emit({ entity, ids: [id], source: "mcp" }));
/** With a no-break space before the question mark. */
const DISCARD = /^Abandonner la saisie\s\?$/;
const discardDialog = () => screen.findByRole("alertdialog", { name: DISCARD });
const noDialog = () => expect(screen.queryByText(DISCARD)).toBeNull();

/** `id` as another window leaves it, once the form is open and typed into. */
async function changePoint(id: string, fields: object) {
  server.change("p1", { contact_points: points().map((p) => (p.id === id ? { ...p, ...fields } : p)) });
  await changed("person", "p1");
}
const keepMine = async (user: UserEvent) => user.click(await button("Enregistrer ma saisie"));

async function openPerson() {
  const app = await renderContactsApp("/personnes/p1");
  await h1("Hélène Aubry");
  return app;
}
async function openCompany() {
  const app = await renderContactsApp("/societes/c1");
  await h1("Atelier Aubry");
  return app;
}
async function addPoint(user: UserEvent, kind: string) {
  await user.click(await button("Ajouter une coordonnée"));
  await user.click(await screen.findByRole("menuitem", { name: kind }));
}
async function rowMenu(user: UserEvent, value: string, item: string) {
  await user.click(await button(`Actions sur ${value}`));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}
/** Opens the form of `e2` and types into it. */
async function changedForm(user: UserEvent) {
  await user.click(await button("Modifier helene@exemple.org"));
  const field = await input("Courriel");
  await user.clear(field);
  await user.type(field, "nouveau@exemple.org");
  return field;
}

describe("the rows", () => {
  it("groups the points by kind, with links to write and to call", async () => {
    await openPerson();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Courriel", "Téléphone"]);
    const emails = within(screen.getByRole("list", { name: "Courriel" }));
    expect(emails.getAllByRole("listitem").map((row) => row.getAttribute("aria-label"))).toEqual([
      "Courriel, h.aubry@exemple.fr, Professionnel, Principal",
      "Courriel, helene@exemple.org",
      "Courriel, aubry@exemple.net",
    ]);
    expect(screen.getByRole("link", { name: "Écrire à h.aubry@exemple.fr" })).toHaveAttribute(
      "href",
      "mailto:h.aubry@exemple.fr",
    );
    expect(screen.getByRole("link", { name: /^Appeler/ })).toHaveAttribute("href", "tel:+33612345678");
    // A point alone in its group has no handle.
    expect(screen.getByRole("button", { name: "Déplacer helene@exemple.org" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Déplacer \+33/ })).toBeNull();
  });

  it("follows a change made elsewhere to a contact point", async () => {
    await openPerson();
    server.change("p1", { contact_points: [phone("t1", "01 02 03 04 05")] });
    await changed("contact_point", "t1");
    expect(await screen.findByText("01 02 03 04 05")).toBeInTheDocument();
    expect(screen.queryByText("h.aubry@exemple.fr")).toBeNull();
  });

  it("makes a point primary at once", async () => {
    const { user } = await openPerson();
    await user.click(await button("Actions sur h.aubry@exemple.fr"));
    await screen.findByRole("menu");
    expect(screen.queryByRole("menuitem", { name: "Définir comme principal" })).toBeNull();
    await user.keyboard("{Escape}");
    await rowMenu(user, "helene@exemple.org", "Définir comme principal");
    expect(await screen.findByText("helene@exemple.org : coordonnée principale.")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        points()
          .filter((p) => p.is_primary)
          .map((p) => p.id),
      ).toEqual(["e2", "t1"]),
    );
    expect(await button("Actions sur helene@exemple.org")).toHaveFocus();
  });

  it("removes a point at once, focuses the next one, and puts it back where it was", async () => {
    const { user } = await openPerson();
    await rowMenu(user, "helene@exemple.org", "Supprimer");
    expect(await screen.findByText("Coordonnée supprimée")).toBeInTheDocument();
    expect(order()).toEqual(["e1", "e3", "t1"]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Modifier aubry@exemple.net" })).toHaveFocus());
    await user.click(await button("Annuler"));
    expect(await screen.findAllByText("Suppression annulée")).not.toHaveLength(0);
    expect(points().map((p) => p.value)).toEqual([
      "h.aubry@exemple.fr",
      "helene@exemple.org",
      "aubry@exemple.net",
      "+33 (0)6 12 34 56 78",
    ]);
  });

  it("focuses the add button after the last one of a group; a failure keeps the row", async () => {
    const { user } = await openPerson();
    server.fail("person_update");
    await rowMenu(user, "+33 (0)6 12 34 56 78", "Supprimer");
    await waitFor(() => expect(server.of("person_update")).toHaveLength(1));
    expect(order()).toContain("t1");
    await rowMenu(user, "+33 (0)6 12 34 56 78", "Supprimer");
    await waitFor(() => expect(screen.queryByRole("list", { name: "Téléphone" })).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: "Ajouter une coordonnée" })).toHaveFocus());
  });

  it("does not say « annulée » when the record was deleted meanwhile", async () => {
    const { user } = await openPerson();
    await rowMenu(user, "helene@exemple.org", "Supprimer");
    await screen.findByText("Coordonnée supprimée");
    server.persons.delete("p1");
    await user.click(await button("Annuler"));
    await screen.findByRole("heading", { level: 1, name: "Élément supprimé" });
    expect(screen.queryByText("Suppression annulée")).toBeNull();
  });
});

describe("the order", () => {
  it("moves by keyboard, and the handle keeps the focus", async () => {
    const { user } = await openPerson();
    (await button("Déplacer h.aubry@exemple.fr")).focus();
    await user.keyboard(" {ArrowDown}{ArrowDown} ");
    await waitFor(() => expect(order()).toEqual(["e2", "e3", "e1", "t1"]));
    expect(await screen.findByText("Courriel : h.aubry@exemple.fr déposée, position 3 sur 3.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Déplacer h.aubry@exemple.fr" })).toHaveFocus());
  });

  it("cancels with `Échap`, and returns to the stored order after a failure", async () => {
    const { user } = await openPerson();
    (await button("Déplacer h.aubry@exemple.fr")).focus();
    await user.keyboard(" {ArrowDown}{Escape}");
    expect(server.of("person_update")).toHaveLength(0);
    server.fail("person_update");
    await user.keyboard(" {ArrowDown} ");
    expect(await screen.findByText("Déplacement annulé : la liste n’a pas été modifiée.")).toBeInTheDocument();
    expect(order()).toEqual(["e1", "e2", "e3", "t1"]);
    await waitFor(() =>
      expect(within(screen.getByRole("list", { name: "Courriel" })).getAllByRole("listitem")[0]).toHaveAccessibleName(
        /h\.aubry/,
      ),
    );
  });

  it("leaves the focus alone once a row is put down where it was", async () => {
    await openPerson();
    const handle = await button("Déplacer h.aubry@exemple.fr");
    act(() => handle.focus());
    fireEvent.keyDown(handle, { key: " " });
    fireEvent.keyDown(handle, { key: " " });
    act(() => handle.blur());
    server.change("p1", { contact_points: points().map((point) => ({ ...point, label: "Nouveau" })) });
    await changed("person", "p1");
    await screen.findAllByText("Nouveau");
    expect(document.body).toHaveFocus();
  });

  it("moves by pointer", async () => {
    await openPerson();
    const rows = [...document.querySelectorAll<HTMLElement>("[data-point-row]")].slice(0, 3);
    rows.forEach((row, index) => {
      row.getBoundingClientRect = () => new DOMRect(0, index * 36, 600, 36);
    });
    const handle = await button("Déplacer h.aubry@exemple.fr");
    screen.getByRole("list", { name: "Courriel" }).getBoundingClientRect = () => new DOMRect(0, 0, 600, 108);
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 10, clientY: 18 });
    fireEvent.pointerMove(window, { buttons: 1, pointerId: 1, clientX: 10, clientY: 100 });
    expect(document.querySelector("[data-drop-indicator]")).not.toBeNull();
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 10, clientY: 100 });
    await waitFor(() => expect(order()).toEqual(["e2", "e3", "e1", "t1"]));
  });
});

describe("the form", () => {
  it("adds a point, primary as the first of its kind, then focuses the add button", async () => {
    const { user } = await openPerson();
    await addPoint(user, "Autre");
    const value = await input("Valeur");
    expect(value).toHaveFocus();
    expect(screen.getByRole("checkbox", { name: "Coordonnée principale" })).toBeChecked();
    await user.type(value, "@helene");
    await user.type(screen.getByRole("combobox", { name: /Libellé/ }), "Messagerie{Escape}");
    await user.click(await button("Enregistrer"));
    expect(await screen.findByText("Coordonnée enregistrée.")).toBeInTheDocument();
    expect(points().at(-1)).toMatchObject({ kind: "other", value: "@helene", label: "Messagerie", is_primary: true });
    await waitFor(() => expect(screen.getByRole("button", { name: "Ajouter une coordonnée" })).toHaveFocus());
    noDialog();
  });

  it("adds an address with its country", async () => {
    const { user } = await openPerson();
    await addPoint(user, "Adresse");
    await user.type(await input("Adresse"), "1 rue Neuve");
    await user.type(await input("Code postal"), "1000");
    await user.type(await input("Ville"), "Bruxelles");
    const country = screen.getByRole("combobox", { name: /Pays/ });
    expect(country).toHaveValue("France");
    await user.clear(country);
    await user.type(country, "Belg");
    await user.click(await screen.findByRole("option", { name: "Belgique" }));
    await user.click(await button("Enregistrer"));
    await waitFor(() =>
      expect(points().at(-1)).toMatchObject({ kind: "address", city: "Bruxelles", country: "BE", label: null }),
    );
    expect(await screen.findByText("1 rue Neuve, 1000 Bruxelles, Belgique")).toBeInTheDocument();
  });

  it("edits with `↩`, cancels with `Échap`, and gives the focus back to « Modifier »", async () => {
    const { user } = await openPerson();
    await changedForm(user);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(points()[1]?.value).toBe("nouveau@exemple.org"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Modifier nouveau@exemple.org" })).toHaveFocus());
    await user.keyboard("{Enter}");
    await user.type(await input("Courriel"), "x{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Modifier nouveau@exemple.org" })).toHaveFocus());
    expect(server.of("person_update")).toHaveLength(1);
  });

  it("shows a server error under its field, and any other one above the form", async () => {
    const { user } = await openPerson();
    const field = await changedForm(user);
    server.fail("person_update", {
      kind: "validation",
      field: "contact_points.1.value",
      key: "contact_point.email_invalid",
    });
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Saisissez une adresse e-mail valide.")).toBeInTheDocument();
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toBeInvalid();
    server.fail("person_update");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(field).toHaveValue("nouveau@exemple.org");
  });

  it("follows the stored point until it is changed, then does not overwrite one changed elsewhere", async () => {
    const { user } = await openPerson();
    await user.click(await button("Modifier helene@exemple.org"));
    const setElsewhere = async (value: string) => {
      server.change("p1", { contact_points: points().map((p) => (p.id === "e2" ? { ...p, value } : p)) });
      await changed("contact_point", "e2");
    };
    await setElsewhere("un@exemple.org");
    await waitFor(async () => expect(await input("Courriel")).toHaveValue("un@exemple.org"));
    await user.type(await input("Courriel"), "x");
    await setElsewhere("deux@exemple.org");
    expect(await screen.findByText("Cet élément a été modifié entre-temps.")).toBeInTheDocument();
    expect(await input("Courriel")).toHaveValue("un@exemple.orgx");
    await user.keyboard("{Enter}");
    await screen.findByRole("button", { name: "Enregistrer ma saisie" });
    expect(points()[1]?.value).toBe("deux@exemple.org");
    await keepMine(user);
    await waitFor(() => expect(points()[1]?.value).toBe("un@exemple.orgx"));
  });

  it("keeps a primary flag set elsewhere, which was not touched, through « Enregistrer ma saisie »", async () => {
    const { user } = await openPerson();
    await changedForm(user);
    server.change("p1", {
      contact_points: points().map((p) => ({
        ...p,
        is_primary: p.id === "e2" || p.id === "t1",
        ...(p.id === "e2" && { label: "Ailleurs" }),
      })),
    });
    await changed("person", "p1");
    await keepMine(user);
    await waitFor(() => expect(points()[1]).toMatchObject({ value: "nouveau@exemple.org", is_primary: true }));
  });

  it("keeps a label changed elsewhere, which was not touched", async () => {
    const { user } = await openPerson();
    await changedForm(user);
    await changePoint("e2", { label: "Ailleurs" });
    await keepMine(user);
    await waitFor(() => expect(points()[1]).toMatchObject({ value: "nouveau@exemple.org", label: "Ailleurs" }));
  });

  const ADDRESS = contactPoint("a1", {
    kind: "address",
    label: "Domicile",
    value: null,
    address_line1: "12 rue des Lilas",
    postal_code: "44000",
    city: "Nantes",
    country: "FR",
  });
  const elsewhere = { address_line1: "3 quai Neuf", postal_code: "35000", city: "Rennes" };
  async function openAddress() {
    server.change("p1", { contact_points: [ADDRESS] });
    const app = await openPerson();
    await app.user.click(await button(/^Modifier 12 rue/));
    return app;
  }

  it("keeps an address changed elsewhere when only the label was typed", async () => {
    const { user } = await openAddress();
    const label = await screen.findByRole("combobox", { name: /Libellé/ });
    await user.clear(label);
    await user.type(label, "Bureau{Escape}");
    await changePoint("a1", elsewhere);
    await keepMine(user);
    await waitFor(() => expect(points()[0]).toMatchObject({ ...elsewhere, label: "Bureau" }));
  });

  it("writes the whole address of the form once one of its lines was typed", async () => {
    const { user } = await openAddress();
    await user.type(await input("Adresse"), " bis");
    await changePoint("a1", { city: "Rennes", label: "Ailleurs" });
    await keepMine(user);
    await waitFor(() =>
      expect(points()[0]).toMatchObject({
        address_line1: "12 rue des Lilas bis",
        postal_code: "44000",
        city: "Nantes",
        label: "Ailleurs",
      }),
    );
  });

  it("does not overwrite when the save itself finds out", async () => {
    const { user } = await openPerson();
    await changedForm(user);
    server.change("p1", {
      contact_points: points().map((p) => (p.id === "e2" ? { ...p, value: "autre@exemple.org" } : p)),
    });
    server.fail("person_update", { kind: "conflict", key: "conflict.stale" });
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Cet élément a été modifié entre-temps.")).toBeInTheDocument();
    expect(points()[1]?.value).toBe("autre@exemple.org");
    expect(await input("Courriel")).toHaveValue("nouveau@exemple.org");
  });

  it("keeps the text of a point deleted elsewhere, to add it again", async () => {
    const { user } = await openPerson();
    const field = await changedForm(user);
    server.change("p1", { contact_points: points().filter((p) => p.id !== "e2") });
    await changed("contact_point", "e2");
    expect(await screen.findByText("Cette coordonnée a été supprimée ailleurs.")).toBeInTheDocument();
    expect(field).toBeInTheDocument();
    expect(field).toHaveValue("nouveau@exemple.org");
    await user.click(await button("L’ajouter à nouveau"));
    await waitFor(() => expect(points().map((p) => p.value)).toContain("nouveau@exemple.org"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Ajouter une coordonnée" })).toHaveFocus());
  });

  it("stops at 50 points and says why", async () => {
    server.change("p1", { contact_points: Array.from({ length: 50 }, (_, i) => contactPoint(`e${i}`)) });
    const { user } = await openPerson();
    const add = await button("Ajouter une coordonnée");
    expect(add).toHaveAttribute("aria-disabled", "true");
    expect(add).toHaveAccessibleDescription("Une fiche ne peut pas avoir plus de 50 coordonnées.");
    await user.click(add);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("a form left while it is saved", () => {
  it("does not close the one opened since", async () => {
    const { user } = await openPerson();
    await user.click(await button("Modifier h.aubry@exemple.fr"));
    const release = server.hold("person_update");
    await user.click(await button("Enregistrer"));
    await user.click(await button("Modifier helene@exemple.org"));
    expect(await input("Courriel")).toHaveValue("helene@exemple.org");
    release();
    expect(await screen.findByText("Coordonnée enregistrée.")).toBeInTheDocument();
    expect(await input("Courriel")).toHaveValue("helene@exemple.org");
  });
});

describe("a changed form", () => {
  it("asks before another one opens; an unchanged one closes silently", async () => {
    const { user } = await openPerson();
    await user.click(await button("Modifier h.aubry@exemple.fr"));
    const field = await changedForm(user);
    noDialog();
    await user.click(await button("Modifier aubry@exemple.net"));
    await discardDialog();
    await user.click(await button("Continuer la saisie"));
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveValue("nouveau@exemple.org");
    await user.click(await button("Modifier aubry@exemple.net"));
    await user.click(await button("Abandonner"));
    await waitFor(async () => expect(await input("Courriel")).toHaveValue("aubry@exemple.net"));
    await waitFor(async () => expect(await input("Courriel")).toHaveFocus());
    expect(server.of("person_update")).toHaveLength(0);
  });

  it("stays open, still guarded, when the same kind is added again", async () => {
    const { user, router } = await openPerson();
    await addPoint(user, "Courriel");
    const field = await input("Courriel");
    await user.type(field, "nouveau@exemple.org");
    await addPoint(user, "Courriel");
    await waitFor(() => expect(field).toHaveFocus());
    noDialog();
    expect(field).toHaveValue("nouveau@exemple.org");
    await user.click(within(screen.getByRole("main")).getByRole("link", { name: "Personnes" }));
    await discardDialog();
    expect(router.state.location.pathname).toBe("/personnes/p1");
  });

  it("asks before the page is left", async () => {
    const { user, router } = await openPerson();
    const field = await changedForm(user);
    const leave = () => user.click(within(screen.getByRole("main")).getByRole("link", { name: "Personnes" }));
    await leave();
    await discardDialog();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(field).toHaveFocus());
    expect(router.state.location.pathname).toBe("/personnes/p1");
    await leave();
    await user.click(await button("Abandonner"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/personnes"));
  });

  it.each([true, false])("meets ⌘N: the new record is created, whether the user stays (%s) or not", async (stays) => {
    const { user, router } = await openPerson();
    const field = await changedForm(user);
    // The chord does nothing in a text field (`allowInEditable`): it is pressed on a button of the form.
    const save = await button("Enregistrer");
    save.focus();
    await user.keyboard("{Meta>}n{/Meta}");
    const modal = within(await screen.findByRole("dialog", { name: "Nouvelle personne" }));
    await user.type(modal.getByRole("textbox", { name: /^Nom/ }), "Martin{Enter}");
    await discardDialog();
    expect(screen.queryByRole("dialog", { name: "Nouvelle personne" })).toBeNull();
    const created = [...server.persons.values()].find((p) => p.last_name === "Martin");
    expect(created).toBeDefined();
    await user.click(await button(stays ? "Continuer la saisie" : "Abandonner"));
    if (stays) {
      await waitFor(() => expect(save).toHaveFocus());
      expect(field).toHaveValue("nouveau@exemple.org");
      expect(router.state.location.pathname).toBe("/personnes/p1");
      expect(server.persons.has(created?.id ?? "")).toBe(true);
    } else {
      const name = await screen.findByRole("heading", { level: 1, name: /Martin/ });
      await waitFor(() => expect(name).toHaveFocus());
      expect(decodeURIComponent(router.state.location.pathname)).toBe(`/personnes/${created?.id}`);
    }
  });

  it("stays, guarded, after a refused delete; a delete that succeeds leaves without a question", async () => {
    const { user, router } = await openPerson();
    const field = await changedForm(user);
    const remove = async () => {
      await user.click(await button("Actions sur la personne"));
      await user.click(await screen.findByRole("menuitem", { name: "Supprimer définitivement…" }));
      await user.click(await button("Supprimer définitivement"));
    };
    server.fail("person_delete", { kind: "conflict", key: "person.has_linked_data" });
    await remove();
    const refusal = await screen.findByRole("alertdialog", { name: "Suppression impossible" });
    await user.click(within(refusal).getByRole("button", { name: "Fermer" }));
    expect(field).toHaveValue("nouveau@exemple.org");
    await user.click(within(screen.getByRole("main")).getByRole("link", { name: "Personnes" }));
    await discardDialog();
    await user.click(await button("Continuer la saisie"));
    await remove();
    await waitFor(() => expect(router.state.location.pathname).toBe("/personnes"));
    noDialog();
  });

  it("does not hold a page whose record was deleted elsewhere", async () => {
    const { user, router } = await openPerson();
    await changedForm(user);
    server.persons.delete("p1");
    await changed("person", "p1");
    await h1("Élément supprimé");
    await act(() => router.navigate({ to: "/societes" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/societes"));
    noDialog();
  });
});

describe("« Siège social »", () => {
  it("is added, edited and removed, apart from the other points", async () => {
    const { user } = await openCompany();
    await user.click(await button("Ajouter l’adresse du siège"));
    const street = await input("Adresse");
    expect(street).toHaveFocus();
    expect(screen.queryByRole("combobox", { name: /Libellé/ })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    await user.type(street, "12 rue des Lilas");
    await user.type(await input("Ville"), "Nantes{Enter}");
    await waitFor(() =>
      expect(points("c1")).toMatchObject([{ label: "Siège social", city: "Nantes", country: "FR", is_primary: true }]),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Modifier" })).toHaveFocus());
    expect(screen.getByText("Aucune coordonnée.")).toBeInTheDocument();

    await user.keyboard("{Enter}");
    await user.type(await input("Ville"), " Sud{Enter}");
    await waitFor(() => expect(points("c1")).toMatchObject([{ city: "Nantes Sud" }]));

    await user.click(await button("Supprimer"));
    expect(await screen.findByText("Adresse du siège supprimée")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Ajouter l’adresse du siège" })).toHaveFocus());
    await user.click(await button("Annuler"));
    expect(await screen.findByText("Nantes Sud")).toBeInTheDocument();
  });

  it("does not add a second one over one created elsewhere", async () => {
    const { user } = await openCompany();
    await user.click(await button("Ajouter l’adresse du siège"));
    await user.type(await input("Adresse"), "1 rue Neuve");
    server.change("c1", { contact_points: [HEAD] });
    await changed("contact_point", "h1");
    expect(await screen.findByText("Cet élément a été modifié entre-temps.")).toBeInTheDocument();
    await keepMine(user);
    await waitFor(() => expect(points("c1")).toMatchObject([{ id: "h1", address_line1: "1 rue Neuve" }]));
  });

  it("says so when another one, with the same values, took its place", async () => {
    server.change("c1", { contact_points: [HEAD] });
    const { user } = await openCompany();
    await user.click(await button("Modifier"));
    await user.type(await input("Ville"), " Sud");
    server.change("c1", { contact_points: [{ ...HEAD, id: "h2" }] });
    await changed("company", "c1");
    expect(await screen.findByText("Cet élément a été modifié entre-temps.")).toBeInTheDocument();
    await keepMine(user);
    await waitFor(() => expect(points("c1")).toMatchObject([{ id: "h2", city: "Nantes Sud" }]));
  });

  it("writes the whole address of the form over another one that took its place", async () => {
    server.change("c1", { contact_points: [HEAD] });
    const { user } = await openCompany();
    await user.click(await button("Modifier"));
    await user.type(await input("Ville"), " Sud");
    server.change("c1", {
      contact_points: [{ ...HEAD, id: "h2", address_line1: "3 quai Neuf", postal_code: "35000", city: "Rennes" }],
    });
    await changed("company", "c1");
    await keepMine(user);
    await waitFor(() =>
      expect(points("c1")).toMatchObject([
        { id: "h2", address_line1: "12 rue des Lilas", postal_code: "44000", city: "Nantes Sud" },
      ]),
    );
  });

  it("keeps the registered address when another one, stored before it, is labelled so", async () => {
    const paris = contactPoint("a1", { kind: "address", value: null, address_line1: "3 rue de Rivoli", city: "Paris" });
    server.change("c1", { contact_points: [paris, { ...HEAD, city: "Lyon" }] });
    const { user } = await openCompany();
    await user.click(await button(/^Modifier 3 rue de Rivoli/));
    await user.type(await screen.findByRole("combobox", { name: /Libellé/ }), "Siège social{Escape}");
    await user.click(await button("Enregistrer"));
    await waitFor(() => expect(order("c1")).toEqual(["h1", "a1"]));
    const block = within(screen.getByRole("group", { name: "Siège social" }));
    expect(block.getByText(/Lyon/)).toBeInTheDocument();
    expect(block.queryByText(/Paris/)).toBeNull();
  });

  it("takes in an address labelled so, and cancels back to the button that opened", async () => {
    server.change("c1", { contact_points: [{ ...HEAD, label: "Bureau" }] });
    const { user } = await openCompany();
    await user.click(await button("Ajouter l’adresse du siège"));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Ajouter l’adresse du siège" })).toHaveFocus());
    await user.click(await button(/^Modifier 12 rue/));
    const label = await screen.findByRole("combobox", { name: /Libellé/ });
    await user.clear(label);
    await user.type(label, "Siège social{Escape}");
    await user.click(await button("Enregistrer"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Modifier" })).toHaveFocus());
    expect(screen.getByText("Aucune coordonnée.")).toBeInTheDocument();
  });
});
