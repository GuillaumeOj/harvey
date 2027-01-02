// The whole app on a contact page, over `FakeContacts`.
import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { mockWindows } from "@tauri-apps/api/mocks";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, vi } from "vitest";
import { createAppRouter } from "@/app/routes";
import { resetRegistry } from "@/components/editor/autosave/registry";
import { resetToasts } from "@/components/ui-kit/toast/store";
import { RestoreGate } from "@/features/backup/RestoreGate";
import { resetFieldAutosaves } from "@/features/contacts/autosave/fieldAutosave";
import { registerContactModals } from "@/features/contacts/create/register";
import { resetGone } from "@/features/contacts/gone";
import { resetListViewState } from "@/features/contacts/listViewState";
import { BackupCommandsProvider, MAIN_BACKUP_COMMANDS } from "@/lib/backup/commands";
import { createQueryClient } from "@/lib/query/client";
import { useEntityChangedInvalidation } from "@/lib/query/entityEvents";
import { MAIN_SETTINGS_COMMANDS, SettingsCommandsProvider } from "@/lib/settings";
import { teardownTauriMocks, unmount } from "./tauri";

/**
 * The notes of a contact page are loaded on demand, with the editor: several seconds the first time. Loaded before the
 * tests of every file that uses this helper, or the end of it would update the page outside `act`, in any of them.
 */
beforeAll(() => import("@/features/contacts/detail/NotesSection"), 30_000);

function Invalidation() {
  useEntityChangedInvalidation();
  return null;
}

/**
 * `settled`: the page mounts once the app has read everything again, as it does 100 ms after it starts to listen
 * (`useEntityChangedInvalidation`). For a test whose first read fails: that second read would repair the page.
 *
 * `withRestore`: under the `RestoreGate`, as in `main.tsx`.
 */
export async function renderContactsApp(
  path: string,
  { settled = false, withRestore = false }: { settled?: boolean; withRestore?: boolean } = {},
) {
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false, networkMode: "always" }, mutations: { networkMode: "always" } });
  const router = createAppRouter(client, createMemoryHistory({ initialEntries: [path] }));
  const page = withRestore ? (
    <RestoreGate onFreshStart={() => void router.navigate({ to: "/", replace: true })}>
      <RouterProvider router={router} />
    </RestoreGate>
  ) : (
    <RouterProvider router={router} />
  );
  const app = (withPage: boolean) => (
    <QueryClientProvider client={client}>
      <SettingsCommandsProvider commands={MAIN_SETTINGS_COMMANDS}>
        <BackupCommandsProvider commands={MAIN_BACKUP_COMMANDS}>
          <Invalidation />
          {withPage && page}
        </BackupCommandsProvider>
      </SettingsCommandsProvider>
    </QueryClientProvider>
  );
  if (settled) {
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { rerender } = render(app(false));
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
    invalidate.mockRestore();
    rerender(app(true));
  } else {
    render(app(true));
  }
  await screen.findByRole("heading", { level: 1 });
  return { client, router, user: userEvent.setup() };
}

export type User = Awaited<ReturnType<typeof renderContactsApp>>["user"];

/** Opens the « … » menu of the person shown and chooses `name`. */
export async function chooseAction(user: User, name: string) {
  await user.click(await screen.findByRole("button", { name: "Actions sur la personne" }));
  await user.click(await screen.findByRole("menuitem", { name }));
}

/**
 * jsdom has no layout: a list's grid, or a column of the kanban, gets a 600 px viewport and `width()` px. Undone by
 * `vi.restoreAllMocks`.
 */
export function stubGridViewport(width: () => number = () => 1200): void {
  const scrolls = (el: HTMLElement) => el.getAttribute("role") === "grid" || el.hasAttribute("data-board-cards");
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return scrolls(this) ? 600 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return scrolls(this) ? width() : 0;
  });
}

/** Registers the quick-create modals; returns the teardown of the test. */
export function setUpContactsApp(): () => Promise<void> {
  window.innerWidth = 1200;
  mockWindows("main");
  const unregister = registerContactModals();
  return async () => {
    unmount();
    // The registry of the modals is module state: it outlives the render.
    unregister();
    resetListViewState();
    resetFieldAutosaves();
    resetRegistry();
    resetGone();
    resetToasts();
    await teardownTauriMocks();
  };
}

/** What a list page shows. */
export const grid = () => screen.getByRole("grid");
export const bodyRows = () => within(grid()).queryAllByRole("row").slice(1);
/** The first cell of every row shown, in order. */
export const names = () =>
  bodyRows().map((row) => row.querySelector('[data-column-id="name"]')?.textContent ?? "(no name)");
export const expectNames = (...expected: string[]) => waitFor(() => expect(names()).toEqual(expected));
export const header = (name: string) => within(grid()).getByRole("button", { name });
export const search = () => screen.getByRole("textbox", { name: "Rechercher dans la liste" });
export const archivedSwitch = () => screen.getByRole("switch", { name: "Afficher les archivés" });
export const press = (key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key, metaKey: true, ...init });
  });

/** For what waits on a duplicate check, which comes 300 ms after the last change: room for a loaded machine. */
export const CHECKED = { timeout: 5000 };

/** Lets real time pass: a debounce, an answer. */
export const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
