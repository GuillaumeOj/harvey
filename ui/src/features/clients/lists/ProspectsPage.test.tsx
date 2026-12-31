// The « Tableau / Kanban » switch, over a stand-in for the board: the route has none yet.
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getToasts } from "@/components/ui-kit";
import { createQueryClient } from "@/lib/query/client";
import { MAIN_SETTINGS_COMMANDS, SettingsCommandsProvider } from "@/lib/settings";
import { clientRecord, tag } from "@/test/clients";
import { FakeApp, setUpClientsApp } from "@/test/clientsApp";
import { stubGridViewport } from "@/test/contactsApp";
import { type ProspectBoardProps, ProspectsPage } from "./ProspectsPage";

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

const Board = ({ rows }: ProspectBoardProps) => <p>board of {rows.length}</p>;

function renderPage(path = "/prospects") {
  const root = createRootRoute({ component: Outlet });
  const page = createRoute({
    getParentRoute: () => root,
    path: "/prospects",
    validateSearch: (search: { statut?: string }) => search,
    component: () => <ProspectsPage Board={Board} />,
  });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false, networkMode: "always" }, mutations: { networkMode: "always" } });
  render(
    <QueryClientProvider client={client}>
      <SettingsCommandsProvider commands={MAIN_SETTINGS_COMMANDS}>
        <RouterProvider router={router as never} />
      </SettingsCommandsProvider>
    </QueryClientProvider>,
  );
  return { router, user: userEvent.setup() };
}

const segment = (name: string) => screen.getByRole("radio", { name });

it("shows neither view until the setting is read, then the remembered one", async () => {
  app.contacts.settings["ui.prospects_view"] = "board";
  const release = app.contacts.hold("main__settings_get");
  renderPage();
  await screen.findByRole("heading", { level: 1 });
  await waitFor(() => expect(app.contacts.of("main__settings_get")).toHaveLength(1));
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  act(release);
  expect(await screen.findByText("board of 2")).toBeInTheDocument();
  expect(screen.getByRole("radiogroup", { name: "Affichage" })).toBeInTheDocument();
  expect(segment("Kanban")).toBeChecked();
});

it("changes the view with the mouse and the arrows, and remembers it", async () => {
  app.contacts.settings["ui.prospects_view"] = "table";
  const { user } = renderPage();
  expect(await screen.findByRole("grid")).toBeInTheDocument();
  await user.click(segment("Kanban"));
  expect(await screen.findByText("board of 2")).toBeInTheDocument();
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  await waitFor(() => expect(app.contacts.settings["ui.prospects_view"]).toBe("board"));
  expect(segment("Kanban")).toHaveFocus();
  await user.keyboard("{ArrowLeft>}");
  expect(await screen.findByRole("grid")).toBeInTheDocument();
  await waitFor(() => expect(app.contacts.settings["ui.prospects_view"]).toBe("table"));
});

it("changes the view and says so when it cannot be saved", async () => {
  app.contacts.settings["ui.prospects_view"] = "table";
  const { user } = renderPage();
  await screen.findByRole("grid");
  app.contacts.fail("main__settings_update");
  await user.click(segment("Kanban"));
  expect(await screen.findByText("board of 2")).toBeInTheDocument();
  await waitFor(() => expect(getToasts()).toHaveLength(1));
  expect(segment("Kanban")).toBeChecked();
});

it("falls back to the table when the setting cannot be read", async () => {
  for (let i = 0; i < 5; i += 1) app.contacts.fail("main__settings_get");
  renderPage();
  expect(await screen.findByRole("grid")).toBeInTheDocument();
  expect(segment("Tableau")).toBeChecked();
});

it("opens the table for ?statut whatever the remembered view, and Kanban takes the status out of the address", async () => {
  app.contacts.settings["ui.prospects_view"] = "board";
  const { router, user } = renderPage("/prospects?statut=met");
  await waitFor(() => expect(screen.getByText("1 sur 2 prospects")).toBeInTheDocument());
  expect(segment("Tableau")).toBeChecked();
  await user.click(segment("Kanban"));
  expect(await screen.findByText(/^board of/)).toBeInTheDocument();
  expect(router.state.location.search).toEqual({});
});
