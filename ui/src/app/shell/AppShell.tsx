import { Outlet, useNavigate, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QuickCreateHost, Toaster } from "@/components/ui-kit";
import { AnnounceProvider } from "@/components/ui-kit/announce";
import { BackupBanner } from "@/features/backup/BackupBanner";
import { useBackupFailureToast } from "@/features/backup/failureToast";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { useSetting, useUpdateSetting } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { NAV_ITEMS, type NavItem } from "../nav";
import { openSettings } from "../settingsWindow";
import { useMenuActions, useShortcutHandler, useShortcutListener } from "../shortcuts";
import { useHarveyNavigation } from "../useHarveyNavigation";
import { SearchPalette, ShortcutsHelp, useShellDialog } from "./dialogs";
import { Sidebar } from "./Sidebar";
import { Toolbar } from "./Toolbar";
import { useWindowInactiveAttribute } from "./windowInactive";

/** Below this window width the sidebar is shown collapsed whatever the setting says (px, never rem). */
export const NARROW_BREAKPOINT_PX = 1100;

function subscribeTo(eventNames: readonly string[]) {
  return (onChange: () => void) => {
    for (const name of eventNames) window.addEventListener(name, onChange);
    return () => {
      for (const name of eventNames) window.removeEventListener(name, onChange);
    };
  };
}

const subscribeResize = subscribeTo(["resize"]);

function useNarrowWindow(): boolean {
  return useSyncExternalStore(subscribeResize, () => window.innerWidth < NARROW_BREAKPOINT_PX);
}

/** ⌘1…⌘9: one registration per section. */
function GoShortcut({ item, go }: { item: NavItem; go: (item: NavItem) => void }) {
  useShortcutHandler(`go.${item.id}`, () => go(item));
  return null;
}

/**
 * Sidebar state (spec decision 3, shell-ux.md §2): wide windows follow `ui.sidebar_collapsed`; narrow ones show it
 * collapsed and toggle an overlay instead, without writing the setting.
 */
function useSidebarState() {
  const narrow = useNarrowWindow();
  // The root route's loader has read it before the first paint.
  const stored = useSetting("ui.sidebar_collapsed").data ?? false;
  const update = useUpdateSetting();
  const [overlayRequested, setOverlayRequested] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const overlay = narrow && overlayRequested;

  // Back to a wide window: the overlay is simply gone, and stays closed next time the window narrows.
  useEffect(() => {
    if (!narrow) setOverlayRequested(false);
  }, [narrow]);

  const closeOverlay = useCallback((returnFocus: boolean) => {
    setOverlayRequested(false);
    if (returnFocus) toggleRef.current?.focus();
  }, []);

  const toggle = () => {
    if (narrow) {
      if (overlay) closeOverlay(true);
      else setOverlayRequested(true);
    } else {
      update.mutate({ key: "ui.sidebar_collapsed", value: !stored });
    }
  };

  return { collapsed: narrow || stored, overlay, closeOverlay, toggle, toggleRef };
}

export type SidebarState = ReturnType<typeof useSidebarState>;

/** The page of an address: the tabs of a record (`/clients/$id/$tab`) are one page. */
const pageOf = (path: string): string => path.split("/").slice(0, 3).join("/");

/** The frame every page lives in: skip link, sidebar, toolbar and the routed page (`<Outlet/>`). */
export function AppShell() {
  const sidebar = useSidebarState();
  const search = useShellDialog();
  const help = useShellDialog();
  const navigate = useNavigate();
  const mainRef = useRef<HTMLElement>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  useWindowInactiveAttribute(shellRef);
  const router = useRouter();

  useShortcutListener();
  useMenuActions();
  useShortcutHandler("search", () => search.setOpen(true));
  useShortcutHandler("shortcuts_help", () => help.setOpen(true));
  useShortcutHandler("settings", () => openSettings());
  useShortcutHandler("toggle_sidebar", sidebar.toggle);

  useHarveyNavigation();
  useBackupFailureToast();

  const focusHeading = useCallback(() => mainRef.current?.querySelector<HTMLElement>("h1")?.focus(), []);

  // After a navigation, not on the first load: the narrow window's overlay closes (a `harvey://` link may have asked
  // for the page) and the new page's heading takes the focus once rendered (shell-ux.md §5.2). Another tab of the same
  // page leaves the focus on the tab.
  const { overlay, closeOverlay } = sidebar;
  useEffect(
    () =>
      router.subscribe("onRendered", (event) => {
        if (!event.fromLocation || !event.pathChanged) return;
        closeOverlay(false);
        if (pageOf(event.fromLocation.pathname) !== pageOf(event.toLocation.pathname)) focusHeading();
      }),
    [router, focusHeading, closeOverlay],
  );

  // The overlay: focus the current section when it opens; Esc closes it and returns focus to the toggle.
  useEffect(() => {
    if (!overlay) return;
    const links = sidebarRef.current?.querySelectorAll<HTMLElement>("nav a");
    (sidebarRef.current?.querySelector<HTMLElement>('[aria-current="page"]') ?? links?.[0])?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) closeOverlay(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [overlay, closeOverlay]);

  const go = (item: NavItem) => {
    closeOverlay(false);
    void navigate({ to: item.to });
  };

  return (
    // Around everything: pages and modals announce through its region, which stays outside the shell like the toasts.
    <AnnounceProvider>
      <TooltipProvider>
        {/* Two rows (toolbar, then sidebar rail + page). Expanded, the sidebar spans both rows; collapsed, the toolbar
            spans both columns so the traffic lights sit on its background only (design/README.md « Collapsed layout »). */}
        <div
          ref={shellRef}
          data-app-shell
          className={cn(
            "grid h-screen grid-rows-[var(--coque-barre-outils-hauteur)_minmax(0,1fr)] overflow-hidden text-foreground transition-[grid-template-columns] duration-(--duree) ease-out",
            sidebar.collapsed
              ? "grid-cols-[var(--coque-barre-laterale-largeur-repliee)_minmax(0,1fr)]"
              : "grid-cols-[var(--coque-barre-laterale-largeur)_minmax(0,1fr)]",
          )}
        >
          {/* Shown at x 84, right of the native traffic lights (x 16 → 68) that would otherwise cover its label. */}
          <button
            type="button"
            onClick={focusHeading}
            className={`corps-fort sr-only rounded-(--rayon-petit) bg-background px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-[84px] focus:z-50 ${FOCUS_RING}`}
          >
            {t("a11y.skip_to_content")}
          </button>
          <Sidebar
            ref={sidebarRef}
            collapsed={sidebar.collapsed}
            overlay={sidebar.overlay}
            onNavigate={() => closeOverlay(false)}
          />
          {sidebar.overlay && (
            <div
              aria-hidden="true"
              data-testid="sidebar-scrim"
              onClick={() => closeOverlay(true)}
              className="fixed inset-y-0 right-0 left-(--coque-barre-laterale-largeur) z-20 bg-translucide-voile"
            />
          )}
          <Toolbar sidebar={sidebar} search={search} />
          {/* The strip is outside the scroll: it stays in view, and a navigation does not rebuild it. */}
          <div className="col-start-2 row-start-2 flex min-h-0 flex-col bg-background">
            <BackupBanner focusHeading={focusHeading} />
            <main ref={mainRef} aria-label={t("a11y.main")} className="min-h-0 flex-1 overflow-y-auto bg-background">
              <Outlet />
            </main>
          </div>
          {NAV_ITEMS.map((item) => (
            <GoShortcut key={item.id} item={item} go={go} />
          ))}
          <SearchPalette dialog={search} />
          <ShortcutsHelp dialog={help} />
          <QuickCreateHost />
        </div>
        {/* Outside the shell: toasts stay live and reachable over the editor focus mode (#53), which inerts the shell. */}
        <Toaster />
      </TooltipProvider>
    </AnnounceProvider>
  );
}
