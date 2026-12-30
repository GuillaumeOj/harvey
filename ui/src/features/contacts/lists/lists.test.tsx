import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppRouter } from "@/app/routes";
import { resetToasts } from "@/components/ui-kit/toast/store";
import { events } from "@/lib/ipc";
import { createQueryClient } from "@/lib/query/client";
import { useEntityChangedInvalidation } from "@/lib/query/entityEvents";
import { MAIN_SETTINGS_COMMANDS, SettingsCommandsProvider } from "@/lib/settings";
import { affiliation, company, contactPoint, FakeContacts, person } from "@/test/contacts";
import { teardownTauriMocks } from "@/test/tauri";
import { registerContactModals } from "../create/register";
import { resetListViewState } from "../listViewState";

let server: FakeContacts;
/** Removing the modals closes the one a test left open: the host outlives the render. */
let unregister: () => void;

/** jsdom has no layout: the grid gets a 600 px viewport and `width` px. */
let width = 1200;

beforeEach(() => {
  width = 1200;
  window.innerWidth = 1200;
  server = new FakeContacts();
  unregister = registerContactModals();
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.getAttribute("role") === "grid" ? 600 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.getAttribute("role") === "grid" ? width : 0;
  });
});

afterEach(async () => {
  unregister();
  resetListViewState();
  resetToasts();
  await teardownTauriMocks();
  vi.restoreAllMocks();
});

function Invalidation() {
  useEntityChangedInvalidation();
  return null;
}

async function renderApp(path: "/personnes" | "/societes") {
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false, networkMode: "always" }, mutations: { networkMode: "always" } });
  const router = createAppRouter(client, createMemoryHistory({ initialEntries: [path] }));
  render(
    <QueryClientProvider client={client}>
      <SettingsCommandsProvider commands={MAIN_SETTINGS_COMMANDS}>
        <Invalidation />
        <RouterProvider router={router} />
      </SettingsCommandsProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { level: 1 });
  return { client, router, user: userEvent.setup() };
}

/** The refetch of everything once `entity_changed` is listened to is done, so a queued failure is not its. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 200));
const heading = () => screen.getByRole("heading", { level: 1 });
const grid = () => screen.getByRole("grid");
const bodyRows = () => within(grid()).queryAllByRole("row").slice(1);
/** The first cell of every row shown, in order. */
const names = () => bodyRows().map((row) => row.querySelector('[data-column-id="name"]')?.textContent ?? "(no name)");
const expectNames = (...expected: string[]) => waitFor(() => expect(names()).toEqual(expected));
const header = (name: string) => within(grid()).getByRole("button", { name });
const search = () => screen.getByRole("textbox", { name: "Rechercher dans la liste" });
const archivedSwitch = () => screen.getByRole("switch", { name: "Afficher les archivés" });
const press = (key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key, metaKey: true, ...init });
  });

function seedPersons() {
  const points = (email: string, phone: string) => [
    contactPoint("e", { value: email, is_primary: true }),
    contactPoint("t", { kind: "phone", value: phone }),
  ];
  const at = (name: string) => [affiliation({ company: { id: "c", display_name: name, archived: false } })];
  server.persons.set(
    "p1",
    person({
      id: "p1",
      last_name: "Aubry",
      first_name: "Hélène",
      profession: "Gérante",
      contact_points: points("z@exemple.fr", "02"),
      affiliations: at("Benali Conseil"),
    }),
  );
  server.persons.set(
    "p2",
    person({
      id: "p2",
      last_name: "Benali",
      first_name: "Karim",
      profession: "Architecte",
      contact_points: points("a@exemple.fr", "03"),
      affiliations: at("Zed"),
    }),
  );
  server.persons.set(
    "p3",
    person({
      id: "p3",
      last_name: "Castel",
      first_name: null,
      profession: "Notaire",
      contact_points: points("m@exemple.fr", "01"),
      affiliations: at("Atelier"),
    }),
  );
  server.persons.set("p4", person({ id: "p4", last_name: "Delorme", first_name: null }));
  server.persons.set(
    "old",
    person({ id: "old", last_name: "Ancien", first_name: null, archived_at: "2026-01-01T00:00:00.000Z" }),
  );
}

function seedCompanies() {
  const address = (city: string) => [contactPoint("a", { kind: "address", value: null, city })];
  const of = (name: string) => [affiliation({ person: { id: "p", display_name: name, archived: false } })];
  server.companies.set(
    "c1",
    company({
      id: "c1",
      name: "Atelier",
      legal_form: "SAS",
      siren: "732829320",
      contact_points: address("Nantes"),
      affiliations: of("Zoé"),
    }),
  );
  server.companies.set(
    "c2",
    company({
      id: "c2",
      name: "Benali",
      legal_form: "SARL",
      siren: "552081317",
      contact_points: address("Paris"),
      affiliations: of("Anne"),
    }),
  );
  server.companies.set("c3", company({ id: "c3", name: "Cormier", legal_form: null }));
  server.companies.set(
    "c4",
    company({ id: "c4", name: "Dormant", legal_form: "SCI", archived_at: "2026-01-01T00:00:00.000Z" }),
  );
}

describe("Personnes", () => {
  beforeEach(seedPersons);

  it("shows the live persons sorted by name, the title and the count", async () => {
    await renderApp("/personnes");
    await expectNames("Aubry Hélène", "Benali Karim", "Castel", "Delorme");
    expect(document.title).toBe("Personnes · Harvey");
    expect(screen.getByText("4 personnes")).toBeInTheDocument();
    expect(within(bodyRows()[3] as HTMLElement).getAllByText("Non renseigné")).toHaveLength(4);
  });

  it.each([
    ["Nom", ["Delorme", "Castel", "Benali Karim", "Aubry Hélène"]],
    ["Profession", ["Benali Karim", "Aubry Hélène", "Castel", "Delorme"]],
    ["Courriel", ["Benali Karim", "Castel", "Aubry Hélène", "Delorme"]],
    ["Téléphone", ["Castel", "Aubry Hélène", "Benali Karim", "Delorme"]],
    ["Sociétés", ["Castel", "Aubry Hélène", "Benali Karim", "Delorme"]],
  ])("sorts by « %s », empty values last", async (column, expected) => {
    const { user } = await renderApp("/personnes");
    await expectNames("Aubry Hélène", "Benali Karim", "Castel", "Delorme");
    await user.click(header(column));
    await expectNames(...expected);
  });

  it("stores the sort and finds it again", async () => {
    server.settings["ui.table_sorts"] = { "contacts.persons": { column: "email", direction: "desc" } };
    const { user } = await renderApp("/personnes");
    await expectNames("Aubry Hélène", "Castel", "Benali Karim", "Delorme");
    await user.click(header("Profession"));
    await waitFor(() =>
      expect(server.settings["ui.table_sorts"]).toMatchObject({
        "contacts.persons": { column: "profession", direction: "asc" },
      }),
    );
  });

  it("searches on the server after 250 ms, keeping the rows meanwhile, alone and with the archived switch", async () => {
    const { user } = await renderApp("/personnes");
    await expectNames("Aubry Hélène", "Benali Karim", "Castel", "Delorme");
    const release = server.hold("person_list");
    await user.type(search(), "en");
    await waitFor(() => expect(server.of("person_list").at(-1)).toMatchObject({ filter: { query: "en" } }));
    expect(names()).toHaveLength(4);
    act(release);
    await expectNames("Benali Karim");
    expect(screen.getByText("1 sur 4 personnes")).toBeInTheDocument();
    await user.click(archivedSwitch());
    await expectNames("Ancien", "Benali Karim");
    await user.click(screen.getByRole("button", { name: "Effacer la recherche" }));
    await expectNames("Ancien", "Aubry Hélène", "Benali Karim", "Castel", "Delorme");
  });

  it("finds its search and switch again after a visit to a record", async () => {
    const { router, user } = await renderApp("/personnes");
    await expectNames("Aubry Hélène", "Benali Karim", "Castel", "Delorme");
    await user.click(archivedSwitch());
    await user.type(search(), "en");
    await expectNames("Ancien", "Benali Karim");
    await act(() => router.navigate({ to: "/temps" }));
    await act(() => router.navigate({ to: "/personnes" }));
    await expectNames("Ancien", "Benali Karim");
    expect(search()).toHaveValue("en");
    expect(archivedSwitch()).toBeChecked();
  });

  it("moves with ⌘F, ↓ and the arrows, and opens with ↩ on the new page's heading", async () => {
    const { router, user } = await renderApp("/personnes");
    await expectNames("Aubry Hélène", "Benali Karim", "Castel", "Delorme");
    press("f");
    expect(search()).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(bodyRows()[0]).toHaveFocus();
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/personnes/p2"));
    await waitFor(() => expect(heading()).toHaveFocus());
  });

  it("refreshes on entity_changed and keeps the focus at the same position when its row goes", async () => {
    const { user } = await renderApp("/personnes");
    await expectNames("Aubry Hélène", "Benali Karim", "Castel", "Delorme");
    press("f");
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(bodyRows()[1]).toHaveFocus();
    server.persons.delete("p2");
    await act(() => events.entityChanged.emit({ entity: "person", ids: ["p2"], source: "mcp" }));
    await expectNames("Aubry Hélène", "Castel", "Delorme");
    await waitFor(() => expect(bodyRows()[1]).toHaveFocus());
  });

  it("loads more than 500 rows in full", async () => {
    server.persons.clear();
    for (let i = 0; i < 1201; i += 1) server.persons.set(`p${i}`, person({ id: `p${i}` }));
    await renderApp("/personnes");
    await waitFor(() => expect(grid()).toHaveAttribute("aria-rowcount", "1202"));
    expect(screen.getByText(/^1.201 personnes$/)).toBeInTheDocument();
    expect(bodyRows().length).toBeLessThan(100);
  });

  it("shows the error state when one page fails, then retries", async () => {
    server.persons.clear();
    for (let i = 0; i < 700; i += 1) server.persons.set(`p${i}`, person({ id: `p${i}` }));
    // The second page fails, whichever call asks for it.
    let broken = true;
    for (let i = 0; i < 20; i += 1) {
      server.before("person_list", ({ filter }) => {
        if (broken && (filter as { offset?: number }).offset === 500) throw { kind: "storage" };
      });
    }
    const { user } = await renderApp("/personnes");
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de charger la liste");
    expect(bodyRows()).toHaveLength(0);
    broken = false;
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(grid()).toHaveAttribute("aria-rowcount", "701"));
  });

  it("leaves the focus where a click put it when the rows change", async () => {
    const { user } = await renderApp("/personnes");
    await expectNames("Aubry Hélène", "Benali Karim", "Castel", "Delorme");
    press("f");
    await user.keyboard("{ArrowDown}");
    await user.click(document.body);
    expect(document.body).toHaveFocus();
    server.persons.delete("p2");
    await act(() => events.entityChanged.emit({ entity: "person", ids: ["p2"], source: "mcp" }));
    await expectNames("Aubry Hélène", "Castel", "Delorme");
    expect(document.body).toHaveFocus();
  });

  it("waits, not « Aucun élément », when a search without result is cleared after the list left the cache", async () => {
    const { client, user } = await renderApp("/personnes");
    await expectNames("Aubry Hélène", "Benali Karim", "Castel", "Delorme");
    await user.type(search(), "zzz");
    expect(await screen.findByRole("button", { name: "Effacer la recherche" })).toBeInTheDocument();
    await expectNames();
    client.removeQueries({
      predicate: (query) => {
        const key = JSON.stringify(query.queryKey);
        return key.includes('"query":""') && !key.includes('"limit"');
      },
    });
    const release = server.hold("person_list");
    await user.clear(search());
    await waitFor(() => expect(screen.queryByText("Aucun résultat")).not.toBeInTheDocument());
    await waitFor(() => expect(grid()).toHaveAttribute("aria-busy", "true"));
    expect(screen.queryByText("Aucun élément")).not.toBeInTheDocument();
    act(release);
    await expectNames("Aubry Hélène", "Benali Karim", "Castel", "Delorme");
  });

  it("offers one creation button on an empty list", async () => {
    server.persons.clear();
    const { user } = await renderApp("/personnes");
    expect(await screen.findByRole("heading", { name: "Aucune personne pour le moment" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Nouvelle personne" }));
    expect(await screen.findByRole("dialog", { name: "Nouvelle personne" })).toBeInTheDocument();
  });

  it("says when every record is archived", async () => {
    for (const id of ["p1", "p2", "p3", "p4"]) server.persons.delete(id);
    await renderApp("/personnes");
    expect(await screen.findByText("Aucun élément actif")).toBeInTheDocument();
  });

  it("names every company of a cell that shows one", async () => {
    server.persons.set(
      "p1",
      person({
        affiliations: ["Alpha", "Beta", "Gamma"].map((name, i) =>
          affiliation({ id: `a${i}`, company: { id: name, display_name: name, archived: false } }),
        ),
      }),
    );
    await renderApp("/personnes");
    expect(await screen.findByText("Alpha, Beta, Gamma")).toHaveClass("sr-only");
    expect(screen.getByText(", +2")).toBeInTheDocument();
  });

  it("drops columns as the table narrows", async () => {
    width = 600;
    await renderApp("/personnes");
    await expectNames("Aubry Hélène", "Benali Karim", "Castel", "Delorme");
    const columns = within(grid())
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent);
    expect(columns).toEqual(["Nom", "Téléphone", "Sociétés"]);
  });
});

describe("Sociétés", () => {
  beforeEach(seedCompanies);

  const chooseForm = async (user: ReturnType<typeof userEvent.setup>, form: string) => {
    await user.click(screen.getByRole("button", { name: /^Filtrer/ }));
    await user.click(await screen.findByRole("checkbox", { name: form }));
    await user.keyboard("{Escape}");
  };

  it("shows the columns with grouped SIREN", async () => {
    await renderApp("/societes");
    await expectNames("Atelier", "Benali", "Cormier");
    expect(document.title).toBe("Sociétés · Harvey");
    expect(screen.getByText("732 829 320", { normalizer: (text) => text.replace(/\s/g, " ") })).toBeInTheDocument();
    expect(screen.getByText("Nantes")).toBeInTheDocument();
    expect(screen.getByText("3 sociétés")).toBeInTheDocument();
  });

  it.each([
    ["Forme juridique", ["Benali", "Atelier", "Cormier"]],
    ["SIREN", ["Benali", "Atelier", "Cormier"]],
    ["Ville", ["Atelier", "Benali", "Cormier"]],
    ["Personnes rattachées", ["Benali", "Atelier", "Cormier"]],
  ])("sorts by « %s »", async (column, expected) => {
    const { user } = await renderApp("/societes");
    await expectNames("Atelier", "Benali", "Cormier");
    await user.click(header(column));
    await expectNames(...expected);
  });

  it("sorts by « Nom » both ways", async () => {
    const { user } = await renderApp("/societes");
    await expectNames("Atelier", "Benali", "Cormier");
    await user.click(header("Nom"));
    await expectNames("Cormier", "Benali", "Atelier");
  });

  it("filters by legal form, search and archived switch, alone and combined", async () => {
    const { user } = await renderApp("/societes");
    await expectNames("Atelier", "Benali", "Cormier");

    await chooseForm(user, "SARL");
    await expectNames("Benali");
    await chooseForm(user, "SAS");
    await expectNames("Atelier", "Benali");

    await user.type(search(), "tel");
    await expectNames("Atelier");
    await user.click(archivedSwitch());
    await expectNames("Atelier");
    await waitFor(() =>
      expect(server.of("company_list").at(-1)).toMatchObject({
        filter: { query: "tel", archived: "include", legal_forms: ["SARL", "SAS"] },
      }),
    );
    await user.click(screen.getByRole("button", { name: "Retirer le filtre Forme juridique" }));
    await user.click(screen.getByRole("button", { name: "Effacer la recherche" }));
    await expectNames("Atelier", "Benali", "Cormier", "Dormant");
  });

  it("waits for the answer, not every company, when reopened on a search", async () => {
    const { client, router, user } = await renderApp("/societes");
    await expectNames("Atelier", "Benali", "Cormier");
    await user.type(search(), "ben");
    await expectNames("Benali");
    await act(() => router.navigate({ to: "/temps" }));
    client.removeQueries({ predicate: (query) => JSON.stringify(query.queryKey).includes('"query":"ben"') });
    const release = server.hold("company_list");
    await act(() => router.navigate({ to: "/societes" }));
    expect(grid()).toHaveAttribute("aria-busy", "true");
    expect(names()).toEqual([]);
    act(release);
    await expectNames("Benali");
  });

  it("keeps a creation button under a search once no record is left", async () => {
    const { router, user } = await renderApp("/societes");
    await expectNames("Atelier", "Benali", "Cormier");
    await user.type(search(), "ben");
    await expectNames("Benali");
    await act(() => router.navigate({ to: "/temps" }));
    server.companies.clear();
    await act(() => events.entityChanged.emit({ entity: "company", ids: ["c2"], source: "mcp" }));
    await act(() => router.navigate({ to: "/societes" }));
    await expectNames();
    await waitFor(() => expect(grid()).not.toHaveAttribute("aria-busy"));
    expect(await screen.findByRole("button", { name: "Nouvelle société" })).toBeInTheDocument();
  });

  it("has no « Filtrer » button without a legal form", async () => {
    server.companies.clear();
    server.companies.set("c3", company({ id: "c3", name: "Cormier", legal_form: null }));
    await renderApp("/societes");
    await expectNames("Cormier");
    expect(screen.queryByRole("button", { name: /^Filtrer/ })).not.toBeInTheDocument();
  });

  it("shows the error state when a search fails", async () => {
    const { user } = await renderApp("/societes");
    await expectNames("Atelier", "Benali", "Cormier");
    await settled();
    server.fail("company_list");
    await user.type(search(), "a");
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de charger la liste");
  });

  it("renders 3 000 rows virtualised", async () => {
    server.companies.clear();
    for (let i = 0; i < 3000; i += 1) server.companies.set(`c${i}`, company({ id: `c${i}` }));
    await renderApp("/societes");
    await waitFor(() => expect(grid()).toHaveAttribute("aria-rowcount", "3001"), { timeout: 5000 });
    expect(bodyRows().length).toBeLessThan(100);
  });
});
