import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAppRouter } from "@/app/routes";
import { resetToasts } from "@/components/ui-kit/toast/store";
import { createQueryClient } from "@/lib/query/client";
import { MAIN_SETTINGS_COMMANDS, SettingsCommandsProvider } from "@/lib/settings";
import { FakeContacts } from "@/test/contacts";
import { teardownTauriMocks } from "@/test/tauri";
import { registerContactModals } from "../create/register";
import { resetListViewState } from "../listViewState";

let server: FakeContacts;
/** Removing the modals closes the one a test left open: the host outlives the render. */
let unregister: () => void;

beforeEach(() => {
  window.innerWidth = 1200;
  server = new FakeContacts();
  unregister = registerContactModals();
});

afterEach(async () => {
  unregister();
  resetListViewState();
  resetToasts();
  await teardownTauriMocks();
});

async function renderApp(path: "/" | "/personnes" | "/societes") {
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false, networkMode: "always" }, mutations: { networkMode: "always" } });
  const router = createAppRouter(client, createMemoryHistory({ initialEntries: [path] }));
  render(
    <QueryClientProvider client={client}>
      <SettingsCommandsProvider commands={MAIN_SETTINGS_COMMANDS}>
        <RouterProvider router={router} />
      </SettingsCommandsProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { level: 1 });
  return { router, user: userEvent.setup() };
}

const dialog = (name: string) => screen.findByRole("dialog", { name });
const field = (name: RegExp) => within(screen.getByRole("dialog")).getByRole("textbox", { name });
const pressNew = () =>
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "n", metaKey: true });
  });
const sent = (cmd: string) => server.of(cmd).map((args) => args.input);

describe("Nouvelle personne", () => {
  it("is created by keyboard from the « + » menu, then its page's heading takes the focus", async () => {
    const { router, user } = await renderApp("/");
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
    const { router, user } = await renderApp("/personnes");
    pressNew();
    await dialog("Nouvelle personne");
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Saisissez le nom.")).toBeInTheDocument();
    expect(field(/^Nom/)).toHaveFocus();
    expect(server.of("person_create")).toHaveLength(0);
    await user.keyboard("Aubry{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/personnes\/new/));
    expect(sent("person_create")).toEqual([{ last_name: "Aubry", contact_points: [] }]);
  });

  it("takes a chosen civility back with « Non renseigné », which is not sent", async () => {
    const { user } = await renderApp("/personnes");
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
    const { user } = await renderApp("/personnes");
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
    const { user } = await renderApp("/personnes");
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
    const { router, user } = await renderApp("/societes");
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
    const { user } = await renderApp("/societes");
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
