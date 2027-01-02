import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { mockIPC } from "@tauri-apps/api/mocks";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { HarveyEntity, NavigationTarget } from "@/bindings";
import { useRichTextAutosave } from "@/components/editor/autosave/useRichTextAutosave";
import { FocusMode } from "@/components/editor/focus/FocusMode";
import type { EditorDocument } from "@/components/editor/schema";
import { OnboardingGate } from "@/features/onboarding";
import { info, makeState } from "@/features/onboarding/testing";
import { BackupCommandsProvider, MAIN_BACKUP_COMMANDS } from "@/lib/backup/commands";
import { events } from "@/lib/ipc";
import { MAIN_SETTINGS_COMMANDS, SettingsCommandsProvider } from "@/lib/settings";
import { doc, texts } from "@/test/autosave";
import { clientRecord } from "@/test/clients";
import { company, person } from "@/test/contacts";
import { defaultAnswer } from "@/test/defaults";
import { typeAtEnd } from "@/test/editor";
import { matter } from "@/test/matters";
import { teardownTauriMocks } from "@/test/tauri";
import { createAppRouter } from "./routes";
import { AppShell } from "./shell/AppShell";
import { dispatchShortcut } from "./shortcuts";

const ID = "01928f3a-7c1e-7b2a-9c4d-5e6f7a8b9c0d";

/** What Rust holds: the pending target, taken once. */
let pending: NavigationTarget | null = null;
let takes = 0;
let takeAnswer: () => unknown;
let fullscreen: boolean[] = [];
let onboarding = makeState([info("welcome", "completed"), info("done", "completed")]);

// A link to a contact opens its page, whose notes are loaded on demand, with the editor: several seconds the first
// time. Loaded before the tests, or the end of it would update the page outside `act`.
beforeAll(() => import("@/features/contacts/detail/NotesSection"), 30_000);

beforeEach(() => {
  window.innerWidth = 1200;
  pending = null;
  takes = 0;
  saved = vi.fn();
  fullscreen = [];
  onboarding = makeState([info("welcome", "completed"), info("done", "completed")]);
  takeAnswer = () => {
    const target = pending;
    pending = null;
    return target;
  };
  mockIPC(
    (cmd, args) => {
      if (cmd === "navigation_take") {
        takes += 1;
        return takeAnswer();
      }
      if (cmd === "onboarding_state") return onboarding;
      if (cmd === "window_focus_fullscreen") {
        const { enter } = args as { enter: boolean };
        fullscreen.push(enter);
        return { fullscreen: enter, transition: false };
      }
      // The record of the page a link leads to.
      const { id } = (args ?? {}) as { id: string };
      if (cmd === "person_get") return person({ id });
      if (cmd === "company_get") return company({ id });
      if (cmd === "client_get") return clientRecord({ id });
      if (cmd === "matter_get") return matter({ id });
      return defaultAnswer(cmd);
    },
    { shouldMockEvents: true },
  );
});
afterEach(async () => {
  await teardownTauriMocks();
  vi.restoreAllMocks();
});

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

// biome-ignore lint/suspicious/noExplicitAny: the app's router and the test's one have different route trees.
function renderRouter(router: any, queryClient: QueryClient, gate = false) {
  const app = (
    <BackupCommandsProvider commands={MAIN_BACKUP_COMMANDS}>
      <RouterProvider router={router} />
    </BackupCommandsProvider>
  );
  return render(
    <QueryClientProvider client={queryClient}>
      <SettingsCommandsProvider commands={MAIN_SETTINGS_COMMANDS}>
        {gate ? <OnboardingGate>{app}</OnboardingGate> : app}
      </SettingsCommandsProvider>
    </QueryClientProvider>,
  );
}

async function renderApp(path = "/", gate = false) {
  const queryClient = client();
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [path] }));
  renderRouter(router, queryClient, gate);
  await screen.findByRole("heading", { level: 1 });
  return router;
}

/** A `harvey://` link reaches Rust. */
async function arrive(entity: HarveyEntity) {
  pending = { entity, id: ID };
  await act(() => events.navigationRequested.emit());
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

describe("useHarveyNavigation", () => {
  it("takes a target that was waiting before the shell mounted", async () => {
    pending = { entity: "client", id: ID };
    const router = await renderApp();
    await waitFor(() => expect(router.state.location.pathname).toBe(`/clients/${ID}`));
  });

  it.each([
    ["person", "personnes"],
    ["company", "societes"],
    ["client", "clients"],
    ["matter", "dossiers"],
  ] as const)("takes on each event: %s", async (entity, segment) => {
    const router = await renderApp();
    await waitFor(() => expect(takes).toBe(1));
    expect(router.state.location.pathname).toBe("/");
    await arrive(entity);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/${segment}/${ID}`));
    expect(takes).toBe(2);
  });

  it("stays on the page when there is nothing to take, or the take fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const router = await renderApp("/temps");
    await waitFor(() => expect(takes).toBe(1));
    takeAnswer = () => {
      throw { kind: "internal" };
    };
    await arrive("client");
    await waitFor(() => expect(warn).toHaveBeenCalledWith("navigation_take: internal"));
    expect(router.state.location.pathname).toBe("/temps");
  });

  it("does not take while a modal is open, and does when the last one closes", async () => {
    const router = await renderApp();
    await waitFor(() => expect(takes).toBe(1));
    act(() => void dispatchShortcut("shortcuts_help", "keyboard"));
    await screen.findByRole("dialog");
    await arrive("matter");
    await settle();
    expect(takes).toBe(1);
    expect(router.state.location.pathname).toBe("/");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(router.state.location.pathname).toBe(`/dossiers/${ID}`));
  });

  it("holds a target taken just as a modal opens", async () => {
    const router = await renderApp();
    await waitFor(() => expect(takes).toBe(1));
    let answer: (target: NavigationTarget | null) => void = () => {};
    takeAnswer = () => new Promise((resolve) => (answer = resolve));
    await arrive("person");
    act(() => void dispatchShortcut("shortcuts_help", "keyboard"));
    await screen.findByRole("dialog");
    await act(async () => answer(pending));
    await settle();
    expect(router.state.location.pathname).toBe("/");
    takeAnswer = () => null;
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(router.state.location.pathname).toBe(`/personnes/${ID}`));
  });

  it("closes the narrow window's sidebar overlay on the way", async () => {
    window.innerWidth = 800;
    await renderApp();
    await waitFor(() => expect(takes).toBe(1));
    act(() => void dispatchShortcut("toggle_sidebar", "keyboard"));
    expect(screen.getByTestId("sidebar-scrim")).toBeInTheDocument();
    await arrive("client");
    await waitFor(() => expect(screen.queryByTestId("sidebar-scrim")).not.toBeInTheDocument());
  });

  it("is not mounted during onboarding: the target waits in Rust", async () => {
    onboarding = makeState();
    pending = { entity: "client", id: ID };
    await renderApp("/", true);
    await settle();
    expect(takes).toBe(0);
    expect(pending).not.toBeNull();
  });
});

/** What the editor page's autosave saved. */
let saved = vi.fn<(document: EditorDocument | null) => void>();

function EditorPage() {
  const autosave = useRichTextAutosave({
    recordKey: "note:link",
    value: doc("A"),
    baseUpdatedAt: "t0",
    debounceMs: 1000,
    save: async (document) => {
      saved(document);
      return { updatedAt: "t1" };
    },
    fetchLatest: async () => ({ document: doc("A"), updatedAt: "t0" }),
  });
  return (
    <>
      <h1 tabIndex={-1}>Note</h1>
      <FocusMode {...autosave.editorProps} status={autosave.status} ariaLabel="Note" />
    </>
  );
}

describe("a link while an editor is open", () => {
  async function renderEditor() {
    const root = createRootRoute({ component: AppShell });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/", component: EditorPage }),
        createRoute({
          getParentRoute: () => root,
          path: "/clients/$id",
          component: () => <h1 tabIndex={-1}>Client</h1>,
        }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    renderRouter(router, client());
    await screen.findByRole("textbox", { name: "Note" });
    await waitFor(() => expect(takes).toBe(1));
  }

  it("flushes the unsaved text", async () => {
    await renderEditor();
    typeAtEnd(screen.getByRole("textbox", { name: "Note" }), " modifié");
    expect(saved).not.toHaveBeenCalled();
    await arrive("client");
    await screen.findByRole("heading", { name: "Client" });
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(texts(saved.mock.calls[0]?.[0] ?? null)).toEqual(["A modifié"]);
  });

  it("from focus mode leaves the shell usable and leaves full screen", async () => {
    await renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Mode concentration" }));
    expect(document.querySelector("[data-app-shell] [inert]")).not.toBeNull();
    await arrive("client");
    await screen.findByRole("heading", { name: "Client" });
    expect(document.querySelector("[inert]")).toBeNull();
    await waitFor(() => expect(fullscreen).toEqual([true, false]));
    // The shortcuts focus mode held are live again.
    expect(dispatchShortcut("toggle_sidebar", "keyboard")).toBe(true);
  });
});
