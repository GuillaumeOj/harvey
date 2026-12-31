import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { events } from "@/bindings";
import { flushAll, installFlushListeners, sessionCount } from "@/components/editor/autosave/registry";
import type { EditorDocument } from "@/components/editor/schema";
import { doc, texts } from "@/test/autosave";
import { affiliation, company, contactPoint, FakeContacts, person } from "@/test/contacts";
import { renderContactsApp, setUpContactsApp } from "@/test/contactsApp";
import { typeAtEnd } from "@/test/editor";

let server: FakeContacts;
let tearDown: () => Promise<void>;
let uninstall: (() => void) | undefined;

const IDENTITY = "contacts.person_identity_fields_enabled";

// The page loads the editor on demand: a loaded machine may need many seconds for the first import.
beforeAll(() => import("./NotesSection"), 30_000);

beforeEach(() => {
  server = new FakeContacts();
  server.settings[IDENTITY] = false;
  server.persons.set(
    "p1",
    person({
      civility: "madame",
      first_name: "Hélène",
      last_name: "Aubry",
      profession: "Gérante",
      birth_date: "1978-09-04",
      birth_place: "Nantes",
      nationality: "Française",
      notes: doc("Première note") as never,
    }),
  );
  server.companies.set(
    "c1",
    company({ name: "Atelier Aubry", siren: "732829320", contact_points: [], affiliations: [affiliation()] }),
  );
  tearDown = setUpContactsApp();
});

afterEach(async () => {
  vi.useRealTimers();
  uninstall?.();
  uninstall = undefined;
  await tearDown();
});

const input = (name: string) => screen.findByRole("textbox", { name });
// The first editor of the run takes 50 ms to mount, and 1.6 s on a loaded machine: more than the default second.
const editor = () => screen.findByRole("textbox", { name: "Notes" }, { timeout: 10_000 });
const heading = (name: string) => screen.findByRole("heading", { level: 1, name });
const patches = (cmd = "person_update") => server.of(cmd).map((args) => args.patch);
const changed = (entity: "person" | "company" | "contact_point", id: string) =>
  act(() => events.entityChanged.emit({ entity, ids: [id], source: "mcp" }));
const CONFLICT = "Cet élément a été modifié entre-temps.";
const storedNotes = (id = "p1") => texts((server.persons.get(id)?.notes ?? null) as unknown as EditorDocument | null);

describe("the frame", () => {
  it("shows a person: header, sections in order, the list's name in the window title", async () => {
    await renderContactsApp("/personnes/p1");
    await heading("Hélène Aubry");
    expect(screen.getByText("Madame · Gérante")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Identité",
      "Coordonnées",
      "Sociétés",
      "Fiche client",
      "Rôles dans les dossiers",
      "Notes",
    ]);
    expect(screen.getByText("Les rôles dans les dossiers apparaîtront ici.")).toBeInTheDocument();
    expect(document.title).toBe("Personnes · Harvey");
    expect(within(screen.getByRole("main")).getByRole("link", { name: "Personnes" })).toBeInTheDocument();
    expect(await editor()).toHaveTextContent("Première note");
  });

  it("shows a company, with the city of its head office only", async () => {
    server.change("c1", {
      contact_points: [contactPoint("a", { kind: "address", value: null, city: "Lyon", label: "Bureau" })],
    });
    await renderContactsApp("/societes/c1");
    await heading("Atelier Aubry");
    const header = within(screen.getByRole("heading", { level: 1 }).closest("header") as HTMLElement);
    expect(header.getByText("SARL")).toBeInTheDocument();
    server.change("c1", {
      contact_points: [contactPoint("a", { kind: "address", value: null, city: "Nantes", label: "Siège social" })],
    });
    await changed("company", "c1");
    expect(await header.findByText("SARL · Nantes")).toBeInTheDocument();
    expect(screen.queryByText("Rôles dans les dossiers")).not.toBeInTheDocument();
  });

  it("keeps the focus on the same heading from loading to loaded", async () => {
    const { router } = await renderContactsApp("/personnes");
    const release = server.hold("person_get");
    await act(() => router.navigate({ to: "/personnes/$id", params: { id: "p1" } }));
    const loading = await heading("Chargement de la fiche");
    await waitFor(() => expect(loading).toHaveFocus());
    expect(loading.closest("[aria-busy]")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("heading", { level: 2, name: "Coordonnées" })).toBeInTheDocument();
    act(release);
    expect(await heading("Hélène Aubry")).toBe(loading);
    expect(loading).toHaveFocus();
  });

  it("offers to try again after a failed read, and keeps the page after a failed refetch", async () => {
    server.fail("person_get", { kind: "internal" });
    const { user } = await renderContactsApp("/personnes/p1", { settled: true });
    await heading("Impossible d’afficher cette fiche");
    expect(screen.getByRole("alert")).toHaveTextContent("Une erreur inattendue est survenue.");
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    await waitFor(async () => expect(await heading("Hélène Aubry")).toHaveFocus());
    server.fail("person_get", { kind: "internal" });
    await changed("person", "p1");
    await waitFor(() => expect(server.of("person_get")).toHaveLength(3));
    await heading("Hélène Aubry");
  });

  it("moves the focus to the title when « Réessayer » fails again", async () => {
    server.fail("person_get", { kind: "internal" });
    const { user } = await renderContactsApp("/personnes/p1", { settled: true });
    await screen.findByRole("button", { name: "Réessayer" });
    // A read that takes a while, then fails: the button is gone while it runs.
    let refuse!: () => void;
    const held = new Promise((_, reject) => {
      refuse = () => reject({ kind: "internal" });
    });
    server.before("person_get", () => held);
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    await heading("Chargement de la fiche");
    act(() => refuse());
    await screen.findByRole("button", { name: "Réessayer" });
    await waitFor(async () => expect(await heading("Impossible d’afficher cette fiche")).toHaveFocus());
  });

  it("says that the database is unavailable, not that a save failed, when it cannot be read", async () => {
    server.fail("person_get", { kind: "storage" });
    await renderContactsApp("/personnes/p1", { settled: true });
    expect(await screen.findByRole("alert")).toHaveTextContent("La base de données est momentanément indisponible.");
  });

  it("moves the focus from « Réessayer » to the name when the page recovers by itself", async () => {
    server.fail("person_get", { kind: "internal" });
    await renderContactsApp("/personnes/p1", { settled: true });
    const retry = await screen.findByRole("button", { name: "Réessayer" });
    act(() => retry.focus());
    await changed("person", "p1");
    const name = await heading("Hélène Aubry");
    await waitFor(() => expect(name).toHaveFocus());
  });

  it.each([
    ["person", "/personnes/p1", "Nouvelle personne"],
    ["company", "/societes/c1", "Nouvelle société"],
  ] as const)("opens the creation of a %s with ⌘N, then the created record", async (_, path, title) => {
    const { router, user } = await renderContactsApp(path);
    await screen.findByRole("heading", { level: 2, name: "Identité" });
    await user.keyboard("{Meta>}n{/Meta}");
    await screen.findByRole("dialog", { name: title });
    await user.keyboard("Zola{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toMatch(/\/new/));
    const created = await screen.findByRole("heading", { level: 1, name: /Zola/ });
    await waitFor(() => expect(created).toHaveFocus());
  });
});

describe("the fields", () => {
  it("saves a text, says it, and the heading follows", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    const name = await input("Nom");
    expect(name).toBeRequired();
    await user.clear(name);
    await user.type(name, "Aubry-Morel");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Hélène Aubry");
    await heading("Hélène Aubry-Morel");
    expect(patches()).toEqual([{ last_name: "Aubry-Morel" }]);
    expect(name).toHaveFocus();
    expect(await screen.findByText("Enregistré")).toBeInTheDocument();
    expect(await screen.findByText("Nom : enregistré")).toBeInTheDocument();
  });

  it("refuses an empty name under it, `Échap` restores it", async () => {
    server.fail("person_update", { kind: "validation", field: "last_name", key: "person.last_name_required" });
    const { user } = await renderContactsApp("/personnes/p1");
    const name = await input("Nom");
    await user.clear(name);
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Saisissez le nom.");
    expect(name).toBeInvalid();
    expect(name).toHaveAccessibleDescription(/Saisissez le nom/);
    await user.keyboard("{Escape}");
    expect(name).toHaveValue("Aubry");
    expect(name).toBeValid();
  });

  it("saves the civility as it is chosen, « Non renseigné » included", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    const civility = await screen.findByRole("combobox", { name: "Civilité" });
    await user.click(civility);
    await user.click(await screen.findByRole("option", { name: "Monsieur" }));
    expect(await screen.findByText("Monsieur · Gérante")).toBeInTheDocument();
    await user.click(civility);
    await user.click(await screen.findByRole("option", { name: "Non renseigné" }));
    await waitFor(() => expect(server.persons.get("p1")?.civility).toBeNull());
    expect(patches()).toEqual([{ civility: "monsieur" }, { civility: "none" }]);
  });

  it("shows the empty text at rest and the example on focus", async () => {
    server.change("c1", { siren: null });
    const { user } = await renderContactsApp("/societes/c1");
    const siren = await input("SIREN");
    expect(siren).toHaveAttribute("placeholder", "Non renseigné");
    await user.click(siren);
    expect(siren).toHaveAttribute("placeholder", "123 456 789");
    await user.click(await input("Site web"));
    expect(siren).toHaveAttribute("placeholder", "Non renseigné");
  });

  it("saves the identifiers together, the wrong one marked and the others held", async () => {
    const { user } = await renderContactsApp("/societes/c1");
    const siret = await input("SIRET");
    expect(await input("SIREN")).toHaveValue("732\u00a0829\u00a0320");
    server.fail("company_update", { kind: "validation", field: "siren", key: "company.siren_invalid" });
    await user.type(siret, "73282932000074{Enter}");
    expect(await screen.findByText(/Ce SIREN n’est pas valide/)).toBeInTheDocument();
    expect(await input("SIREN")).toBeInvalid();
    expect(siret).toHaveAccessibleDescription(/Pas encore enregistré/);
    // The blur tries again; still refused.
    server.fail("company_update", { kind: "validation", field: "siren", key: "company.siren_invalid" });
    await user.clear(await input("SIREN"));
    await user.type(await input("SIREN"), "732829321{Enter}");
    await waitFor(() =>
      expect(patches("company_update").at(-1)).toEqual({ siren: "732829321", siret: "73282932000074" }),
    );
  });

  it("saves the website on blur only, with its scheme, then offers to open it", async () => {
    const { user } = await renderContactsApp("/societes/c1");
    const website = await input("Site web");
    expect(screen.queryByRole("link", { name: /Ouvrir le site/ })).not.toBeInTheDocument();
    await user.type(website, "aubry.exemple.fr");
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(patches("company_update")).toEqual([]);
    await user.tab();
    await user.click(await screen.findByRole("link", { name: /Ouvrir le site/ }));
    expect(patches("company_update")).toEqual([{ website: "https://aubry.exemple.fr" }]);
    expect(server.of("link_open")).toEqual([{ url: "https://aubry.exemple.fr" }]);
  });

  it("takes a proposed legal form at once, or a free one", async () => {
    const { user } = await renderContactsApp("/societes/c1");
    const form = await screen.findByRole("combobox", { name: "Forme juridique" });
    await user.clear(form);
    await user.type(form, "sas");
    await user.click(await screen.findByRole("option", { name: "SASU" }));
    await waitFor(() => expect(server.companies.get("c1")?.legal_form).toBe("SASU"));
    await user.clear(form);
    await user.type(form, "GIE");
    await user.tab();
    await waitFor(() => expect(server.companies.get("c1")?.legal_form).toBe("GIE"));
  });

  it("does not overwrite a value changed elsewhere, whether the save or the refetch finds out", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    const profession = await input("Profession");
    // The save finds out: stale, then the stored value has moved.
    server.change("p1", { profession: "Notaire" });
    await user.clear(profession);
    await user.type(profession, "Avocate{Enter}");
    expect(await screen.findByText(CONFLICT)).toBeInTheDocument();
    expect(profession).toHaveValue("Avocate");
    expect(server.persons.get("p1")?.profession).toBe("Notaire");
    await user.click(screen.getByRole("button", { name: "Enregistrer ma saisie" }));
    await waitFor(() => expect(server.persons.get("p1")?.profession).toBe("Avocate"));
    expect(screen.queryByText(CONFLICT)).not.toBeInTheDocument();

    // The refetch comes first.
    const first = await input("Prénom");
    await user.type(first, "x");
    server.change("p1", { first_name: "Marie", profession: "Juge" });
    await changed("person", "p1");
    await waitFor(() => expect(profession).toHaveValue("Juge"));
    await user.keyboard("{Enter}");
    expect(await screen.findByText(CONFLICT)).toBeInTheDocument();
    expect(server.persons.get("p1")?.first_name).toBe("Marie");
    expect(first).toHaveValue("Hélènex");
  });

  it("saves a pending text when the page is left, and on quit", async () => {
    uninstall = installFlushListeners();
    const { router, user } = await renderContactsApp("/personnes/p1");
    await user.type(await input("Prénom"), "a");
    await act(() => router.navigate({ to: "/societes" }));
    await waitFor(() => expect(server.persons.get("p1")?.first_name).toBe("Hélènea"));
    await act(() => router.navigate({ to: "/personnes/$id", params: { id: "p1" } }));
    await user.type(await input("Prénom"), "b");
    typeAtEnd(await editor(), " fin");
    await act(() => events.quitRequested.emit({ token: 7 }));
    await waitFor(() => expect(server.of("app_quit_ready")).toEqual([{ token: 7 }]));
    expect(server.persons.get("p1")?.first_name).toBe("Hélèneab");
    expect(storedNotes()).toEqual(["Première note fin"]);
  });
});

describe("the caret", () => {
  it("stays put after a save: the old value never shows again", async () => {
    await renderContactsApp("/personnes/p1");
    const field = (await input("Nom")) as HTMLTextAreaElement;
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "Auxbry" } });
    field.setSelectionRange(3, 3);
    await waitFor(() => expect(patches()).toEqual([{ last_name: "Auxbry" }]), { timeout: 3000 });
    await screen.findByRole("heading", { level: 1, name: "Hélène Auxbry" });
    expect(field.selectionStart).toBe(3);
  });
});

describe("the optional identity fields", () => {
  const VALUES = /1978|Nantes|Française/;
  const LABELS = ["Date de naissance", "Lieu de naissance", "Nationalité"];
  const HINT = /champs désactivés/;
  const absent = () => {
    for (const name of LABELS) expect(screen.queryByRole("textbox", { name })).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toMatch(VALUES);
  };

  it("are not in the DOM when off; a line leads to the setting", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    expect(await screen.findByText(HINT)).toBeInTheDocument();
    absent();
    await user.click(screen.getByRole("button", { name: "Activer dans Réglages › Général" }));
    expect(server.of("settings_window_open")).toEqual([{ section: "general" }]);
  });

  it.each(["loading", "unreadable"])("are absent, and the line too, while the setting is %s", async (state) => {
    const release = state === "loading" ? server.hold("main__settings_get") : undefined;
    // The first read is the sidebar's.
    server.before("main__settings_get", () => {
      if (state === "unreadable") throw { kind: "internal" };
      return new Promise(() => {});
    });
    if (state === "unreadable") server.fail("main__settings_get", { kind: "internal" });
    release?.();
    await renderContactsApp("/personnes/p1", { settled: true });
    await input("Nom");
    absent();
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
  });

  it("show when on; the birth date is saved on blur or `↩` only, never half typed", async () => {
    server.settings[IDENTITY] = true;
    const { user } = await renderContactsApp("/personnes/p1");
    const date = await input("Date de naissance");
    expect(date).toHaveValue("04/09/1978");
    expect(await input("Lieu de naissance")).toHaveValue("Nantes");
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
    await user.clear(date);
    await user.type(date, "05/09/19");
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Cette date n’existe pas");
    await flushAll();
    expect(patches()).toEqual([]);
    await user.type(date, "79");
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(patches()).toEqual([]);
    await user.tab();
    await waitFor(() => expect(patches()).toEqual([{ birth_date: "1979-09-05" }]));
    expect(date).toHaveValue("05/09/1979");
  });
});

describe("the notes", () => {
  it("and the fields save one after the other without a conflict, in both orders", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    const box = await editor();
    await user.type(await input("Profession"), "s{Enter}");
    await waitFor(() => expect(server.persons.get("p1")?.profession).toBe("Gérantes"));
    typeAtEnd(box, " A");
    await act(() => flushAll());
    expect(storedNotes()).toEqual(["Première note A"]);
    await user.type(await input("Profession"), "x{Enter}");
    await waitFor(() => expect(server.persons.get("p1")?.profession).toBe("Gérantesx"));
    expect(screen.queryByText(CONFLICT)).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /version/i })).not.toBeInTheDocument();
    expect(box).toHaveTextContent("Première note A");
  });

  it("open in focus mode under the record's name", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    await editor();
    await user.click(screen.getByRole("button", { name: "Mode concentration" }));
    const layer = await screen.findByRole("region", { name: "Mode concentration" });
    expect(within(layer).getByText("Hélène Aubry")).toBeInTheDocument();
    // Nothing around it is a containing block for its fixed layer.
    expect(layer.closest("[class*='@container']")).toBeNull();
  });
});

describe("a record deleted elsewhere", () => {
  const GONE = "Élément supprimé";

  it("says so, with a way back, for an unknown id", async () => {
    const { user, router } = await renderContactsApp("/societes/rien");
    const title = await heading(GONE);
    expect(title).toHaveFocus();
    expect(document.title).toBe("Sociétés · Harvey");
    expect(screen.queryByRole("button", { name: "Copier ma version" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Retour aux sociétés" }));
    expect(router.state.location.pathname).toBe("/societes");
  });

  it.each(["closed", "left"])(
    "keeps the unsaved notes copyable until the notice is %s, then a quit is free",
    async (how) => {
      uninstall = installFlushListeners();
      const { user, router } = await renderContactsApp("/personnes/p1");
      typeAtEnd(await editor(), " perdue");
      server.persons.delete("p1");
      await changed("person", "p1");
      const title = await heading(GONE);
      await waitFor(() => expect(title).toHaveFocus());
      const write = vi.spyOn(navigator.clipboard, "writeText");
      await user.click(await screen.findByRole("button", { name: "Copier ma version" }));
      await waitFor(() => expect(write).toHaveBeenCalledWith("Première note perdue"));
      expect(sessionCount()).toBe(1);
      if (how === "closed") {
        await user.click(screen.getByRole("button", { name: "Fermer la notice" }));
        expect(title).toHaveFocus();
      } else await act(() => router.navigate({ to: "/personnes" }));
      await waitFor(() => expect(sessionCount()).toBe(0));
      const saves = server.of("person_update").length;
      await act(() => events.quitRequested.emit({ token: 3 }));
      await waitFor(() => expect(server.of("app_quit_ready")).toEqual([{ token: 3 }]));
      expect(server.of("person_update")).toHaveLength(saves);
      await act(() => router.navigate({ to: "/personnes/$id", params: { id: "p1" } }));
      await heading(GONE);
      expect(screen.queryByRole("button", { name: "Copier ma version" })).not.toBeInTheDocument();
    },
  );

  it("stays while the record is read again", async () => {
    await renderContactsApp("/personnes/rien");
    const title = await heading(GONE);
    const release = server.hold("person_get");
    await changed("person", "p1");
    await waitFor(() => expect(server.of("person_get")).toHaveLength(2));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(title).toBeInTheDocument();
    release();
  });

  it("is found out by a save, without an event", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    await user.type(await input("Profession"), "s");
    server.persons.delete("p1");
    await user.keyboard("{Enter}");
    await heading(GONE);
  });
});

describe("archive and restore", () => {
  const actions = () => screen.findByRole("button", { name: "Actions sur la personne" });
  const choose = async (user: Awaited<ReturnType<typeof renderContactsApp>>["user"], name: string) => {
    await user.click(await actions());
    await user.click(await screen.findByRole("menuitem", { name }));
  };

  it("archives at once, with « Annuler »", async () => {
    const { user } = await renderContactsApp("/personnes/p1");
    await choose(user, "Archiver");
    expect(await screen.findByText(/Personne archivée le 30\/12\/2026/)).toBeInTheDocument();
    expect(screen.getByText("Archivée")).toBeInTheDocument();
    expect(await actions()).toHaveFocus();
    expect(await input("Nom")).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect((await screen.findAllByText("Archivage annulé"))[0]).toBeInTheDocument();
    expect(screen.queryByText("Archivée")).not.toBeInTheDocument();
  });

  it("restores from the banner to the name, from the menu to the button", async () => {
    server.change("p1", { archived_at: "2026-03-12T10:00:00.000Z" });
    const { user } = await renderContactsApp("/personnes/p1");
    await user.click(await screen.findByRole("button", { name: "Restaurer" }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    expect(screen.getAllByText("Personne restaurée")[0]).toBeInTheDocument();
    await choose(user, "Archiver");
    await screen.findByText("Archivée");
    await choose(user, "Restaurer");
    await waitFor(() => expect(screen.queryByText("Archivée")).not.toBeInTheDocument());
    expect(await actions()).toHaveFocus();
  });

  it("says why an archive or a restore failed", async () => {
    server.fail("person_archive");
    const { user } = await renderContactsApp("/personnes/p1");
    await choose(user, "Archiver");
    expect((await screen.findAllByText(/L’enregistrement a échoué/))[0]).toBeInTheDocument();
    expect(screen.queryByText("Archivée")).not.toBeInTheDocument();
  });

  it("deletes after a confirmation, back to the list", async () => {
    const { router, user } = await renderContactsApp("/personnes/p1");
    await choose(user, "Supprimer définitivement…");
    const dialog = await screen.findByRole("alertdialog", { name: /Supprimer cette personne/ });
    expect(dialog).toHaveTextContent("Hélène Aubry");
    expect(within(dialog).getByRole("button", { name: "Annuler" })).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(async () => expect(await actions()).toHaveFocus());
    await choose(user, "Supprimer définitivement…");
    await user.click(await screen.findByRole("button", { name: "Supprimer définitivement" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/personnes"));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Personnes" })).toHaveFocus());
    expect(screen.getAllByText("Personne supprimée")[0]).toBeInTheDocument();
    expect(screen.queryByText("Élément supprimé")).not.toBeInTheDocument();
    // The « Annuler » of an archive does not bring back a deleted record.
    expect(server.persons.has("p1")).toBe(false);
  });

  it("offers to archive instead when the record is linked", async () => {
    server.fail("person_delete", { kind: "conflict", key: "person.has_linked_data" });
    const { user } = await renderContactsApp("/personnes/p1");
    await choose(user, "Supprimer définitivement…");
    await user.click(await screen.findByRole("button", { name: "Supprimer définitivement" }));
    const refusal = await screen.findByRole("alertdialog", { name: "Suppression impossible" });
    await waitFor(() => expect(within(refusal).getByRole("button", { name: "Fermer" })).toHaveFocus());
    await user.click(within(refusal).getByRole("button", { name: "Archiver à la place" }));
    expect(await screen.findByText("Archivée")).toBeInTheDocument();
    await waitFor(async () => expect(await actions()).toHaveFocus());
  });

  it("only closes the refusal of an archived record", async () => {
    server.change("p1", { archived_at: "2026-03-12T10:00:00.000Z" });
    server.fail("person_delete", { kind: "conflict", key: "person.has_linked_data" });
    const { user } = await renderContactsApp("/personnes/p1");
    await choose(user, "Supprimer définitivement…");
    await user.click(await screen.findByRole("button", { name: "Supprimer définitivement" }));
    const refusal = await screen.findByRole("alertdialog", { name: "Suppression impossible" });
    expect(refusal).toHaveTextContent("Elle est déjà archivée");
    expect(within(refusal).getAllByRole("button")).toHaveLength(1);
    await user.click(within(refusal).getByRole("button", { name: "Fermer" }));
    await waitFor(async () => expect(await actions()).toHaveFocus());
  });
});

it("follows the changes of a person, a company and a contact point", async () => {
  await renderContactsApp("/personnes/p1");
  await heading("Hélène Aubry");
  server.change("p1", { first_name: "Marie" });
  await changed("person", "p1");
  await heading("Marie Aubry");
  server.change("p1", { first_name: "Anne" });
  await changed("contact_point", "x");
  await heading("Anne Aubry");
  server.change("p1", { first_name: "Zoé" });
  await changed("company", "c1");
  await heading("Zoé Aubry");
});
