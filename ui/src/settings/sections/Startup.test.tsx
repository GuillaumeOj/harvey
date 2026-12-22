import type { QueryClient } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginItemStatus } from "@/bindings";
import { createQueryClient } from "@/lib/query/client";
import { AnnounceContext, MaintenanceContext } from "../context";
import { SAVED_FADE_MS, SAVED_VISIBLE_MS } from "../SavedFeedback";
import { BUSY_VISIBLE_AFTER_MS } from "../startup/useLoginItem";
import { renderSettings } from "../testing";
import { SectionBoundary } from "./ReadError";
import { Startup } from "./Startup";

const N = "\u00a0";
const LABEL = "Ouvrir Harvey à la connexion";
const HELP = "Harvey s’ouvre tout seul quand vous ouvrez votre session sur ce Mac.";
const OPEN = `Ouvrir les Réglages${N}Système`;
const SAVED_ANNOUNCE = `${LABEL}${N}: enregistré`;
// `toHaveTextContent` turns the no-break space into a plain one.
const FAILED = `macOS n’a pas pu modifier ce réglage. Réessayez, ou passez par les Réglages Système.`;
const NOT_FOUND = /macOS ne parvient pas à vérifier/;

/** What the next reads answer; an `Error`-like object is thrown. */
let status: LoginItemStatus | { kind: "storage" | "internal" };
let set: (enabled: boolean) => unknown;
let open: () => unknown;
let calls: [string, unknown][];
let announced: string[];

beforeEach(() => {
  status = "enabled";
  calls = [];
  announced = [];
  set = (enabled) => {
    status = enabled ? "enabled" : "not_registered";
    return status;
  };
  open = () => null;
  mockIPC((cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === "login_item_status") {
      if (typeof status !== "string") throw status;
      return status;
    }
    if (cmd === "login_item_set") return set((args as { enabled: boolean }).enabled);
    if (cmd === "login_item_open_settings") return open();
  });
});
afterEach(() => {
  cleanup();
  clearMocks();
  vi.useRealTimers();
});

const throwing = (kind: string) => () => {
  throw { kind };
};
/** An answer the test releases when it wants. */
function deferred() {
  let release: (value: unknown) => void = () => {};
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release: (value: unknown) => act(async () => release(value)) };
}

const reads = () => calls.filter(([cmd]) => cmd === "login_item_status").length;
const sets = () => calls.filter(([cmd]) => cmd === "login_item_set").map(([, args]) => args);
const toggle = () => screen.getByRole("switch", { name: LABEL });
const ready = () => screen.findByRole("switch", { name: LABEL });
const button = () => screen.queryByRole("button", { name: OPEN });
const focusWindow = () => act(async () => void window.dispatchEvent(new Event("focus")));

function renderStartup({ maintenance = false, client }: { maintenance?: boolean; client?: QueryClient } = {}) {
  return renderSettings(
    <MaintenanceContext value={{ active: maintenance, markActive: () => {} }}>
      <AnnounceContext value={(message) => announced.push(message)}>
        <SectionBoundary resetKey="startup" onReset={() => {}} onRetry={() => {}}>
          <Startup />
        </SectionBoundary>
      </AnnounceContext>
    </MaintenanceContext>,
    client,
  );
}

async function renderWith(initial: LoginItemStatus) {
  status = initial;
  const view = renderStartup();
  await ready();
  return view;
}

describe("Démarrage: states", () => {
  it("shows the intro and a skeleton while the first read is pending", async () => {
    renderStartup();
    expect(screen.getByText(/Fermer la fenêtre ne quitte pas Harvey/)).toBeInTheDocument();
    expect(screen.getByText("Chargement des réglages")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();
    await ready();
    expect(screen.queryByText("Chargement des réglages")).toBeNull();
  });

  it("enabled: the switch is on, with its help and nothing under it", async () => {
    await renderWith("enabled");
    expect(screen.getByRole("group", { name: "Ouverture de Harvey" })).toBeInTheDocument();
    expect(toggle()).toBeChecked();
    expect(toggle()).toHaveAccessibleDescription(HELP);
    expect(toggle()).not.toHaveAttribute("aria-disabled");
    expect(button()).toBeNull();
    expect(announced).toEqual([]);
  });

  it.each(["not_registered", "not_found"] as const)("%s: the switch is off, without any error", async (initial) => {
    await renderWith(initial);
    expect(toggle()).not.toBeChecked();
    expect(screen.queryByText(NOT_FOUND)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(button()).toBeNull();
  });

  it("requires approval: the switch is on, with the notice and a button opening System Settings", async () => {
    await renderWith("requires_approval");
    expect(toggle()).toBeChecked();
    expect(screen.getByText("En attente de votre autorisation")).toBeInTheDocument();
    expect(toggle()).toHaveAccessibleDescription(
      new RegExp(`^${HELP} En attente de votre autorisation Autorisez Harvey`),
    );
    await userEvent.click(button() as HTMLElement);
    expect(calls.at(-1)?.[0]).toBe("login_item_open_settings");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(announced).toEqual([]);
  });

  it("unavailable: the switch is off and locked but focusable, with the reason", async () => {
    await renderWith("unavailable");
    expect(toggle()).not.toBeChecked();
    expect(toggle()).toHaveAttribute("aria-disabled", "true");
    expect(toggle()).toBeEnabled();
    expect(toggle()).toHaveClass("opacity-50");
    expect(toggle()).toHaveAccessibleDescription(/Disponible uniquement pour l’application installée/);
    await userEvent.click(toggle());
    expect(sets()).toEqual([]);
    expect(button()).toBeNull();
  });

  it("read error: the error block replaces the section, and « Réessayer » reads again", async () => {
    status = { kind: "internal" };
    renderStartup();
    const retry = await screen.findByRole("button", { name: "Réessayer" });
    expect(screen.queryByText(/Fermer la fenêtre/)).toBeNull();
    status = "enabled";
    await userEvent.click(retry);
    expect(await ready()).toBeChecked();
  });

  it("stays usable in maintenance", async () => {
    status = "requires_approval";
    renderStartup({ maintenance: true });
    await ready();
    expect(toggle()).not.toHaveAttribute("aria-disabled");
    await userEvent.click(button() as HTMLElement);
    await userEvent.click(toggle());
    await waitFor(() => expect(toggle()).not.toBeChecked());
  });
});

describe("Démarrage: changing", () => {
  it("round trip: off then on, each shown from the returned status with « Enregistré »", async () => {
    await renderWith("enabled");
    await userEvent.click(toggle());
    await waitFor(() => expect(toggle()).not.toBeChecked());
    expect(screen.getByText("Enregistré")).toBeInTheDocument();
    await userEvent.click(toggle());
    await waitFor(() => expect(toggle()).toBeChecked());
    expect(sets()).toEqual([{ enabled: false }, { enabled: true }]);
    expect(announced).toEqual([SAVED_ANNOUNCE, SAVED_ANNOUNCE]);
  });

  it("is not optimistic and locks the switch; the busy text comes after 300 ms, then « Enregistré » fades", async () => {
    const answer = deferred();
    set = () => answer.promise;
    await renderWith("not_registered");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(toggle());
    await waitFor(() => expect(sets()).toHaveLength(1));
    expect(toggle()).not.toBeChecked();
    expect(toggle()).toHaveAttribute("aria-disabled", "true");
    expect(toggle()).not.toHaveClass("opacity-50");
    expect(screen.queryByText("Modification…")).toBeNull();
    fireEvent.click(toggle());
    await focusWindow();
    expect(sets()).toHaveLength(1);
    expect(reads()).toBe(1); // focus reads are ignored while busy
    await act(() => vi.advanceTimersByTimeAsync(BUSY_VISIBLE_AFTER_MS));
    expect(screen.getByText("Modification…")).toBeInTheDocument();
    expect(toggle()).toHaveClass("opacity-50");

    await answer.release("enabled");
    await waitFor(() => expect(toggle()).toBeChecked());
    expect(screen.queryByText("Modification…")).toBeNull();
    expect(toggle()).not.toHaveAttribute("aria-disabled");
    expect(screen.getByText("Enregistré")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(SAVED_VISIBLE_MS + SAVED_FADE_MS + 1));
    expect(screen.queryByText("Enregistré")).toBeNull();
  });

  it("turning on may end waiting for approval: the notice is the feedback", async () => {
    set = () => "requires_approval";
    await renderWith("not_registered");
    await userEvent.click(toggle());
    await screen.findByText("En attente de votre autorisation");
    expect(toggle()).toBeChecked();
    expect(screen.queryByText("Enregistré")).toBeNull();
    expect(announced).toEqual([expect.stringMatching(/^En attente de votre autorisation\. Autorisez Harvey/)]);
  });

  it("turning off may end in not_found: that is off, saved", async () => {
    set = () => "not_found";
    await renderWith("enabled");
    await userEvent.click(toggle());
    await waitFor(() => expect(toggle()).not.toBeChecked());
    expect(screen.getByText("Enregistré")).toBeInTheDocument();
    expect(screen.queryByText(NOT_FOUND)).toBeNull();
  });

  it("turning on ending in not_found: the text is announced, not an alert, and retrying clears it", async () => {
    set = () => "not_found";
    await renderWith("not_registered");
    await userEvent.click(toggle());
    await screen.findByText(NOT_FOUND);
    expect(toggle()).not.toBeChecked();
    expect(toggle()).toHaveAccessibleDescription(NOT_FOUND);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(announced).toEqual([expect.stringMatching(NOT_FOUND)]);
    expect(button()).not.toBeNull();
    set = () => "enabled";
    await userEvent.click(toggle());
    await waitFor(() => expect(toggle()).toBeChecked());
    expect(screen.queryByText(NOT_FOUND)).toBeNull();
    expect(button()).toBeNull();
  });

  it("turning on ending in unavailable shows that state only", async () => {
    set = () => "unavailable";
    await renderWith("not_registered");
    await userEvent.click(toggle());
    await screen.findByText(/Disponible uniquement/);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Enregistré")).toBeNull();
  });

  it("a failed change reads the status again and shows the error with the button, kept on blur", async () => {
    set = () => {
      status = "not_found";
      throw { kind: "login_item_failed" };
    };
    await renderWith("enabled");
    await userEvent.click(toggle());
    expect(await screen.findByRole("alert")).toHaveTextContent(FAILED);
    expect(toggle()).not.toBeChecked();
    expect(toggle()).not.toHaveAttribute("aria-disabled");
    expect(screen.queryByText(NOT_FOUND)).toBeNull();
    expect(announced).toEqual([]);
    fireEvent.blur(toggle());
    await userEvent.click(button() as HTMLElement);
    expect(screen.getByRole("alert")).toHaveTextContent(FAILED);
  });

  it("keeps the previous position when the read after a failure fails too", async () => {
    set = () => {
      status = { kind: "internal" };
      throw { kind: "storage" };
    };
    await renderWith("enabled");
    await userEvent.click(toggle());
    expect(await screen.findByRole("alert")).toHaveTextContent("L’enregistrement a échoué. Réessayez.");
    expect(toggle()).toBeChecked();
  });

  it.each([
    [true, "not_registered", "not_registered"],
    [false, "enabled", "enabled"],
  ] as const)("asking %s and getting %s back is a failure", async (_asked, initial, result) => {
    set = () => result;
    await renderWith(initial);
    await userEvent.click(toggle());
    expect(await screen.findByRole("alert")).toHaveTextContent(FAILED);
  });

  it("a failure that leaves approval pending keeps the notice, the error under it, and one button", async () => {
    set = throwing("login_item_failed");
    await renderWith("requires_approval");
    await userEvent.click(toggle());
    expect(await screen.findByRole("alert")).toHaveTextContent(FAILED);
    expect(screen.getByText("En attente de votre autorisation")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: OPEN })).toHaveLength(1);
    expect(toggle()).toHaveAccessibleDescription(/En attente.*macOS n’a pas pu/);
  });

  it("shows why System Settings could not be opened", async () => {
    open = throwing("internal");
    await renderWith("requires_approval");
    await userEvent.click(button() as HTMLElement);
    expect(await screen.findByRole("alert")).toHaveTextContent("Une erreur inattendue est survenue.");
  });
});

describe("Démarrage: coming back to the window", () => {
  it("reads again on focus and when the page becomes visible, silently when nothing changed", async () => {
    await renderWith("enabled");
    await focusWindow();
    await waitFor(() => expect(reads()).toBe(2));
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(reads()).toBe(3));
    expect(screen.queryByText("Enregistré")).toBeNull();
    expect(announced).toEqual([]);
  });

  it("shows an approval given meanwhile, announces it and moves the focused button's focus to the switch", async () => {
    await renderWith("requires_approval");
    act(() => (button() as HTMLElement).focus());
    status = "enabled";
    await focusWindow();
    await waitFor(() => expect(button()).toBeNull());
    expect(toggle()).toHaveFocus();
    expect(announced).toEqual(["Harvey s’ouvrira à la connexion."]);
  });

  it("announces each change, but not a move between the two off statuses", async () => {
    await renderWith("enabled");
    for (const next of ["not_registered", "not_found", "requires_approval", "not_found"] as const) {
      status = next;
      const before = reads();
      await focusWindow();
      await waitFor(() => expect(reads()).toBeGreaterThan(before));
      await waitFor(() =>
        next === "requires_approval"
          ? expect(button()).not.toBeNull()
          : expect(toggle()).toHaveAttribute("aria-checked", "false"),
      );
    }
    expect(announced).toEqual([
      "Harvey ne s’ouvrira pas à la connexion.",
      expect.stringMatching(/^En attente/),
      "Harvey ne s’ouvrira pas à la connexion.",
    ]);
  });

  it("clears an error when the status changed, keeps it otherwise or when the read fails", async () => {
    set = throwing("login_item_failed");
    await renderWith("enabled");
    await userEvent.click(toggle());
    await screen.findByRole("alert");
    await focusWindow();
    status = { kind: "internal" };
    await focusWindow();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(toggle()).toBeChecked();
    status = "not_registered";
    await focusWindow();
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(toggle()).not.toBeChecked();
  });

  it("takes a status read by another refetch into account", async () => {
    set = throwing("login_item_failed");
    const { client } = await renderWith("enabled");
    await userEvent.click(toggle());
    await screen.findByRole("alert");
    status = "requires_approval";
    await act(() => client.invalidateQueries());
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(announced).toEqual([expect.stringMatching(/^En attente/)]);
  });

  it("drops a read started before a change", async () => {
    await renderWith("enabled");
    const late = deferred();
    mockIPC((cmd) => {
      if (cmd === "login_item_status") return late.promise;
      if (cmd === "login_item_set") return "not_registered";
    });
    await focusWindow();
    await userEvent.click(toggle());
    await waitFor(() => expect(toggle()).not.toBeChecked());
    await late.release("enabled");
    expect(toggle()).not.toBeChecked();
  });
});

describe("Démarrage: coming back to the section", () => {
  /** What leaving the section lasts at least: a `gcTime` of 0 removes the query on the next timer. */
  const leave = async (view: { unmount: () => void }) => {
    view.unmount();
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  };

  it("reads again after a focus read, and never shows the old status", async () => {
    const client = createQueryClient();
    const view = renderStartup({ client });
    await ready();
    await focusWindow();
    await waitFor(() => expect(reads()).toBe(2));
    await leave(view);

    status = "not_registered"; // turned off in System Settings
    renderStartup({ client });
    expect(screen.queryByRole("switch")).toBeNull();
    expect(await ready()).not.toBeChecked();
    expect(reads()).toBe(3);
  });

  it("shows the result of a change that was still running when the section was left", async () => {
    const answer = deferred();
    set = () => answer.promise;
    status = "enabled";
    const client = createQueryClient();
    const view = renderStartup({ client });
    await userEvent.click(await ready());
    await waitFor(() => expect(sets()).toHaveLength(1));
    await leave(view);

    renderStartup({ client });
    expect(await ready()).toBeChecked(); // the change is not done yet
    status = "not_registered";
    await answer.release("not_registered");
    await waitFor(() => expect(toggle()).not.toBeChecked());

    // It arrived after the section was opened again: announced once, and later reads are compared with it.
    const before = reads();
    await focusWindow();
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(announced).toEqual(["Harvey ne s’ouvrira pas à la connexion."]);
  });
});
