// The « Tableau / Kanban » switch, and what each view reads.
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getToasts } from "@/components/ui-kit";
import { clientRecord, tag } from "@/test/clients";
import { FakeApp, setUpClientsApp } from "@/test/clientsApp";
import { archivedSwitch, expectNames, renderContactsApp, search, stubGridViewport } from "@/test/contactsApp";

let app: FakeApp;
let tearDown: () => Promise<void>;

beforeEach(() => {
  app = new FakeApp();
  tearDown = setUpClientsApp();
  stubGridViewport();
  app.clients.add(clientRecord({ id: "a" }), clientRecord({ id: "b", prospect_status: tag("met") }));
});

afterEach(async () => {
  await tearDown();
  vi.restoreAllMocks();
});

const renderPage = (path = "/prospects") => renderContactsApp(path, { settled: true });
const board = () => screen.findByRole("region", { name: "Kanban des prospects" });
const segment = (name: string) => screen.getByRole("radio", { name });

it("shows neither view until the setting is read, then the remembered one", async () => {
  app.contacts.settings["ui.prospects_view"] = "board";
  const { router } = await renderContactsApp("/personnes", { settled: true });
  const release = app.contacts.hold("main__settings_get");
  await act(() => router.navigate({ to: "/prospects" }));
  await screen.findByRole("heading", { level: 1, name: "Prospects" });
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  act(release);
  expect(await board()).toBeInTheDocument();
  expect(screen.getByRole("radiogroup", { name: "Affichage" })).toBeInTheDocument();
  expect(segment("Kanban")).toBeChecked();
});

it("changes the view with the mouse and the arrows, and remembers it", async () => {
  app.contacts.settings["ui.prospects_view"] = "table";
  const { user } = await renderPage();
  expect(await screen.findByRole("grid")).toBeInTheDocument();
  await user.click(segment("Kanban"));
  expect(await board()).toBeInTheDocument();
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  await waitFor(() => expect(app.contacts.settings["ui.prospects_view"]).toBe("board"));
  expect(segment("Kanban")).toHaveFocus();
  await user.keyboard("{ArrowLeft>}");
  expect(await screen.findByRole("grid")).toBeInTheDocument();
  await waitFor(() => expect(app.contacts.settings["ui.prospects_view"]).toBe("table"));
});

it("changes the view and says so when it cannot be saved", async () => {
  app.contacts.settings["ui.prospects_view"] = "table";
  const { user } = await renderPage();
  await screen.findByRole("grid");
  app.contacts.fail("main__settings_update");
  await user.click(segment("Kanban"));
  expect(await board()).toBeInTheDocument();
  await waitFor(() => expect(getToasts()).toHaveLength(1));
  expect(segment("Kanban")).toBeChecked();
});

it("falls back to the table when the setting cannot be read", async () => {
  for (let i = 0; i < 5; i += 1) app.contacts.fail("main__settings_get");
  await renderPage();
  expect(await screen.findByRole("grid")).toBeInTheDocument();
  expect(segment("Tableau")).toBeChecked();
});

it("opens the table for ?statut whatever the remembered view, and Kanban takes the status out of the address", async () => {
  app.contacts.settings["ui.prospects_view"] = "board";
  const { router, user } = await renderPage("/prospects?statut=met");
  await waitFor(() => expect(screen.getByText("1 sur 2 prospects")).toBeInTheDocument());
  expect(segment("Tableau")).toBeChecked();
  await user.click(segment("Kanban"));
  expect(await board()).toBeInTheDocument();
  expect(router.state.location.search).toEqual({});
});

describe("the board's own reads", () => {
  const cards = async () => within(await board()).findAllByRole("listitem");
  const prospect = (id: string, name: string, fields: Parameters<typeof clientRecord>[0] = {}) =>
    clientRecord({ id, ...fields, contact: { kind: "person", id: `c-${id}`, display_name: name, archived_at: null } });

  beforeEach(() => {
    app.clients.records.clear();
    app.clients.add(
      prospect("a", "Aubry", { expected_area: tag("family") }),
      prospect("b", "Benali", { prospect_status: tag("met") }),
      prospect("z", "Zola", { archived_at: "2026-01-01T00:00:00.000Z" }),
    );
  });

  it("ignores the table's status filter and archived switch, which the table finds again", async () => {
    const { user } = await renderPage("/prospects?statut=met");
    await expectNames("Benali");
    await user.click(archivedSwitch());
    await waitFor(() => expect(screen.getByText("1 sur 3 prospects")).toBeInTheDocument());

    const reads = () => new Set(app.clients.of("client_list").map((call) => JSON.stringify(call.filter)));
    const before = reads();
    await user.click(segment("Kanban"));
    expect(await cards()).toHaveLength(2);
    expect(screen.getByText("2 prospects")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Statut/)).not.toBeInTheDocument();
    // Both views share the read of every prospect.
    expect(reads()).toEqual(before);

    await user.click(segment("Tableau"));
    await expectNames("Benali");
    expect(archivedSwitch()).toBeChecked();
    expect(screen.getByText("1 sur 3 prospects")).toBeInTheDocument();
  });

  it("follows the search and the practice area, and never asks for archived prospects", async () => {
    app.contacts.settings["ui.prospects_view"] = "board";
    const { user } = await renderPage();
    expect(await cards()).toHaveLength(2);
    await user.type(search(), "aub");
    await waitFor(() => expect(screen.getByText("1 sur 2 prospects")).toBeInTheDocument());
    await user.clear(search());
    await user.click(screen.getByRole("button", { name: /^Filtre/ }));
    expect(screen.queryByRole("group", { name: "Statut" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Famille" }));
    await waitFor(() => expect(screen.getByText("1 sur 2 prospects")).toBeInTheDocument());
    const asked = app.clients.of("client_list").map((call) => call.filter);
    expect(asked.at(-1)).toMatchObject({ expected_area_ids: ["family"], status_ids: [], archived: "exclude" });
  });

  it("does not start on the rows the table had filtered", async () => {
    const { user } = await renderPage("/prospects?statut=met");
    await expectNames("Benali");
    await user.type(search(), "a");
    await waitFor(() => expect(app.clients.of("client_list").at(-1)?.filter).toMatchObject({ query: "a" }));
    await expectNames("Benali");
    const release = app.clients.hold("client_list");
    await user.click(segment("Kanban"));
    await waitFor(() => expect(document.querySelector("[aria-busy=true]")).toBeInTheDocument());
    expect(screen.queryByRole("region", { name: "Kanban des prospects" })).not.toBeInTheDocument();
    release();
    expect(await cards()).toHaveLength(2);
  });
});
