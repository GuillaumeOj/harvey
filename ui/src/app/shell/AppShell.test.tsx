import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { mockIPC } from "@tauri-apps/api/mocks";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { Rocket } from "lucide-react";
import { useForm } from "react-hook-form";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { inertAround } from "@/components/editor/focus/shell-inert";
import { openQuickCreate, QuickCreateModal, registerQuickCreateModal, TextField, toast } from "@/components/ui-kit";
import { useAnnounce } from "@/components/ui-kit/announce";
import { resetToasts } from "@/components/ui-kit/toast/store";
import { BackupCommandsProvider, MAIN_BACKUP_COMMANDS } from "@/lib/backup/commands";
import { BACKUP_STATUS_KEY } from "@/lib/backup/status";
import { events } from "@/lib/ipc";
import { MAIN_SETTINGS_COMMANDS, SettingsCommandsProvider } from "@/lib/settings";
import { makeStatus, settle } from "@/test/backup";
import { DEFAULT_SETTINGS, defaultAnswer } from "@/test/defaults";
import { matter } from "@/test/matters";
import { teardownTauriMocks } from "@/test/tauri";
import { registerQuickCreate } from "../quickCreate";
import { createAppRouter } from "../routes";
import { usePageNew } from "../shortcuts";
import { registerToolbarSlot } from "../slots";
import { NARROW_BREAKPOINT_PX } from "./AppShell";

beforeAll(() => {
  // Radix needs these; jsdom has none of them.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

let stored = false;
let updates: unknown[] = [];

function mockBackend() {
  mockIPC(
    (cmd, args) => {
      if (cmd === "main__settings_get") return { ...DEFAULT_SETTINGS, "ui.sidebar_collapsed": stored };
      if (cmd === "main__settings_update") {
        updates.push(args);
        stored = (args as { value: boolean }).value;
        return null;
      }
      if (cmd === "matter_get") return matter({ id: (args as { id: string }).id });
      return defaultAnswer(cmd);
    },
    { shouldMockEvents: true },
  );
}

function setWidth(width: number) {
  act(() => {
    window.innerWidth = width;
    window.dispatchEvent(new Event("resize"));
  });
}

async function renderApp(path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createAppRouter(client, createMemoryHistory({ initialEntries: [path] }));
  render(
    <QueryClientProvider client={client}>
      <SettingsCommandsProvider commands={MAIN_SETTINGS_COMMANDS}>
        <BackupCommandsProvider commands={MAIN_BACKUP_COMMANDS}>
          <RouterProvider router={router} />
        </BackupCommandsProvider>
      </SettingsCommandsProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { level: 1 });
  return { client, router, user: userEvent.setup() };
}

const heading = () => screen.getByRole("heading", { level: 1 });
const nav = () => screen.getByRole("navigation", { name: "Navigation principale" });
const toolbar = () => screen.getByRole("toolbar", { name: "Barre d’outils" });
const press = (key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key, metaKey: true, ...init });
  });

beforeEach(() => {
  stored = false;
  updates = [];
  window.innerWidth = 1200;
  mockBackend();
});
afterEach(async () => {
  await teardownTauriMocks(); // unmounts (and unlistens) before the mocked event bus goes away
  resetToasts();
});

describe("AppShell", () => {
  it("renders the landmarks, the dashboard and the page title", async () => {
    await renderApp();
    expect(heading()).toHaveTextContent("Tableau de bord");
    // `/` is the dashboard (#45), not a placeholder.
    expect(screen.queryByText("Bientôt disponible")).not.toBeInTheDocument();
    expect(screen.getByRole("main", { name: "Contenu" })).toContainElement(heading());
    expect(
      within(nav())
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual([
      "Tableau de bord",
      "Clients",
      "Prospects",
      "Dossiers",
      "Personnes",
      "Sociétés",
      "Temps",
      "Facturation",
      "Agenda",
    ]);
    expect(within(nav()).getByRole("button", { name: "Réglages (⌘,)" })).toBeInTheDocument();
    expect(within(toolbar()).getByRole("button", { name: "Rechercher (⌘K)" })).toBeInTheDocument();
    expect(document.title).toBe("Tableau de bord · Harvey");
    expect(document.querySelector("[data-app-shell]")).not.toBeNull();
    // Overlay title bar: the toolbar strip and the sidebar header are the window's drag regions.
    expect(toolbar()).toHaveAttribute("data-tauri-drag-region");
    expect(screen.getByTestId("sidebar").querySelector("[data-tauri-drag-region]")).not.toBeNull();
  });

  it.each([
    ["/temps", "Temps"],
    ["/facturation", "Facturation"],
    ["/agenda", "Agenda"],
    ["/validations", "Validations Claude"],
  ])("%s shows the « %s » placeholder", async (path, title) => {
    await renderApp(path);
    expect(heading()).toHaveTextContent(title);
    expect(screen.getByText("Bientôt disponible")).toBeInTheDocument();
  });

  it("highlights the section of a detail route, and nothing on /validations", async () => {
    const { router } = await renderApp("/dossiers/2026-0042");
    expect(within(nav()).getByRole("link", { name: "Dossiers" })).toHaveAttribute("aria-current", "page");
    expect(within(nav()).getByRole("link", { name: "Tableau de bord" })).not.toHaveAttribute("aria-current");
    await act(() => router.navigate({ to: "/validations" }));
    expect(within(nav()).queryByRole("link", { current: "page" })).toBeNull();
  });

  it("shows « Page introuvable » for an unknown path, with a link back to the dashboard", async () => {
    const { user } = await renderApp("/nulle-part");
    expect(heading()).toHaveTextContent("Page introuvable");
    expect(within(nav()).queryByRole("link", { current: "page" })).toBeNull();
    await user.click(screen.getByRole("link", { name: "Retour au tableau de bord" }));
    await waitFor(() => expect(heading()).toHaveTextContent("Tableau de bord"));
  });

  it("navigates from the sidebar, moves the active state and focuses the new heading", async () => {
    const { user } = await renderApp();
    expect(heading()).not.toHaveFocus();
    await user.click(within(nav()).getByRole("link", { name: "Clients" }));
    await waitFor(() => expect(heading()).toHaveTextContent("Clients"));
    expect(within(nav()).getByRole("link", { name: "Clients" })).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(heading()).toHaveFocus());
    expect(document.title).toBe("Clients · Harvey");
  });

  it("the skip link is the first tab stop and focuses the heading", async () => {
    const { user } = await renderApp();
    await user.tab();
    const skip = screen.getByRole("button", { name: "Aller au contenu" });
    expect(skip).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(heading()).toHaveFocus();
  });

  it("mounts the toaster once: a toast from anywhere shows in the shell, ⌥⌘T reaches it", async () => {
    await renderApp();
    act(() => void toast.success("Client créé"));
    expect(screen.getByRole("region", { name: /Notifications/ })).toHaveTextContent("Client créé");
    fireEvent.keyDown(window, { key: "†", code: "KeyT", altKey: true, metaKey: true });
    expect(screen.getByRole("button", { name: "Fermer la notification" })).toHaveFocus();
  });

  it("Réglages is an action, never active", async () => {
    const { user } = await renderApp();
    await user.click(screen.getByRole("button", { name: "Réglages (⌘,)" }));
    expect(heading()).toHaveTextContent("Tableau de bord");
  });
});

describe("sidebar collapse", () => {
  it("writes ui.sidebar_collapsed from a wide window and shows icons only", async () => {
    const { user } = await renderApp();
    await user.click(screen.getByRole("button", { name: "Masquer la barre latérale" }));
    expect(updates).toEqual([{ key: "ui.sidebar_collapsed", value: true }]);
    await screen.findByRole("button", { name: "Afficher la barre latérale" });
    expect(within(nav()).getByText("Clients")).toHaveClass("sr-only");
    await user.click(screen.getByRole("button", { name: "Afficher la barre latérale" }));
    expect(updates).toHaveLength(2);
    await screen.findByRole("button", { name: "Masquer la barre latérale" });
  });

  it("collapsed: the toolbar spans the window, drag-region and traffic-light zone, and the rail has no header", async () => {
    stored = true;
    await renderApp();
    await screen.findByRole("button", { name: "Afficher la barre latérale" });
    expect(toolbar()).toHaveClass("col-span-2", "pl-[80px]");
    expect(toolbar()).toHaveAttribute("data-tauri-drag-region");
    expect(screen.getByTestId("sidebar").querySelector("[data-tauri-drag-region]")).toBeNull();
  });

  it("keeps the shell root transparent so the window vibrancy shows behind the sidebar", async () => {
    await renderApp();
    expect(document.querySelector("[data-app-shell]")).not.toHaveClass("bg-background");
    expect(screen.getByRole("main")).toHaveClass("bg-background");
    expect(toolbar()).toHaveClass("bg-background");
  });

  it("expanded: the toolbar sits right of the sidebar, whose header holds only the traffic lights", async () => {
    await renderApp();
    expect(screen.getByTestId("sidebar").querySelector("[data-tauri-drag-region]")).toBeEmptyDOMElement();
    expect(toolbar()).not.toHaveClass("col-span-2");
    expect(toolbar()).toHaveClass("col-start-2");
  });

  it("starts collapsed from the stored setting, with a tooltip on a focused item", async () => {
    stored = true;
    const { user } = await renderApp();
    await screen.findByRole("button", { name: "Afficher la barre latérale" });
    await user.tab(); // skip link
    await user.tab(); // Tableau de bord
    await user.tab(); // Clients
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Clients⌘2");
  });

  it("keeps focus on the same link when the sidebar collapses under it", async () => {
    const { user } = await renderApp();
    const clients = within(nav()).getByRole("link", { name: "Clients" });
    clients.focus();
    press("s", { ctrlKey: true });
    await screen.findByRole("button", { name: "Afficher la barre latérale" });
    expect(within(nav()).getByRole("link", { name: "Clients" })).toBe(clients);
    expect(clients).toHaveFocus();
    await user.keyboard("{Escape}");
  });

  it("two quick toggles collapse then expand (the second reads the first, optimistically)", async () => {
    const { user } = await renderApp();
    await user.click(screen.getByRole("button", { name: "Masquer la barre latérale" }));
    await user.click(screen.getByRole("button", { name: "Afficher la barre latérale" }));
    expect(updates).toEqual([
      { key: "ui.sidebar_collapsed", value: true },
      { key: "ui.sidebar_collapsed", value: false },
    ]);
  });

  it("shows the tooltip in the expanded sidebar only on a truncated label", async () => {
    const { user } = await renderApp();
    const label = within(nav()).getByText("Facturation");
    vi.spyOn(label, "scrollWidth", "get").mockReturnValue(200);
    vi.spyOn(label, "clientWidth", "get").mockReturnValue(100);
    await user.hover(within(nav()).getByRole("link", { name: "Agenda" }));
    await settle(500);
    expect(screen.queryByRole("tooltip")).toBeNull();
    await user.hover(within(nav()).getByRole("link", { name: "Facturation" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Facturation⌘8");
  });

  it("⌃⌘S toggles it", async () => {
    await renderApp();
    press("s", { ctrlKey: true });
    await waitFor(() => expect(updates).toEqual([{ key: "ui.sidebar_collapsed", value: true }]));
  });

  describe("narrow window", () => {
    beforeEach(() => {
      window.innerWidth = NARROW_BREAKPOINT_PX - 1;
    });

    it("is collapsed whatever the setting says, and toggles an overlay without writing it", async () => {
      const { user } = await renderApp("/clients");
      const toggle = screen.getByRole("button", { name: "Afficher la barre latérale" });
      expect(screen.queryByText("Harvey")).toBeNull();
      await user.click(toggle);
      expect(screen.getByTestId("sidebar")).toHaveAttribute("data-overlay");
      expect(within(nav()).getByRole("link", { name: "Clients" })).toHaveFocus();
      // The overlay is an expanded sidebar: its header holds the traffic lights, with nothing else in it.
      expect(screen.getByTestId("sidebar").querySelector("[data-tauri-drag-region]")).toBeEmptyDOMElement();
      expect(toggle).toHaveAccessibleName("Masquer la barre latérale");
      expect(updates).toEqual([]);
      await user.keyboard("{Escape}");
      expect(screen.getByTestId("sidebar")).not.toHaveAttribute("data-overlay");
      expect(toggle).toHaveFocus();
    });

    it("closes on a scrim click, on navigation, and when the window widens", async () => {
      const { user } = await renderApp();
      const toggle = screen.getByRole("button", { name: "Afficher la barre latérale" });
      await user.click(toggle);
      await user.click(screen.getByTestId("sidebar-scrim"));
      expect(screen.queryByTestId("sidebar-scrim")).toBeNull();
      expect(toggle).toHaveFocus();

      await user.click(toggle);
      await user.click(within(nav()).getByRole("link", { name: "Temps" }));
      await waitFor(() => expect(heading()).toHaveTextContent("Temps"));
      expect(screen.queryByTestId("sidebar-scrim")).toBeNull();

      await user.click(toggle);
      setWidth(1200);
      expect(screen.queryByTestId("sidebar-scrim")).toBeNull();
      expect(screen.getByRole("button", { name: "Masquer la barre latérale" })).toBeInTheDocument();
      setWidth(1000);
      expect(screen.queryByTestId("sidebar-scrim")).toBeNull();
    });
  });
});

describe("search palette and help sheet", () => {
  it("opens the palette from the trigger and returns focus to it on Esc", async () => {
    const { user } = await renderApp();
    const trigger = screen.getByRole("button", { name: "Rechercher (⌘K)" });
    await user.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Recherche" });
    expect(within(dialog).getByRole("textbox", { name: "Recherche" })).toHaveFocus();
    expect(within(dialog).getByText("La recherche arrive bientôt.")).toBeInTheDocument();
    expect(trigger).toHaveAttribute("data-open");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it("returns focus to the trigger even when the click did not focus it (WebKit)", async () => {
    const { user } = await renderApp();
    const trigger = screen.getByRole("button", { name: "Rechercher (⌘K)" });
    fireEvent.click(trigger);
    expect(trigger).not.toHaveFocus();
    await screen.findByRole("dialog", { name: "Recherche" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it("⌘K opens and closes the palette, even from its field", async () => {
    await renderApp();
    press("k");
    await screen.findByRole("dialog", { name: "Recherche" });
    press("k");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("⌘/ opens the help sheet with every shortcut, and it closes with its button", async () => {
    const { router, user } = await renderApp();
    const trigger = screen.getByRole("button", { name: "Rechercher (⌘K)" });
    trigger.focus();
    press("/");
    const dialog = await screen.findByRole("dialog", { name: "Raccourcis clavier" });
    expect(
      within(dialog)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(["Général", "Création et temps", "Page", "Navigation"]);
    const row = within(dialog).getByText("Aller à Clients").parentElement;
    expect(row).toHaveTextContent("⌘2");
    expect(within(dialog).getByText("Afficher ou masquer la barre latérale").parentElement).toHaveTextContent("⌃⌘S");
    // Page and navigation shortcuts are swallowed while it is open.
    press("2");
    expect(router.state.location.pathname).toBe("/");
    await user.click(within(dialog).getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it("⌘/ closes the help sheet again", async () => {
    await renderApp();
    press("/");
    await screen.findByRole("dialog", { name: "Raccourcis clavier" });
    press("/");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

/** A quick-create modal as a page registers it. */
function TestModal({ close }: { close: () => void }) {
  const form = useForm<{ name: string }>({ defaultValues: { name: "" } });
  return (
    <QuickCreateModal
      open
      title="nav.dossiers"
      form={form}
      onSubmit={async () => {}}
      onOpenChange={(o) => !o && close()}
    >
      <TextField name="name" label="Nom" required />
    </QuickCreateModal>
  );
}

/** A mounted page that registers its own ⌘N. */
function PageWithNew({ handler }: { handler: () => void }) {
  usePageNew(handler);
  return null;
}

describe("quick create", () => {
  it("shows the empty state", async () => {
    const { user } = await renderApp();
    const plus = screen.getByRole("button", { name: "Nouveau (⌘N)" });
    await user.click(plus);
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Aucune création disponible pour le moment." })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("⌘N then Esc returns focus to where it was, not to « + »", async () => {
    const { user } = await renderApp();
    const link = within(nav()).getByRole("link", { name: "Temps" });
    link.focus();
    press("n");
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(link).toHaveFocus());
  });

  it("runs a registered entry, opened by ⌘N", async () => {
    const run = vi.fn();
    const off = registerQuickCreate({ id: "dossier", labelKey: "nav.dossiers", icon: Rocket, run });
    onTestFinished(off);
    const { user } = await renderApp();
    press("n");
    const menu = await screen.findByRole("menu");
    await user.click(within(menu).getByRole("menuitem", { name: "Dossiers" }));
    expect(run).toHaveBeenCalledOnce();
  });

  it("a registered quick-create modal opens from the « + » menu, focus on its first field", async () => {
    const off = registerQuickCreateModal({
      id: "note",
      labelKey: "nav.dossiers",
      render: (close) => <TestModal close={close} />,
    });
    onTestFinished(off);
    const { user } = await renderApp();
    press("n");
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Dossiers" }));
    const dialog = await screen.findByRole("dialog", { name: "Dossiers" });
    await waitFor(() => expect(within(dialog).getByRole("textbox", { name: "Nom" })).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Dossiers" })).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: "Nouveau (⌘N)" })).toHaveFocus());
  });

  it("⌘N runs the page's handler instead when one is registered", async () => {
    const pageNew = vi.fn();
    const { router } = await renderApp();
    const { unmount } = render(<PageWithNew handler={pageNew} />);
    press("n");
    expect(pageNew).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
    unmount();
    expect(router.state.location.pathname).toBe("/");
  });
});

describe("shortcuts and menu", () => {
  it("⌘1…⌘9 go to the sections and focus the heading", async () => {
    const { router } = await renderApp();
    press("9");
    await waitFor(() => expect(heading()).toHaveTextContent("Agenda"));
    expect(router.state.location.pathname).toBe("/agenda");
    await waitFor(() => expect(heading()).toHaveFocus());
    press("1");
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });

  it("a menu_action event runs the same action", async () => {
    // Well past the 100 ms double-fire guard of an earlier test's ⌘/ keystroke.
    const later = Date.now() + 1000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    await renderApp();
    await act(() => events.menuAction.emit({ action: "shortcuts_help" }));
    await screen.findByRole("dialog", { name: "Raccourcis clavier" });
    vi.restoreAllMocks();
  });

  it("a menu_action toggle_sidebar writes the setting", async () => {
    await renderApp();
    await act(() => events.menuAction.emit({ action: "toggle_sidebar" }));
    await waitFor(() => expect(updates).toEqual([{ key: "ui.sidebar_collapsed", value: true }]));
  });
});

describe("toolbar slots and window state", () => {
  it("renders a registered timer chip and approvals badge, nothing otherwise", async () => {
    const offTimer = registerToolbarSlot("timer", () => <span>chip</span>);
    const offBadge = registerToolbarSlot("approvals", () => <span>badge</span>);
    await renderApp();
    expect(within(toolbar()).getByText("chip")).toBeInTheDocument();
    expect(within(toolbar()).getByText("badge")).toBeInTheDocument();
    act(() => {
      offTimer();
      offBadge();
    });
    expect(within(toolbar()).queryByText("chip")).toBeNull();
    expect(within(toolbar()).queryByText("badge")).toBeNull();
  });

  it("marks the shell when the window loses focus", async () => {
    await renderApp();
    const shell = document.querySelector("[data-app-shell]");
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(shell).toHaveAttribute("data-window-inactive");
    hasFocus.mockRestore();
  });
});

describe("accessibility (axe)", () => {
  // jsdom computes no layout or colour: contrast is checked on the frames, not here. The toolbar is deliberately not
  // in a landmark (shell-ux.md §5.3: `role="toolbar"`, no extra banner), so `region` may only flag that node.
  const run = async () => {
    const { violations } = await act(() => axe.run(document.body, { rules: { "color-contrast": { enabled: false } } }));
    return violations.flatMap((v) => {
      const isToolbar = (n: axe.NodeResult) =>
        document.querySelector(String(n.target[0]))?.getAttribute("role") === "toolbar";
      const nodes = v.nodes.filter((n) => !(v.id === "region" && isToolbar(n)));
      return nodes.length ? [`${v.id}: ${nodes.map((n) => n.target.join(" ")).join(", ")}`] : [];
    });
  };

  /** The app once the dashboard has its answer, which the header's date shows: it must not land during the audit. */
  const renderAnswered = async () => {
    const app = await renderApp();
    await waitFor(() => expect(screen.getByRole("main").querySelector("time")).not.toBeNull());
    return app;
  };

  it("has no violation, expanded", async () => {
    await renderAnswered();
    expect(await run()).toEqual([]);
  });

  it("has no violation, collapsed and narrow with the overlay", async () => {
    window.innerWidth = 960;
    const { user } = await renderAnswered();
    expect(await run()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Afficher la barre latérale" }));
    expect(await run()).toEqual([]);
  });

  it("has no violation with the help sheet open", async () => {
    await renderApp();
    press("/");
    await screen.findByRole("dialog", { name: "Raccourcis clavier" });
    expect(await run()).toEqual([]);
  });

  it("has no violation on « Page introuvable »", async () => {
    await renderApp("/x");
    expect(await run()).toEqual([]);
  });
});

function Announces() {
  const announce = useAnnounce();
  return (
    <button type="button" onClick={() => announce("Rattachement retiré.")}>
      Annoncer
    </button>
  );
}

describe("announcements", () => {
  it("gives the main window a live region, outside the shell, that open modals announce into", async () => {
    const remove = registerQuickCreateModal({ id: "announces", labelKey: "nav.clients", render: () => <Announces /> });
    onTestFinished(remove);
    const { user } = await renderApp();
    act(() => openQuickCreate("announces"));
    await user.click(screen.getByRole("button", { name: "Annoncer" }));
    const region = document.querySelector("[data-announcer]") as HTMLElement;
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region.closest("[data-app-shell]")).toBeNull();
    await waitFor(() => expect(region).toHaveTextContent("Rattachement retiré."));
  });
});

describe("the backup alert (#66)", () => {
  it("sits between the toolbar and the page, outside its scroll, and a navigation keeps it", async () => {
    mockIPC(
      (cmd) => {
        if (cmd === "main__backup_status")
          return makeStatus({ alert: "folder_not_set", folder: null, folder_state: "not_set" });
        return defaultAnswer(cmd);
      },
      { shouldMockEvents: true },
    );
    const { router } = await renderApp();
    const strip = await screen.findByRole("region", { name: "Alerte de sauvegarde" });
    const main = screen.getByRole("main", { name: "Contenu" });
    expect(main).not.toContainElement(strip);
    expect(strip.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toolbar().compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(() => router.navigate({ to: "/clients" }));
    expect(screen.getByRole("region", { name: "Alerte de sauvegarde" })).toBe(strip);
  });

  it("is inert under the editor's focus mode, even when the alert comes after it started", async () => {
    let alert: "integrity_failed" | null = null;
    mockIPC(
      (cmd) => {
        if (cmd === "main__backup_status") return makeStatus({ alert });
        return defaultAnswer(cmd);
      },
      { shouldMockEvents: true },
    );
    const { client } = await renderApp("/clients");
    await waitFor(() => expect(client.getQueryData(BACKUP_STATUS_KEY)).toBeDefined());
    const undo = inertAround(heading());
    alert = "integrity_failed";
    await act(() => client.invalidateQueries({ queryKey: BACKUP_STATUS_KEY }));
    // Hidden from the accessibility tree: found by its label.
    const strip = await waitFor(() => {
      const found = document.querySelector('section[aria-label="Alerte de sauvegarde"]');
      if (!found) throw new Error("no strip");
      return found;
    });
    expect(strip.closest("[inert]")).not.toBeNull();
    undo();
    expect(strip.closest("[inert]")).toBeNull();
  });
});
