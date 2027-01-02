import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuickMatter_Serialize } from "@/bindings";
import { mockDashboard, payload, renderDashboard } from "@/features/dashboard/testing";
import { teardownTauriMocks } from "@/test/tauri";
import "./dashboard";

const quick = (id: string, fields: Partial<QuickMatter_Serialize> = {}): QuickMatter_Serialize => ({
  matter_id: id,
  reference: `2026-${id}`,
  title: `Dossier ${id}`,
  client_name: `Client ${id}`,
  pinned: false,
  last_used_at: null,
  ...fields,
});

/** Noon of a local day, `back` days before the 18th of December 2026. */
const at = (back: number) => new Date(2026, 11, 18 - back, 12).toISOString();

const show = (matters: QuickMatter_Serialize[]) => {
  mockDashboard(() => payload({ recent_matters: { matters } as never }));
  return renderDashboard();
};
const card = () => screen.findByRole("group", { name: "Dossiers récents" });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 18, 15), toFake: ["Date"] });
});

afterEach(async () => {
  await teardownTauriMocks();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the recent matters card", () => {
  it("links each matter, with its day and the word for a pinned one", async () => {
    const { container } = show([
      quick("1", { pinned: true, last_used_at: at(0) }),
      quick("2", { pinned: true }),
      quick("3", { last_used_at: at(1) }),
      quick("4", { last_used_at: at(2) }),
    ]);
    const group = await card();
    const links = within(await within(group).findByRole("list")).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("aria-label"))).toEqual([
      "2026-1, Dossier 1, Client 1, Épinglé, Aujourd’hui",
      "2026-2, Dossier 2, Client 2, Épinglé",
      "2026-3, Dossier 3, Client 3, Hier",
      "2026-4, Dossier 4, Client 4, 16 déc.",
    ]);
    expect(links[0]).toHaveAttribute("href", "/dossiers/1");
    expect(links.map((link) => link.querySelector("svg") !== null)).toEqual([true, true, false, false]);
    expect(within(group).getByRole("link", { name: /^Voir tout.*Dossiers récents$/ })).toHaveAttribute(
      "href",
      "/dossiers",
    );
    expect(
      (await axe.run(container, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } }))
        .violations,
    ).toEqual([]);
  });

  it("says when there is no matter", async () => {
    show([]);
    expect(await within(await card()).findByText("Aucun dossier pour le moment.")).toBeInTheDocument();
  });

  it.each([
    ["title", "Dossier 1"],
    ["reference", "2026-1 Dossier 1"],
  ])("has a tooltip when the %s is cut, and none otherwise", async (cut, text) => {
    show([quick("1")]);
    const link = await screen.findByRole("link", { name: /^2026-1/ });
    act(() => link.focus());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    act(() => link.blur());
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.cut === cut ? 200 : 0;
    });
    fireEvent.pointerEnter(link);
    act(() => link.focus());
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent(text));
  });
});
