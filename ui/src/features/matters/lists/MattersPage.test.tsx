import { act, screen, waitFor, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { events } from "@/lib/ipc";
import { namedRecord } from "@/test/clients";
import {
  archivedSwitch,
  bodyRows,
  grid,
  header,
  press,
  renderContactsApp,
  search,
  stubGridViewport,
} from "@/test/contactsApp";
import { areaTag, matter } from "@/test/matters";
import { FakeMattersApp, setUpMattersApp } from "@/test/mattersApp";

type User = ReturnType<typeof userEvent.setup>;

let app: FakeMattersApp;
let tearDown: () => Promise<void>;
let width = 1200;

beforeEach(() => {
  width = 1200;
  app = new FakeMattersApp();
  tearDown = setUpMattersApp();
  stubGridViewport(() => width);
});

afterEach(async () => {
  await tearDown();
  vi.restoreAllMocks();
});

const ARCHIVED = "2026-01-01T00:00:00.000Z";
const tag = (id: string, label: string, semantic: "open" | "closed") => ({
  id,
  label,
  color: "indigo" as const,
  semantic,
  active: true,
});
const OPEN = tag("open", "Ouvert", "open");
const HEARING = tag("hearing", "Audience fixée", "open");
const CLOSED = tag("closed", "Clos", "closed");
const FAMILY = { ...areaTag("family"), label: "Famille" };
const RURAL = { ...areaTag("rural"), label: "Droit rural" };
const client = (id: string, name: string, stage: "client" | "prospect" = "client") => ({
  id,
  stage,
  kind: "person" as const,
  display_name: name,
  archived_at: null,
});

function seed() {
  app.clients.add(namedRecord("k-a", "Aubry Hélène", { stage: "client" }));
  app.clients.add(namedRecord("k-b", "Benali Conseil", { stage: "client", archived_at: ARCHIVED }));
  app.matters.add(
    matter({
      id: "a",
      reference: "2026-9",
      title: "Bail Lilas",
      client: client("k-b", "Benali Conseil"),
      status: HEARING,
      practice_area: RURAL,
      opened_date: "2026-03-01",
    }),
    matter({
      id: "b",
      reference: "2026-10",
      title: "Divorce Aubry",
      client: client("k-a", "Aubry Hélène"),
      status: OPEN,
      practice_area: FAMILY,
      opened_date: "2026-02-01",
    }),
    matter({
      id: "c",
      reference: "2025-3",
      title: "Castel",
      client: client("k-c", "Castel Inès"),
      status: CLOSED,
      opened_date: "2025-05-01",
    }),
    matter({ id: "old", reference: "2024-1", title: "Ancien", status: OPEN, archived_at: ARCHIVED }),
  );
}

const cells = (column: string) =>
  bodyRows().map((row) => row.querySelector(`[data-column-id="${column}"]`)?.textContent);
const expectReferences = (...expected: string[]) => waitFor(() => expect(cells("reference")).toEqual(expected));
const headers = () =>
  within(grid())
    .getAllByRole("columnheader")
    .map((cell) => cell.textContent);
const segment = (name: string) =>
  within(screen.getByRole("radiogroup", { name: "Dossiers ouverts ou clos" })).getByRole("radio", { name });
const openFilters = (user: User) => user.click(screen.getByRole("button", { name: /^Filtre/ }));
const lastFilter = () => app.matters.of("matter_list").at(-1)?.filter;

/** The list over `seed()`, once its rows are there. */
async function openList() {
  const rendered = await renderContactsApp("/dossiers");
  await expectReferences("2026-10", "2026-9", "2025-3");
  return rendered;
}

describe("the list of matters", () => {
  beforeEach(seed);

  it("shows the six columns, the latest reference first, and the count", async () => {
    await openList();
    expect(document.title).toBe("Dossiers · Harvey");
    expect(headers()).toEqual(["Référence", "Intitulé", "Client", "Statut", "Domaine", "Ouvert le"]);
    expect(screen.getByText("3 dossiers")).toBeInTheDocument();
    const [divorce, , castel] = bodyRows() as [HTMLElement, HTMLElement, HTMLElement];
    for (const text of ["Divorce Aubry", "Aubry Hélène", "Ouvert", "Famille", "01/02/2026"]) {
      expect(within(divorce).getByText(text)).toBeInTheDocument();
    }
    expect(within(castel).getByText("Non renseigné")).toBeInTheDocument();
    expect(
      (
        await act(() =>
          axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } }),
        )
      ).violations,
    ).toEqual([]);
  });

  it.each([
    ["Référence", ["2025-3", "2026-9", "2026-10"]],
    ["Intitulé", ["2026-9", "2025-3", "2026-10"]],
    ["Client", ["2026-10", "2026-9", "2025-3"]],
    // The order of the list: « Ouvert », « Audience fixée », « Clos ».
    ["Statut", ["2026-10", "2026-9", "2025-3"]],
    ["Domaine", ["2026-9", "2026-10", "2025-3"]],
    ["Ouvert le", ["2025-3", "2026-10", "2026-9"]],
  ])("sorts by « %s »", async (column, expected) => {
    const { user } = await openList();
    await user.click(header(column));
    await expectReferences(...expected);
  });

  it.each([
    [900, ["Référence", "Intitulé", "Client", "Statut", "Domaine"]],
    [700, ["Référence", "Intitulé", "Client", "Statut"]],
    [600, ["Référence", "Intitulé", "Client"]],
    [400, ["Référence", "Intitulé"]],
  ])("drops columns at %d px", async (pixels, expected) => {
    width = pixels;
    await renderContactsApp("/dossiers");
    await waitFor(() => expect(bodyRows()).toHaveLength(3));
    expect(headers()).toEqual(expected);
  });

  it("filters on « Ouverts / Clos » from the toolbar, with the arrows, without a chip", async () => {
    const { user } = await openList();
    expect(segment("Tous")).toBeChecked();
    await user.click(segment("Clos"));
    await expectReferences("2025-3");
    expect(lastFilter()).toMatchObject({ semantics: ["closed"] });
    expect(screen.getByText("1 sur 3 dossiers")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Retirer le filtre/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filtrer" })).toBeInTheDocument();
    // Held: the radio that takes the focus is chosen while the arrow is down.
    await user.keyboard("{ArrowLeft>}");
    await expectReferences("2026-10", "2026-9");
    expect(segment("Ouverts")).toBeChecked();
    await user.click(segment("Tous"));
    await expectReferences("2026-10", "2026-9", "2025-3");
  });

  it("filters by status and area, combined: active values and those in use", async () => {
    const { user } = await openList();
    await openFilters(user);
    const options = screen.getAllByRole("checkbox").map((box) => (box as HTMLButtonElement).labels?.[0]?.textContent);
    expect(options).toEqual(["Ouvert", "Audience fixée", "Clos", "Suspendu · désactivé", "Famille", "Droit rural"]);
    await user.click(screen.getByRole("checkbox", { name: "Ouvert" }));
    await user.click(screen.getByRole("checkbox", { name: "Audience fixée" }));
    await expectReferences("2026-10", "2026-9");
    await user.click(screen.getByRole("checkbox", { name: "Droit rural" }));
    await expectReferences("2026-9");
    expect(lastFilter()).toMatchObject({ status_ids: ["open", "hearing"], practice_area_ids: ["rural"] });
    expect(screen.getByRole("button", { name: "Filtrer, 2 filtres actifs" })).toBeInTheDocument();
  });

  it("filters by one client, searched among all of them, archived ones marked", async () => {
    const { user } = await openList();
    await openFilters(user);
    await user.type(screen.getByRole("combobox", { name: "Client" }), "ben");
    const option = await screen.findByRole("option", { name: /Benali Conseil/ });
    expect(option).toHaveTextContent("Archivé");
    await user.click(option);
    await expectReferences("2026-9");
    expect(lastFilter()).toMatchObject({ client_id: "k-b" });
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("group", { name: /^Client\s:\sBenali Conseil$/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retirer le filtre Client" }));
    await expectReferences("2026-10", "2026-9", "2025-3");
  });

  it("says that the filtered client cannot be read, and not that it is loading", async () => {
    const { user } = await openList();
    await openFilters(user);
    await user.type(screen.getByRole("combobox", { name: "Client" }), "ben");
    app.clients.fail("client_get", { kind: "storage" });
    await user.click(await screen.findByRole("option", { name: /Benali Conseil/ }));
    await user.keyboard("{Escape}");
    expect(
      await screen.findByRole("group", { name: /^Client\s:\sImpossible d’afficher cette fiche$/ }),
    ).toBeInTheDocument();
  });

  it("combines the segment, the search and the filters, and clears them all when nothing matches", async () => {
    const { user } = await openList();
    await user.click(segment("Clos"));
    await user.type(search(), "bail");
    expect(await screen.findByText("Aucun résultat")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Effacer les filtres" }));
    await expectReferences("2026-10", "2026-9", "2025-3");
    expect(segment("Tous")).toBeChecked();
    expect(search()).toHaveValue("");
  });

  it("shows the archived ones on demand, muted, after their title", async () => {
    const { user } = await openList();
    await user.click(archivedSwitch());
    await expectReferences("2026-10", "2026-9", "2025-3", "2024-1");
    const old = bodyRows()[3] as HTMLElement;
    const title = old.querySelector('[data-column-id="title"]')?.parentElement;
    expect(title).toHaveTextContent("AncienArchivé");
    expect(within(old).getByText("Archivé :", { exact: false })).toHaveClass("sr-only");
  });

  it("restores the search, the filters and the sort on return, and opens a matter with ↩", async () => {
    const { user, router } = await openList();
    await user.click(segment("Ouverts"));
    await user.click(header("Intitulé"));
    await user.type(search(), "ail");
    await expectReferences("2026-9");
    await user.type(search(), "{ArrowDown}{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/dossiers/a"));
    expect(await screen.findByRole("heading", { level: 1, name: "Bail Lilas" })).toBeInTheDocument();
    await act(() => router.navigate({ to: "/dossiers" }));
    await expectReferences("2026-9");
    expect(search()).toHaveValue("ail");
    expect(segment("Ouverts")).toBeChecked();
  });

  it("is read again on `entity_changed`", async () => {
    await openList();
    app.matters.change("b", { title: "Divorce Aubry et Martin" });
    await act(() => events.entityChanged.emit({ entity: "matter", ids: ["b"], source: "mcp" }));
    expect(await screen.findByText("Divorce Aubry et Martin")).toBeInTheDocument();
  });

  it("opens « Nouveau dossier » with ⌘N and with the button", async () => {
    const { user } = await openList();
    press("n");
    const dialog = await screen.findByRole("dialog", { name: "Nouveau dossier" });
    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));
    await user.click(screen.getByRole("button", { name: "Nouveau dossier" }));
    expect(await screen.findByRole("dialog", { name: "Nouveau dossier" })).toBeInTheDocument();
  });
});

describe("the states of the list", () => {
  it("shows the empty state with the only « Nouveau dossier »", async () => {
    await renderContactsApp("/dossiers");
    expect(await screen.findByText("Aucun dossier pour le moment")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Nouveau dossier" })).toHaveLength(1);
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  it("says that every matter is archived, and shows them", async () => {
    app.matters.add(matter({ archived_at: ARCHIVED }));
    const { user } = await renderContactsApp("/dossiers");
    await user.click(await screen.findByRole("button", { name: "Afficher les archivés" }));
    await expectReferences("2026-0001");
  });

  it("shows loading, then the error with « Réessayer »", async () => {
    app.matters.fail("matter_list");
    const release = app.matters.hold("matter_list", { kind: "storage" });
    const { user } = await renderContactsApp("/dossiers", { settled: false });
    expect(screen.getByText("Chargement…", { selector: "[role=status]" })).toBeInTheDocument();
    expect(segment("Tous").closest("[role=radiogroup]")).toHaveAttribute("aria-disabled", "true");
    await act(async () => release());
    await user.click(await screen.findByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText("Aucun dossier pour le moment")).toBeInTheDocument();
  });

  it("loads every page of more than 500 matters, then sorts them all", async () => {
    app.matters.add(
      ...Array.from({ length: 620 }, (_, i) =>
        matter({ id: `m${i}`, reference: `2026-${i + 1}`, title: `Dossier ${i + 1}` }),
      ),
    );
    const { user } = await renderContactsApp("/dossiers");
    expect(await screen.findByText("620 dossiers")).toBeInTheDocument();
    expect(cells("reference")[0]).toBe("2026-620");
    expect(app.matters.of("matter_list").map(({ filter }) => (filter as { offset: number }).offset)).toContain(500);
    await user.click(header("Référence"));
    await waitFor(() => expect(cells("reference")[0]).toBe("2026-1"));
  });
});
