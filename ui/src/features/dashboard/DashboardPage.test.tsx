import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { Check } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Dashboard } from "@/bindings";
import { events } from "@/lib/ipc";
import { useEntityChangedInvalidation } from "@/lib/query/entityEvents";
import { teardownTauriMocks } from "@/test/tauri";
import { KpiTile } from "./chrome/KpiBand";
import { StatusChip } from "./chrome/StatusChips";
import { StripCell, StripFigure } from "./chrome/TimeStrip";
import { registerDashboardExtra } from "./registry";
import { type Cards, type Fixture, fixtureDef, mockDashboard, payload, registerAll, renderDashboard } from "./testing";

function Tiles({ section }: { section: Fixture }) {
  return (
    <>
      <KpiTile label="Facturé" figure="7 450 €" progress={62} context="62 % de 12 000 €" />
      <KpiTile label="En retard" figure={section.text} accent="warning" context="3 factures" />
    </>
  );
}

function Cell({ section }: { section: Fixture }) {
  return (
    <StripCell label="Temps travaillé">
      <StripFigure figure={section.text} secondary="cette semaine 12 h 40" />
    </StripCell>
  );
}

function Chip({ section }: { section: Fixture }) {
  return <StatusChip tone="ok" icon={<Check aria-hidden="true" />} label="Sauvegarde" value={section.text} />;
}

/** One element per region (the banner fixture is `notice`: the real `welcome` is registered too), plus three cards to check ordering by order then id. */
const FULL = [
  fixtureDef("calendar_sync", "status", 100, { component: Chip, titleKey: "nav.clients" }),
  fixtureDef("notice", "banner", 1),
  fixtureDef("month_kpis", "kpis", 10, {
    component: Tiles,
    titleKey: "dashboard.month_kpis.title",
    errorKey: "dashboard.month_kpis.error",
    seeAll: { to: "/facturation", labelKey: "dashboard.month_kpis.link", nameKey: "dashboard.month_kpis.link.label" },
  }),
  fixtureDef("time_totals", "time", 30, { component: Cell, titleKey: "nav.temps" }),
  fixtureDef("reminders", "cards", 60, { titleKey: "nav.prospects" }),
  fixtureDef("agenda", "cards", 50, { span: { wide: 2, regular: 1 }, seeAll: { to: "/agenda" } }),
  // A name no real card takes: `DashboardPage` registers those, `recent_matters` among them.
  fixtureDef("fixture_wide", "cards", 90, { span: { wide: 1, regular: 2 }, titleKey: "nav.dossiers" }),
];

const ALL: Cards = {
  calendar_sync: { text: "aujourd’hui 08:12" },
  notice: { text: "Bienvenue fixture" },
  month_kpis: { text: "3 200 €" },
  time_totals: { text: "1 h 05" },
  agenda: { text: "Agenda body" },
  reminders: { text: "Rappels body" },
  fixture_wide: { text: "Dossiers body" },
};

/** An extra whose component throws. */
function Boom(): never {
  throw new Error("boom");
}

let cleanupDefs: (() => void) | undefined;

function setup(defs = FULL) {
  cleanupDefs = registerAll(defs);
}

afterEach(async () => {
  await teardownTauriMocks();
  cleanupDefs?.();
  cleanupDefs = undefined;
});

const box = () => screen.getByRole("heading", { level: 1 }).closest(".\\@container") as HTMLElement;
const card = (name: string) => screen.getByRole("group", { name });
/** A promise and its resolver, to hold a refetch in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("DashboardPage", () => {
  it("renders the header with the payload's date and sets the document title", async () => {
    setup([]);
    mockDashboard(() => payload());
    renderDashboard();
    const time = await screen.findByText("Vendredi 18 décembre 2026");
    expect(time.tagName).toBe("TIME");
    expect(time).toHaveAttribute("datetime", "2026-12-18");
    expect(screen.getByRole("heading", { level: 1, name: "Tableau de bord" })).toHaveAttribute("tabindex", "-1");
    expect(document.title).toBe("Tableau de bord · Harvey");
  });

  it("renders the regions in their fixed order, and elements by order then id", async () => {
    setup();
    mockDashboard(() => payload(ALL));
    renderDashboard();
    await screen.findByText("Agenda body");
    const order = [
      "Sauvegarde",
      "Bienvenue fixture",
      "3 200 €",
      "1 h 05",
      "Agenda body",
      "Rappels body",
      "Dossiers body",
    ].map((text) => screen.getByText(text));
    for (let i = 1; i < order.length; i++) {
      // biome-ignore lint/style/noNonNullAssertion: indices are in range.
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("a banner extra that throws hides itself and leaves the page up", async () => {
    setup([fixtureDef("notice", "banner", 1)]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const off = registerDashboardExtra({ id: "boom", order: 5, component: Boom });
    try {
      mockDashboard(() => payload({ notice: { text: "Bienvenue fixture" } }));
      renderDashboard();
      expect(await screen.findByText("Bienvenue fixture")).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 1, name: "Tableau de bord" })).toBeInTheDocument();
      expect(warn).toHaveBeenCalledWith("dashboard: element boom failed");
    } finally {
      off();
      warn.mockRestore();
      error.mockRestore();
    }
  });

  it("ties on order are broken by id", async () => {
    setup([fixtureDef("reminders", "cards", 10, { titleKey: "nav.prospects" }), fixtureDef("agenda", "cards", 10)]);
    mockDashboard(() => payload({ agenda: { text: "A" }, reminders: { text: "R" } }));
    renderDashboard();
    const a = await screen.findByText("A");
    expect(a.compareDocumentPosition(screen.getByText("R")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("hides None sections, and a region with none present renders nothing", async () => {
    setup();
    mockDashboard(() => payload({ agenda: { text: "Agenda body" } }));
    renderDashboard();
    await screen.findByText("Agenda body");
    expect(screen.queryByText("Rappels body")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Prospects" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Temps" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "État" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Mois en cours" })).not.toBeInTheDocument();
  });

  it("shows every registered element's skeleton on first load only", async () => {
    setup();
    const first = deferred<Dashboard>();
    let call = 0;
    mockDashboard(() => {
      call += 1;
      return call === 1 ? first.promise : payload(ALL);
    });
    const { client } = renderDashboard();
    await screen.findByRole("heading", { level: 1 });
    expect(box()).toHaveAttribute("aria-busy", "true");
    expect(card("Agenda")).toHaveAttribute("aria-busy", "true");
    expect(card("Mois en cours")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("heading", { level: 3, name: "Temps" }).parentElement).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("group", { name: "État" })).toBeInTheDocument();
    expect(screen.queryByText("Voir tout")).not.toBeInTheDocument();
    expect(document.querySelector("time")).toBeNull();

    first.resolve(payload(ALL));
    await screen.findByText("Agenda body");
    expect(box()).not.toHaveAttribute("aria-busy");

    // A refetch keeps the data on screen: no skeleton comes back.
    await act(() => client.invalidateQueries({ queryKey: ["dashboard"] }));
    expect(screen.getByText("Agenda body")).toBeInTheDocument();
    expect(card("Agenda")).not.toHaveAttribute("aria-busy");
  });

  it("shows a section in `failed` in Error, in every region's shape", async () => {
    setup();
    mockDashboard(() =>
      payload({}, ["calendar_sync", "notice", "month_kpis", "time_totals", "agenda", "reminders", "fixture_wide"]),
    );
    renderDashboard();
    await screen.findByText("Impossible de charger les indicateurs du mois");
    expect(within(card("Agenda")).getByText("Impossible de charger")).toBeInTheDocument();
    expect(within(card("Agenda")).getByRole("button", { name: "Réessayer" })).toBeInTheDocument();
    expect(within(card("Agenda")).queryByText("Voir tout")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Réessayer\u00a0: Clients" })).toBeInTheDocument();
    const cell = screen.getByRole("heading", { level: 3, name: "Temps" }).parentElement as HTMLElement;
    expect(within(cell).getByRole("button", { name: "Réessayer" })).toBeInTheDocument();
    // Banner, band, three cards and the cell: six « Réessayer », plus the chip.
    expect(screen.getAllByRole("button", { name: "Réessayer" })).toHaveLength(6);
  });

  it("isolates a throwing component in its own element, and Réessayer resets it after the refetch", async () => {
    setup();
    const user = userEvent.setup();
    let throws = true;
    const calls = mockDashboard(() => payload({ ...ALL, agenda: { text: "Agenda body", throws } }));
    renderDashboard();
    await screen.findByText("Rappels body");
    const agenda = card("Agenda");
    expect(within(agenda).getByText("Impossible de charger")).toBeInTheDocument();
    expect(screen.getByText("Dossiers body")).toBeInTheDocument();
    expect(screen.getByText("Bienvenue fixture")).toBeInTheDocument();

    throws = false;
    await user.click(within(agenda).getByRole("button", { name: "Réessayer" }));
    await within(agenda).findByText("Agenda body");
    expect(calls.count).toBe(2);
    expect(within(agenda).getByRole("heading", { level: 2 })).toHaveFocus();
  });

  it("keeps focus on Réessayer when the component throws again after a successful refetch", async () => {
    setup([fixtureDef("agenda", "cards", 50)]);
    const user = userEvent.setup();
    const calls = mockDashboard(() => payload({ agenda: { text: "Agenda body", throws: true } }));
    renderDashboard();
    await user.click(await screen.findByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(calls.count).toBe(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Réessayer" })).toHaveFocus());
    expect(screen.getByRole("heading", { level: 2, name: "Agenda" })).not.toHaveFocus();
  });

  it("keeps Réessayer focusable and inert while pending, and stays in Error when the refetch fails", async () => {
    setup([fixtureDef("agenda", "cards", 50)]);
    const user = userEvent.setup();
    const second = deferred<Dashboard>();
    let call = 0;
    const calls = mockDashboard(() => {
      call += 1;
      return call === 1 ? payload({}, ["agenda"]) : second.promise;
    });
    renderDashboard();
    const retry = await screen.findByRole("button", { name: "Réessayer" });
    await user.click(retry);
    expect(retry).toHaveAttribute("aria-disabled", "true");
    expect(retry).not.toBeDisabled();
    await user.click(retry);
    expect(calls.count).toBe(2);

    second.reject({ kind: "internal" });
    await waitFor(() => expect(retry).not.toHaveAttribute("aria-disabled"));
    expect(retry).toBeInTheDocument();
    expect(retry).toHaveFocus();
  });

  it("moves focus to the card's h2 when a failed section's retry succeeds", async () => {
    setup([fixtureDef("agenda", "cards", 50)]);
    const user = userEvent.setup();
    let failed = ["agenda"];
    mockDashboard(() => payload({ agenda: failed.length ? null : { text: "Agenda body" } }, failed));
    renderDashboard();
    const retry = await screen.findByRole("button", { name: "Réessayer" });
    failed = [];
    await user.click(retry);
    await screen.findByText("Agenda body");
    expect(screen.getByRole("heading", { level: 2, name: "Agenda" })).toHaveFocus();
  });

  it("moves focus to the h1 when a chip's retry succeeds", async () => {
    setup([fixtureDef("calendar_sync", "status", 100, { component: Chip, titleKey: "nav.clients" })]);
    const user = userEvent.setup();
    let failed = ["calendar_sync"];
    mockDashboard(() => payload({ calendar_sync: failed.length ? null : { text: "ok" } }, failed));
    renderDashboard();
    const retry = await screen.findByRole("button", { name: "Réessayer\u00a0: Clients" });
    failed = [];
    await user.click(retry);
    await screen.findByText("Sauvegarde");
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("moves focus to Réessayer when the element it is in turns to Error", async () => {
    setup([
      fixtureDef("agenda", "cards", 50, {
        component: ({ section }: { section: Fixture }) => <button type="button">{section.text}</button>,
      }),
    ]);
    let failed: string[] = [];
    mockDashboard(() => payload({ agenda: failed.length ? null : { text: "Inside" } }, failed));
    const { client } = renderDashboard();
    (await screen.findByRole("button", { name: "Inside" })).focus();
    failed = ["agenda"];
    await act(() => client.invalidateQueries({ queryKey: ["dashboard"] }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Réessayer" })).toHaveFocus());
  });

  it("moves focus to the h1 when the focused element disappears", async () => {
    setup([
      fixtureDef("notice", "banner", 1, {
        component: ({ section }: { section: Fixture }) => <button type="button">{section.text}</button>,
      }),
    ]);
    let present = true;
    mockDashboard(() => payload({ notice: present ? { text: "Go" } : null }));
    const { client } = renderDashboard();
    (await screen.findByRole("button", { name: "Go" })).focus();
    present = false;
    await act(() => client.invalidateQueries({ queryKey: ["dashboard"] }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
  });

  it("shows the empty state, the warning accent, « Voir tout » and the spans", async () => {
    setup();
    mockDashboard(() =>
      payload({
        agenda: { text: "Agenda body", warning: true },
        reminders: { text: "x", empty: true },
        fixture_wide: { text: "Dossiers body" },
      }),
    );
    renderDashboard();
    await screen.findByText("Agenda body");
    const agenda = card("Attention Agenda");
    expect(agenda).toHaveClass("border-statut-attention", "@min-[68rem]:col-span-2", "@min-[30rem]:col-span-1");
    expect(within(agenda).getByRole("img", { name: "Attention" })).toBeInTheDocument();
    expect(within(agenda).getByRole("link", { name: "Voir tout\u00a0: Agenda" })).toHaveAttribute("href", "/agenda");
    expect(
      within(card("Prospects")).getByText(
        "Cette section n’est pas encore prête. Elle arrivera dans une prochaine version de Harvey.",
      ),
    ).toBeInTheDocument();
    expect(card("Dossiers")).toHaveClass("@min-[30rem]:col-span-2", "@min-[68rem]:col-span-1");
  });

  it("shows one page-level error when the first load fails, and Réessayer reloads", async () => {
    setup();
    const user = userEvent.setup();
    let fail = true;
    const second = deferred<Dashboard>();
    mockDashboard(() => {
      if (fail) throw { kind: "internal" };
      return second.promise;
    });
    renderDashboard();
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("heading", { name: "Impossible de charger le tableau de bord" })).toBeVisible();
    expect(alert).toHaveTextContent("Une erreur inattendue est survenue.");
    expect(screen.queryByRole("group", { name: "Agenda" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "État" })).not.toBeInTheDocument();

    fail = false;
    await user.click(within(alert).getByRole("button", { name: "Réessayer" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    await waitFor(() => expect(card("Agenda")).toHaveAttribute("aria-busy", "true"));
    second.resolve(payload(ALL));
    await screen.findByText("Agenda body");
  });

  it("keeps the page error up, once, through background refetches", async () => {
    setup();
    const pendingRefetch = deferred<Dashboard>();
    let call = 0;
    const calls = mockDashboard(() => {
      call += 1;
      if (call === 1) throw { kind: "internal" };
      return pendingRefetch.promise;
    });
    renderDashboard();
    const alert = await screen.findByRole("alert");
    // A background refetch puts the query back to `pending` with no error while it runs.
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(calls.count).toBe(2));
    expect(screen.getByRole("alert")).toBe(alert);
    expect(screen.queryByRole("group", { name: "Agenda" })).not.toBeInTheDocument();
    pendingRefetch.reject({ kind: "internal" });
    await waitFor(() => expect(calls.count).toBe(2));
    expect(screen.getByRole("alert")).toBe(alert);
  });

  it("moves focus to the h1 when the focused element disappears while the window is inactive", async () => {
    setup([
      fixtureDef("notice", "banner", 1, {
        component: ({ section }: { section: Fixture }) => <button type="button">{section.text}</button>,
      }),
    ]);
    let present = true;
    mockDashboard(() => payload({ notice: present ? { text: "Go" } : null }));
    const { client } = renderDashboard();
    const go = await screen.findByRole("button", { name: "Go" });
    go.focus();
    // Another app takes the focus: the button gets a `blur` with no `relatedTarget` and stays the active element.
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      fireEvent.blur(go);
      await act(async () => {});
      present = false;
      await act(() => client.invalidateQueries({ queryKey: ["dashboard"] }));
      await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    } finally {
      hasFocus.mockRestore();
    }
  });

  it("leaves focus where the user moved it while a retry was pending", async () => {
    setup([fixtureDef("agenda", "cards", 50)]);
    const user = userEvent.setup();
    const second = deferred<Dashboard>();
    let call = 0;
    mockDashboard(() => {
      call += 1;
      return call === 1 ? payload({}, ["agenda"]) : second.promise;
    });
    renderDashboard();
    await user.click(await screen.findByRole("button", { name: "Réessayer" }));
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    elsewhere.focus();
    second.resolve(payload({ agenda: { text: "Agenda body" } }));
    await screen.findByText("Agenda body");
    expect(elsewhere).toHaveFocus();
    elsewhere.remove();
  });

  it("does not pull focus back into an element the user has left", async () => {
    setup([
      fixtureDef("agenda", "cards", 50, {
        component: ({ section }: { section: Fixture }) =>
          section.text ? <button type="button">{section.text}</button> : null,
      }),
    ]);
    let step = 0;
    mockDashboard(() => {
      if (step === 0) return payload({ agenda: { text: "Row" } });
      if (step === 1) return payload({ agenda: { text: "" } });
      return payload({}, ["agenda"]);
    });
    const { client } = renderDashboard();
    (await screen.findByRole("button", { name: "Row" })).focus();
    step = 1;
    await act(() => client.invalidateQueries({ queryKey: ["dashboard"] }));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    elsewhere.focus();
    step = 2;
    await act(() => client.invalidateQueries({ queryKey: ["dashboard"] }));
    await screen.findByRole("button", { name: "Réessayer" });
    expect(elsewhere).toHaveFocus();
    elsewhere.remove();
  });

  it("joins a refetch already in flight, so the retry sees the fresh payload", async () => {
    setup([fixtureDef("agenda", "cards", 50)]);
    const user = userEvent.setup();
    const later = deferred<Dashboard>();
    let call = 0;
    mockDashboard(() => {
      call += 1;
      return call === 1 ? payload({}, ["agenda"]) : later.promise;
    });
    const { client } = renderDashboard();
    const retry = await screen.findByRole("button", { name: "Réessayer" });
    void client.invalidateQueries({ queryKey: ["dashboard"] });
    await user.click(retry);
    later.resolve(payload({ agenda: { text: "Agenda body" } }));
    await screen.findByText("Agenda body");
    await waitFor(() => expect(screen.getByRole("heading", { level: 2, name: "Agenda" })).toHaveFocus());
    expect(call).toBe(2);
  });

  it("says the data cannot be read on a storage or maintenance error", async () => {
    setup([]);
    mockDashboard(() => {
      throw { kind: "maintenance" };
    });
    renderDashboard();
    expect(await screen.findByRole("alert")).toHaveTextContent("Harvey ne parvient pas à lire ses données.");
  });

  it("refetches on entity_changed (DEFAULT_DERIVED invalidates ['dashboard'])", async () => {
    setup([]);
    const calls = mockDashboard(() => payload());
    renderDashboard(useEntityChangedInvalidation);
    await screen.findByText("Vendredi 18 décembre 2026");
    // The wildcard refetch on listen may already have run.
    await waitFor(() => expect(calls.count).toBeGreaterThanOrEqual(1));
    const before = calls.count;
    await act(() => events.entityChanged.emit({ entity: "client", ids: ["1"], source: "mcp" }));
    await waitFor(() => expect(calls.count).toBe(before + 1));
  });

  it("refetches on window focus", async () => {
    setup([]);
    const calls = mockDashboard(() => payload());
    renderDashboard();
    await screen.findByText("Vendredi 18 décembre 2026");
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(calls.count).toBe(2));
  });

  it("passes the axe checks with every region present", async () => {
    setup();
    mockDashboard(() => payload({ ...ALL, reminders: { text: "x", empty: true } }));
    const { container } = renderDashboard();
    await screen.findByText("Agenda body");
    const result = await act(() => axe.run(container, { rules: { region: { enabled: false } } }));
    expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  });
});
