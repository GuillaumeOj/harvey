import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { events } from "@/lib/ipc";
import { clientRecord, STATUSES, tag } from "@/test/clients";
import { FakeApp, refValue, setUpClientsApp } from "@/test/clientsApp";
import { renderContactsApp, stubGridViewport } from "@/test/contactsApp";

type User = ReturnType<typeof userEvent.setup>;

let app: FakeApp;
let tearDown: () => Promise<void>;
let width = 1200;

beforeEach(() => {
  width = 1200;
  app = new FakeApp();
  tearDown = setUpClientsApp();
  stubGridViewport(() => width);
});

afterEach(async () => {
  await tearDown();
  vi.restoreAllMocks();
});

const area = (id: string, label: string) => ({ id, label, color: "indigo" as const, semantic: null, active: true });
const FAMILY = area("family", "Famille");
const BUSINESS = area("business", "Affaires");
const ARCHIVED = "2026-01-01T00:00:00.000Z";
const active = { ...tag("new"), id: "active", label: "Actif", semantic: null };

/** A record whose contact and row read `name`. */
function add(id: string, name: string, fields: Parameters<typeof clientRecord>[0] = {}, last: string | null = null) {
  const kind = fields.contact?.kind ?? "person";
  app.clients.add(
    clientRecord({ id, ...fields, contact: { kind, id: `c-${id}`, display_name: name, archived_at: null } }),
  );
  app.clients.rows.set(id, { last_activity: last });
}
const COMPANY = { kind: "company", id: "", display_name: "", archived_at: null } as const;

function seedProspects() {
  add("a", "Aubry Hélène", { prospect_status: tag("met"), expected_area: FAMILY }, "2026-12-01");
  add("b", "Benali Conseil", { prospect_status: tag("new"), expected_area: BUSINESS, contact: COMPANY }, "2026-12-20");
  add("c", "Castel Zoé", { prospect_status: tag("lost") });
  add("old", "Ancien Paul", { prospect_status: tag("new"), archived_at: ARCHIVED });
}

const grid = () => screen.getByRole("grid");
const bodyRows = () => within(grid()).queryAllByRole("row").slice(1);
const names = () => bodyRows().map((row) => row.querySelector('[data-column-id="name"]')?.textContent ?? "(no name)");
const expectNames = (...expected: string[]) => waitFor(() => expect(names()).toEqual(expected));
const header = (name: string) => within(grid()).getByRole("button", { name });
const search = () => screen.getByRole("textbox", { name: "Rechercher dans la liste" });
const archivedSwitch = () => screen.getByRole("switch", { name: "Afficher les archivés" });
const press = (key: string) =>
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key, metaKey: true });
  });
const openFilters = (user: User) => user.click(screen.getByRole("button", { name: /^Filtre/ }));

describe("Prospects", () => {
  beforeEach(seedProspects);

  it("shows the live prospects by name, with the five columns, the title and the count", async () => {
    await renderContactsApp("/prospects");
    await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
    expect(document.title).toBe("Prospects · Harvey");
    expect(screen.getByText("3 prospects")).toBeInTheDocument();
    expect(
      within(grid())
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Nom", "Personne/Société", "Statut", "Domaine", "Dernière activité"]);
    const [aubry, benali, castel] = bodyRows() as [HTMLElement, HTMLElement, HTMLElement];
    expect(within(aubry).getByText("Personne")).toBeInTheDocument();
    expect(within(aubry).getByText("met")).toBeInTheDocument();
    expect(within(aubry).getByText("Famille")).toBeInTheDocument();
    expect(within(benali).getByText("Société")).toBeInTheDocument();
    expect(within(benali).getByText(/20.*2026/)).toBeInTheDocument();
    expect(within(castel).getByText("Non renseigné")).toBeInTheDocument();
    expect(within(castel).getByText("Aucune activité")).toBeInTheDocument();
    expect(
      (await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } }))
        .violations,
    ).toEqual([]);
  });

  it.each([
    ["Nom", ["Castel Zoé", "Benali Conseil", "Aubry Hélène"]],
    ["Personne/Société", ["Aubry Hélène", "Castel Zoé", "Benali Conseil"]],
    ["Statut", ["Benali Conseil", "Aubry Hélène", "Castel Zoé"]],
    ["Domaine", ["Benali Conseil", "Aubry Hélène", "Castel Zoé"]],
    ["Dernière activité", ["Aubry Hélène", "Benali Conseil", "Castel Zoé"]],
  ])("sorts by « %s », the status in the order of its list, empty values last", async (column, expected) => {
    const { user } = await renderContactsApp("/prospects");
    await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
    await user.click(header(column));
    await expectNames(...expected);
  });

  it("drops the columns one by one in a narrow window", async () => {
    width = 640;
    await renderContactsApp("/prospects");
    await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
    expect(
      within(grid())
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Nom", "Statut", "Domaine"]);
  });

  it("filters by status and area on the server: active values and those still in use, never « converted »", async () => {
    app.contacts.refs.prospect_status = [
      ...STATUSES.filter((s) => s.id !== "old"),
      { ...(STATUSES.find((s) => s.id === "old") as (typeof STATUSES)[number]), in_use: true },
    ];
    const { user } = await renderContactsApp("/prospects");
    await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
    await openFilters(user);
    const options = screen.getAllByRole("checkbox").map((box) => (box as HTMLButtonElement).labels?.[0]?.textContent);
    expect(options).toEqual([
      "new",
      "met",
      "lost",
      "dropped",
      "old · désactivé",
      "Famille",
      "Affaires",
      "Fiscal · désactivé",
    ]);
    await user.click(screen.getByRole("checkbox", { name: "met" }));
    await user.click(screen.getByRole("checkbox", { name: "new" }));
    await expectNames("Aubry Hélène", "Benali Conseil");
    await user.click(screen.getByRole("checkbox", { name: "Affaires" }));
    await expectNames("Benali Conseil");
    expect(app.clients.of("client_list").at(-1)).toMatchObject({
      filter: { stage: "prospect", status_ids: ["met", "new"], expected_area_ids: ["business"] },
    });
    expect(screen.getByText("1 sur 3 prospects")).toBeInTheDocument();
  });

  it("names a chosen value deleted from its list, never by its id", async () => {
    const { user } = await renderContactsApp("/prospects");
    await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
    await openFilters(user);
    await user.click(screen.getByRole("checkbox", { name: "Affaires" }));
    await expectNames("Benali Conseil");
    expect(screen.getByRole("group", { name: /^Domaine\s*: Affaires$/ })).toBeInTheDocument();
    app.contacts.refs.practice_area = app.contacts.refs.practice_area?.filter((area) => area.id !== "business") ?? [];
    await act(() => events.entityChanged.emit({ entity: "ref_value", ids: ["business"], source: "app" }));
    expect(await screen.findByRole("group", { name: /^Domaine\s*: Élément supprimé$/ })).toBeInTheDocument();
    // It can still be taken back in the popover.
    expect(screen.getByRole("checkbox", { name: "Élément supprimé" })).toBeChecked();
  });

  it("shows the archived ones, searches with ⌘F, and finds both again after a visit to a page", async () => {
    const { router, user } = await renderContactsApp("/prospects");
    await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
    await user.click(archivedSwitch());
    await expectNames("Ancien Paul", "Aubry Hélène", "Benali Conseil", "Castel Zoé");
    press("f");
    expect(search()).toHaveFocus();
    await user.keyboard("an");
    await expectNames("Ancien Paul");
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/clients/old"));
    await act(() => router.navigate({ to: "/prospects" }));
    await expectNames("Ancien Paul");
    expect(search()).toHaveValue("an");
    expect(archivedSwitch()).toBeChecked();
  });

  it("opens « Nouveau prospect » with ⌘N", async () => {
    await renderContactsApp("/prospects");
    await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
    press("n");
    expect(await screen.findByRole("dialog", { name: "Nouveau prospect" })).toBeInTheDocument();
  });

  it("loads more than 500 rows in full", async () => {
    app.clients.records.clear();
    for (let i = 0; i < 1201; i += 1) add(`k${i}`, `Nom ${i}`);
    await renderContactsApp("/prospects");
    await waitFor(() => expect(grid()).toHaveAttribute("aria-rowcount", "1202"));
    expect(screen.getByText(/^1.201 prospects$/)).toBeInTheDocument();
    expect(bodyRows().length).toBeLessThan(100);
  });

  it("refreshes on entity_changed", async () => {
    await renderContactsApp("/prospects");
    await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
    app.clients.records.delete("b");
    await act(() => events.entityChanged.emit({ entity: "client", ids: ["b"], source: "mcp" }));
    await expectNames("Aubry Hélène", "Castel Zoé");
  });

  it("shows the error with « Réessayer » when a read fails", async () => {
    for (let i = 0; i < 2; i += 1) app.clients.fail("client_list");
    const { user } = await renderContactsApp("/prospects");
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de charger la liste");
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
  });

  it("clears a search without a result, and shows the archived ones when there is nothing else", async () => {
    const { user } = await renderContactsApp("/prospects");
    await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
    await user.type(search(), "xyz");
    await waitFor(() => expect(bodyRows()).toHaveLength(0));
    // The one of the field, then the one of the message.
    await user.click(screen.getAllByRole("button", { name: "Effacer la recherche" })[1] as HTMLElement);
    await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
    for (const id of ["a", "b", "c"]) app.clients.records.delete(id);
    await act(() => events.entityChanged.emit({ entity: "client", ids: [], source: "mcp" }));
    await user.click(await screen.findByRole("button", { name: "Afficher les archivés" }));
    await expectNames("Ancien Paul");
  });

  describe("?statut", () => {
    it("filters on that status only, whatever was filtered before", async () => {
      const { router, user } = await renderContactsApp("/prospects");
      await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
      await user.click(archivedSwitch());
      await user.type(search(), "an");
      await expectNames("Ancien Paul");
      await act(() => router.navigate({ to: "/prospects", search: { statut: "met" } }));
      await expectNames("Aubry Hélène");
      expect(search()).toHaveValue("");
      expect(archivedSwitch()).not.toBeChecked();
    });

    it("works on the first page shown, and keeps what the user changes since on the way back", async () => {
      const { router, user } = await renderContactsApp("/prospects?statut=met");
      await expectNames("Aubry Hélène");
      await user.click(screen.getByRole("button", { name: "Retirer le filtre Statut" }));
      await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
      await act(() => router.navigate({ to: "/temps" }));
      act(() => router.history.back());
      await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
      // The same link followed again filters again.
      await act(() => router.navigate({ to: "/temps" }));
      await act(() => router.navigate({ to: "/prospects", search: { statut: "met" } }));
      await expectNames("Aubry Hélène");
    });

    it.each(["unknown", "won"])("ignores a status the list does not offer (%s)", async (id) => {
      await renderContactsApp(`/prospects?statut=${id}`);
      await expectNames("Aubry Hélène", "Benali Conseil", "Castel Zoé");
    });
  });
});

describe("Clients", () => {
  it("lists the clients with their own statuses, and ⌘N opens « Nouveau client »", async () => {
    add("a", "Aubry Hélène", { stage: "client", client_status: active });
    add("p", "Prospect", {});
    const { user } = await renderContactsApp("/clients");
    await expectNames("Aubry Hélène");
    expect(document.title).toBe("Clients · Harvey");
    expect(screen.getByText("1 client")).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    await openFilters(user);
    expect(screen.getByRole("checkbox", { name: "Dormant" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    press("n");
    expect(await screen.findByRole("dialog", { name: "Nouveau client" })).toBeInTheDocument();
  });

  it("offers to create the first one", async () => {
    app.contacts.refs.practice_area = [refValue("practice_area", "family", "Famille", 0)];
    const { user } = await renderContactsApp("/clients");
    await waitFor(() => expect(screen.queryByRole("grid")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Nouveau client" }));
    expect(await screen.findByRole("dialog", { name: "Nouveau client" })).toBeInTheDocument();
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  });
});
