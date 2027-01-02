// The card « Prospects actifs par statut » on the dashboard of the whole app, and where its links lead.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RefColor } from "@/bindings";
import { events } from "@/lib/ipc";
import { namedRecord, STATUSES, tag } from "@/test/clients";
import { FakeApp, setUpClientsApp } from "@/test/clientsApp";
import { expectNames, renderContactsApp, stubGridViewport } from "@/test/contactsApp";

let app: FakeApp;
let tearDown: () => Promise<void>;

/** The section as the backend counts it, from the records of the fake. */
function dashboard() {
  const prospects = [...app.clients.records.values()].filter((record) => record.stage === "prospect");
  const statuses = (app.contacts.refs.prospect_status ?? []).flatMap(({ id, label, color, semantic, active }) => {
    const count = prospects.filter((record) => record.prospect_status?.id === id).length;
    return count > 0 && semantic === "open" ? [{ status: { id, label, color, semantic, active }, count }] : [];
  });
  return {
    today: "2026-12-18",
    cards: { welcome: app.clients.records.size === 0 ? {} : null, prospects_by_status: { statuses } },
    failed: [],
  };
}

const add = (id: string, name: string, statusId: string) =>
  app.clients.add(namedRecord(id, name, { prospect_status: tag(statusId) }));

beforeEach(() => {
  app = new FakeApp();
  app.dashboard = dashboard;
  tearDown = setUpClientsApp();
  stubGridViewport();
  app.contacts.settings["ui.prospects_view"] = "board";
});

afterEach(async () => {
  await tearDown();
  vi.restoreAllMocks();
});

const seed = () => {
  add("a", "Aubry", "new");
  add("b", "Benali", "new");
  add("c", "Castel", "met");
  add("d", "Dupont", "old");
};

const card = () => screen.findByRole("group", { name: "Prospects actifs par statut" });
const changed = (entity: "client" | "ref_value") =>
  act(() => events.entityChanged.emit({ entity, ids: ["x"], source: "mcp" }));
const rows = (group: HTMLElement) => within(group).getAllByRole("listitem");

describe("the card", () => {
  it("shows the total, a segment per status in list order and its legend, deactivated ones by name", async () => {
    seed();
    await renderContactsApp("/");
    const group = await card();
    expect(await within(group).findByText("4")).toBeInTheDocument();
    expect(group).toHaveTextContent("4 actifs prospects");
    expect(rows(group).map((row) => row.textContent)).toEqual(["new250\u202f%", "met125\u202f%", "old125\u202f%"]);
    expect(within(group).getByRole("link", { name: "new, 2 prospects, 50\u202f%" })).toHaveAttribute(
      "href",
      "/prospects?statut=new",
    );
    expect(within(group).getByRole("link", { name: "met, 1 prospect, 25\u202f%" })).toBeInTheDocument();
    expect(group.querySelectorAll("[data-segment]")).toHaveLength(3);
    expect(group.querySelectorAll("[data-gap]")).toHaveLength(3);
    const colour: RefColor = STATUSES[0]?.color ?? "indigo";
    const segment = group.querySelector<SVGElement>('[data-segment="new"]');
    expect(segment?.style.getPropertyValue("--segment")).toBe(`var(--liste-${colour})`);
    expect((await act(() => axe.run(group, { rules: { "color-contrast": { enabled: false } } }))).violations).toEqual(
      [],
    );
  });

  it("draws a full ring for one status, and folds the small ones into « Autres », which leads nowhere", async () => {
    add("a", "Aubry", "new");
    const { client } = await renderContactsApp("/");
    const group = await card();
    await within(group).findByRole("link", { name: /^new/ });
    expect(group).toHaveTextContent("1 actif prospect");
    expect(group.querySelectorAll("[data-gap]")).toHaveLength(0);

    app.dashboard = () => ({
      today: "2026-12-18",
      cards: {
        prospects_by_status: {
          statuses: ["a", "b", "c", "d", "e", "f", "g"].map((id) => ({ status: tag(id), count: 1 })),
        },
      },
      failed: [],
    });
    await act(() => client.invalidateQueries({ queryKey: ["dashboard"] }));
    await waitFor(() => expect(rows(group)).toHaveLength(6));
    const other = rows(group)[5] as HTMLElement;
    expect(other).toHaveTextContent(/Autres2/);
    expect(within(other).queryByRole("link")).toBeNull();
  });

  it("fades the other statuses while the pointer or the focus is on one", async () => {
    seed();
    await renderContactsApp("/");
    const group = await card();
    const met = await within(group).findByRole("link", { name: /^met/ });
    const segment = (id: string) => group.querySelector(`[data-segment="${id}"]`) as SVGElement;
    const faded = () => ["new", "met", "old"].map((id) => segment(id).classList.contains("opacity-40"));

    fireEvent.pointerEnter(segment("new"));
    expect(faded()).toEqual([false, true, true]);
    expect(met).toHaveClass("opacity-40");
    fireEvent.pointerLeave(segment("new"));
    expect(faded()).toEqual([false, false, false]);

    act(() => met.focus());
    expect(faded()).toEqual([true, false, true]);
    fireEvent.pointerEnter(met.closest("li") as HTMLElement);
    fireEvent.pointerLeave(met.closest("li") as HTMLElement);
    act(() => met.blur());
    expect(faded()).toEqual([false, false, false]);
  });

  it("says when no prospect is active", async () => {
    await renderContactsApp("/");
    expect(await within(await card()).findByText("Aucun prospect actif.")).toBeInTheDocument();
  });

  it("offers to try again when its section failed", async () => {
    app.dashboard = () => ({
      today: "2026-12-18",
      cards: { prospects_by_status: null },
      failed: ["prospects_by_status"],
    });
    const { user } = await renderContactsApp("/");
    const group = await card();
    const retry = await within(group).findByRole("button", { name: "Réessayer" });
    seed();
    app.dashboard = dashboard;
    await user.click(retry);
    expect(await within(group).findByRole("link", { name: /^met/ })).toBeInTheDocument();
  });

  it("draws a ring while the dashboard is read", async () => {
    app.dashboard = () => new Promise(() => {});
    await renderContactsApp("/");
    const group = await card();
    expect(group).toHaveAttribute("aria-busy", "true");
    expect(group.querySelector(".rounded-full.size-28")).not.toBeNull();
  });

  it("follows entity_changed, and the welcome banner leaves with the first record", async () => {
    await renderContactsApp("/");
    const banner = () => screen.queryByRole("group", { name: "Bienvenue dans Harvey." });
    await screen.findByRole("group", { name: "Bienvenue dans Harvey." });

    add("a", "Aubry", "new");
    await changed("client");
    const group = await card();
    expect(await within(group).findByRole("link", { name: "new, 1 prospect, 100\u202f%" })).toBeInTheDocument();
    expect(banner()).toBeNull();

    app.contacts.refs.prospect_status = STATUSES.map((s) => (s.id === "new" ? { ...s, label: "Entrant" } : s));
    await changed("ref_value");
    expect(await within(group).findByRole("link", { name: /^Entrant/ })).toBeInTheDocument();
  });
});

describe("the links to /prospects", () => {
  beforeEach(seed);

  it("of a status open the table filtered on it, though the kanban is the remembered view", async () => {
    const { router, user } = await renderContactsApp("/");
    await user.click(await screen.findByRole("link", { name: /^met, 1 prospect/ }));
    await expectNames("Castel");
    expect(router.state.location.search).toEqual({ statut: "met" });
    expect(screen.getByRole("radio", { name: "Tableau" })).toBeChecked();
    expect(screen.getByRole("group", { name: /^Statut\s*: met$/ })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Kanban des prospects" })).toBeNull();
    // The link asks for the table once: it does not change what the user chose.
    expect(app.contacts.settings["ui.prospects_view"]).toBe("board");
  });

  it("« Voir tout » opens the remembered view", async () => {
    const { router, user } = await renderContactsApp("/");
    await user.click(within(await card()).getByRole("link", { name: /Voir tout/ }));
    expect(await screen.findByRole("region", { name: "Kanban des prospects" })).toBeInTheDocument();
    expect(router.state.location.search).toEqual({});
  });
});
