import { mockIPC } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { payload, renderDashboard } from "@/features/dashboard/testing";
import { rootsFor } from "@/lib/query/entityEvents";
import { teardownTauriMocks } from "@/test/tauri";
import type { OnboardingState } from "./query";
import { info, makeState } from "./testing";

let state: OnboardingState | (() => never);
let welcome: boolean;
const seen: { cmd: string; args: unknown }[] = [];

beforeEach(() => {
  seen.length = 0;
  welcome = false;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  state = makeState([info("welcome", "completed"), info("firm_profile", "skipped"), info("done", "completed")]);
  mockIPC(
    (cmd, args) => {
      seen.push({ cmd, args });
      if (cmd === "dashboard_get") return payload(welcome ? { welcome: {} as never } : {});
      if (cmd === "onboarding_state") return typeof state === "function" ? state() : state;
      if (cmd === "onboarding_dismiss_reminder") {
        state = { ...(state as OnboardingState), reminder: [] };
        return state;
      }
      return null;
    },
    { shouldMockEvents: true },
  );
});
afterEach(async () => {
  await teardownTauriMocks();
  vi.restoreAllMocks();
});

const reminder = () => screen.findByRole("group", { name: "Terminer la configuration" });

describe("onboarding reminder", () => {
  it("lists a skipped step that needs attention, with a link to its section", async () => {
    const user = userEvent.setup();
    renderDashboard();
    const banner = await reminder();
    const entry = within(banner).getByRole("button", {
      name: "Renseigner le profil du cabinet, ouvre Réglages, section Général",
    });
    expect(entry).toHaveTextContent("Renseigner le profil du cabinet");
    await user.click(entry);
    await waitFor(() => expect(seen).toContainEqual({ cmd: "settings_window_open", args: { section: "general" } }));
  });

  it("« Masquer » dismisses it and focus goes to the dashboard h1", async () => {
    const user = userEvent.setup();
    renderDashboard();
    const banner = await reminder();
    await user.click(within(banner).getByRole("button", { name: "Masquer le rappel de configuration" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Terminer la configuration" })).toBeNull());
    expect(seen.filter((c) => c.cmd === "onboarding_dismiss_reminder")).toHaveLength(1);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Tableau de bord" })).toHaveFocus());
  });

  it("a refetch in flight when « Masquer » answers cannot bring the reminder back", async () => {
    const user = userEvent.setup();
    const { client } = renderDashboard();
    const banner = await reminder();
    const stale = state as OnboardingState;
    let release!: () => void;
    const held = new Promise<OnboardingState>((resolve) => {
      release = () => resolve(stale);
    });
    state = () => held as never;
    void client.invalidateQueries({ queryKey: ["onboarding"] });
    await waitFor(() => expect(seen.filter((c) => c.cmd === "onboarding_state")).toHaveLength(2));
    state = { ...stale, reminder: [] };
    await user.click(within(banner).getByRole("button", { name: "Masquer le rappel de configuration" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Terminer la configuration" })).toBeNull());
    release();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByRole("group", { name: "Terminer la configuration" })).toBeNull();
  });

  // The state never goes stale by time: each thing it derives from must invalidate it.
  it.each(["settings", "firm_profile", "numbering_scheme", "numbering_counter", "matter"])(
    "is read again when %s changes",
    (entity) => {
      expect(rootsFor({ entity, ids: [], source: "app" })).toContain("onboarding");
    },
  );

  it("is absent with nothing to list, during a first run, and when the state fails", async () => {
    state = makeState([info("welcome", "completed"), info("firm_profile", "completed"), info("done", "completed")]);
    const first = renderDashboard();
    await screen.findByText("Vendredi 18 décembre 2026");
    expect(screen.queryByRole("group", { name: "Terminer la configuration" })).toBeNull();
    first.unmount();

    state = makeState([info("welcome", "skipped"), info("firm_profile", "skipped"), info("done")], {
      reminder: ["firm_profile"],
    });
    const second = renderDashboard();
    await screen.findByText("Vendredi 18 décembre 2026");
    expect(screen.queryByRole("group", { name: "Terminer la configuration" })).toBeNull();
    second.unmount();

    state = () => {
      throw { kind: "storage" };
    };
    renderDashboard();
    await screen.findByText("Vendredi 18 décembre 2026");
    await waitFor(() => expect(seen.some((c) => c.cmd === "onboarding_state")).toBe(true));
    expect(screen.queryByRole("group", { name: "Terminer la configuration" })).toBeNull();
  });

  it("stacks under the welcome banner in one banner region, 8 px apart", async () => {
    welcome = true;
    renderDashboard();
    const banner = await reminder();
    const welcomeBanner = screen.getByRole("group", { name: "Bienvenue dans Harvey." });
    const stack = banner.parentElement?.parentElement as HTMLElement;
    expect(stack).toHaveClass("flex-col", "gap-2");
    expect(stack.contains(welcomeBanner)).toBe(true);
    expect(welcomeBanner.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
