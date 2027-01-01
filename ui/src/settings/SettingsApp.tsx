import { useQueryClient, useQueryErrorResetBoundary } from "@tanstack/react-query";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, TriangleAlert, Wrench } from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useWindowInactiveAttribute } from "@/app/shell/windowInactive";
import { isConfirmationOpen, isEditableTarget, isModalOpen, onModalsClosed } from "@/app/shortcuts";
import type { RefList, SettingsSection } from "@/bindings";
import { AnnounceProvider } from "@/components/ui-kit/announce";
import { t } from "@/i18n";
import { useBackupRefresh } from "@/lib/backup/status";
import { FOCUS_RING, ICON } from "@/lib/controlClasses";
import { commands, events, listenWhileActive, unwrap } from "@/lib/ipc";
import { useEntityChangedInvalidation } from "@/lib/query/entityEvents";
import { useSetting, useUpdateSetting } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { BackupProvider } from "./backup/BackupProvider";
import { ExportConfirm } from "./backup/ExportConfirm";
import { ExportProvider } from "./backup/ExportProvider";
import { RestoreWizard } from "./backup/restore/RestoreWizard";
import { MaintenanceContext, type OpenSection, OpenSectionContext } from "./context";
import { type LeaveGuard, LeaveGuardContext } from "./leaveGuard";
import { type Maintenance, useMaintenance } from "./maintenance";
import { Notice } from "./Notice";
import { SECTIONS, type SectionDef, sectionById } from "./sections";
import { SectionBoundary } from "./sections/ReadError";
import { setSessionList } from "./sections/ReferenceLists";

const TAB_ITEM = `group flex min-h-(--coque-ligne-navigation) w-full items-center gap-2.5 rounded-(--rayon-petit) px-3 text-left corps text-foreground hover:bg-surface-survol active:bg-marque-primaire-teinte-appuye active:text-sidebar-accent-foreground aria-selected:bg-sidebar-accent aria-selected:corps-fort aria-selected:text-sidebar-accent-foreground aria-selected:hover:bg-sidebar-accent aria-selected:active:bg-marque-primaire-teinte-appuye in-data-[window-inactive]:aria-selected:text-muted-foreground ${FOCUS_RING}`;

const TAB_ICON = `${ICON} text-muted-foreground group-active:text-sidebar-accent-foreground group-aria-selected:text-sidebar-accent-foreground in-data-[window-inactive]:group-aria-selected:text-muted-foreground`;

const tabId = (id: SettingsSection) => `settings-tab-${id}`;
const focusTab = (id: SettingsSection) => document.getElementById(tabId(id))?.focus();
const PANEL_ID = "settings-panel";

/** A label that a larger text size truncates gets a tooltip with the full text (set on hover, so the DOM stays plain). */
function titleIfTruncated(button: HTMLButtonElement, text: string) {
  const label = button.querySelector<HTMLElement>("[data-label]");
  button.title = label && label.scrollWidth > label.clientWidth ? text : "";
}

function SectionList({
  selected,
  onSelect,
}: {
  selected: SectionDef;
  onSelect: (id: SettingsSection, focus: boolean) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = SECTIONS.findIndex((s) => s.id === selected.id);
    const target =
      event.key === "ArrowDown"
        ? index + 1
        : event.key === "ArrowUp"
          ? index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? SECTIONS.length - 1
              : null;
    if (target === null) return;
    event.preventDefault();
    const next = SECTIONS[Math.min(Math.max(target, 0), SECTIONS.length - 1)];
    if (next) onSelect(next.id, true);
  };

  return (
    <nav aria-label={t("settings.nav.label")} className="min-h-0 flex-1">
      {/* The inset is padding inside the scroll box, so the focus ring is not clipped by overflow. */}
      <div
        role="tablist"
        aria-orientation="vertical"
        aria-label={t("settings.nav.label")}
        onKeyDown={onKeyDown}
        className="flex h-full flex-col overflow-y-auto px-2 pt-2 pb-3"
      >
        {SECTIONS.map((section) => {
          const Icon = section.icon;
          const active = section.id === selected.id;
          return (
            <div key={section.id} className="contents">
              {section.id === "about" && (
                <div aria-hidden="true" className="mx-3 my-1.5 h-px shrink-0 bg-sidebar-border" />
              )}
              <button
                type="button"
                role="tab"
                id={tabId(section.id)}
                aria-selected={active}
                aria-controls={PANEL_ID}
                tabIndex={active ? 0 : -1}
                onClick={() => onSelect(section.id, false)}
                onMouseEnter={(e) => titleIfTruncated(e.currentTarget, t(section.labelKey))}
                className={TAB_ITEM}
              >
                <Icon className={TAB_ICON} strokeWidth={1.5} aria-hidden="true" />
                <span data-label className="truncate">
                  {t(section.labelKey)}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </nav>
  );
}

/**
 * The banner over the groups: warning while maintenance lasts, success for 4 s after it (ux §6.3). When only a restart
 * can end it, it says so (#66).
 */
function MaintenanceBanner({ phase, restartRequired }: Pick<Maintenance, "phase" | "restartRequired">) {
  if (phase === "off") return null;
  if (phase === "on" && restartRequired) {
    return (
      <Notice
        role="status"
        aria-live="polite"
        className="mb-6"
        tone="attention"
        icon={TriangleAlert}
        title={t("backup.restart.title")}
        body={t("backup.restart.body")}
      />
    );
  }
  const on = phase === "on";
  return (
    <Notice
      role="status"
      aria-live="polite"
      className="mb-6"
      tone={on ? "attention" : "success"}
      icon={on ? Wrench : Check}
      title={t(on ? "settings.maintenance.on.title" : "settings.maintenance.off.title")}
      body={t(on ? "settings.maintenance.on.body" : "settings.maintenance.off.body")}
    />
  );
}

/**
 * Leaves the focused field before its section goes, so that it writes what was typed: React sends no `blur` for an
 * element it removes. False when the field asks for a confirmation first.
 */
function leaveField(): boolean {
  const field = document.activeElement;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return true;
  // The field of a dialog writes nothing on its way out, and the restore wizard stays with its own.
  if (isModalOpen()) return true;
  flushSync(() => field.blur());
  return !isModalOpen();
}

/** A way out of the section on screen: another section, or `close` for the window. */
interface Way {
  to: SettingsSection | "close";
  /** The list Listes de choix opens on. */
  list?: RefList | undefined;
}

/** The red button and `⌘W`. Tauri holds the close while the page listens, and the page then closes by a command. */
const closeRequested = {
  listen: async (handler: (event: { payload: null }) => void) =>
    getCurrentWindow().onCloseRequested((event) => {
      event.preventDefault();
      handler({ payload: null });
    }),
};

/** The settings window: the section list, the section's name as the page heading, and the section itself. */
export function SettingsApp() {
  const client = useQueryClient();
  const errors = useQueryErrorResetBoundary();
  const root = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const stored = useSetting("ui.settings_section");
  const update = useUpdateSetting();
  const maintenance = useMaintenance();
  // The pick shows at once and stays even if saving it fails (the stored value rolls back, the list must not).
  const [picked, setPicked] = useState<SettingsSection | null>(null);
  const selected = sectionById(picked ?? stored.data);
  const focusSection = () => focusTab(selected.id);
  useWindowInactiveAttribute(root);
  // Both windows listen: a Device key written by the other window refreshes here (spec decision 12).
  useBackupRefresh();
  useEntityChangedInvalidation();

  /** The section stored last, here or by the main window: a read under way may still bring the one before. */
  const lastStored = useRef<SettingsSection | null>(null);
  const store = async (section: SettingsSection): Promise<void> => {
    if (section === (lastStored.current ?? stored.data)) return;
    lastStored.current = section;
    await update.mutateAsync({ key: "ui.settings_section", value: section }).catch(() => {
      if (lastStored.current === section) lastStored.current = null;
    });
  };

  /** `focus`: the tab takes it. */
  const go = ({ to, list }: Way, focus = true) => {
    if (to === "close") {
      // The main window may have stored another section, which was not shown. It is written before the window goes,
      // and takes its page with it.
      void store(selected.id)
        .then(() => unwrap(commands.settingsWindowClose()))
        .catch(() => console.error("settings_window_close failed"));
      return;
    }
    if (list) setSessionList(list);
    setPicked(to);
    void store(to);
    if (focus) focusTab(to);
  };

  const guard = useRef<LeaveGuard | null>(null);
  const [guarded, setGuarded] = useState(false);
  const [holdsClose, setHoldsClose] = useState(false);
  const registerGuard = useCallback((next: LeaveGuard) => {
    guard.current = next;
    setGuarded(true);
    setHoldsClose(next.unsaved);
    return () => {
      if (guard.current !== next) return;
      guard.current = null;
      setGuarded(false);
      setHoldsClose(false);
    };
  }, []);

  /** What was asked for while a question was open: it is followed once that is answered. */
  const asked = useRef<Way | null>(null);
  /** The guard is asking. */
  const deciding = useRef(false);
  /** The last way asked for is the one followed; closing the window wins. */
  const wait = (way: Way) => {
    if (asked.current?.to !== "close") asked.current = way;
  };
  /** Follows what was asked for, once the guard of the section lets it. */
  const followAsked = async () => {
    if (deciding.current || !asked.current) return;
    if (guard.current?.unsaved) {
      deciding.current = true;
      const leaves = await guard.current.ask(focusSection);
      deciding.current = false;
      if (!leaves) {
        asked.current = null;
        return void store(selected.id);
      }
    }
    const way = asked.current;
    asked.current = null;
    if (way) go(way);
  };
  /** Every way out that starts in this window. */
  const leave = (way: Way, focus = true) => {
    if (!guard.current && !deciding.current) return go(way, focus);
    wait(way);
    // Behind a question of the section, its end follows what was asked for.
    if (!isConfirmationOpen()) void followAsked();
  };

  const select = (id: SettingsSection, focus: boolean) => {
    if (id !== selected.id) leave({ to: id }, focus);
    else if (focus) focusTab(id);
  };
  /** A section asked for from inside the one on screen. */
  const openSection: OpenSection = (id, { list } = {}) => leave({ to: id, list });

  // Unsaved changes, or an open question, hold their section: the main window stores the one it asks for before
  // `settings_navigate`, and a read in between would replace the section on screen without waiting for an answer.
  const holdSection = useEffectEvent(() => setPicked(selected.id));
  useEffect(() => {
    if (guarded) holdSection();
  }, [guarded]);

  const showAsked = useEffectEvent(() => void followAsked());
  // `settings_navigate` (spec 11): the main window asked for a section while this window was open. Rust already stored
  // it, so only the pick and the focus move here.
  const navigate = useEffectEvent((section: SettingsSection) => {
    lastStored.current = section;
    // The section on screen: nothing is left, and a request that waited is given up, unless its question is open.
    if (section === selected.id) {
      if (deciding.current) return;
      asked.current = null;
      if (!isModalOpen() && !isEditableTarget(document.activeElement)) focusTab(section);
      return;
    }
    // Already waiting: only what is asked for changes. The dialog open now may follow the question (the new key).
    const waiting = deciding.current || (asked.current !== null && isModalOpen());
    wait({ to: section });
    // The stored section is the new one already: the one on screen is held.
    setPicked(selected.id);
    if (waiting) return;
    // A confirmation goes with its section: it is answered first. A guarded section writes nothing on a blur.
    if ((guard.current || leaveField()) && !isConfirmationOpen()) void followAsked();
  });
  const closeWindow = useEffectEvent(() => leave({ to: "close" }));
  useEffect(
    () => (holdsClose ? listenWhileActive(closeRequested, "close_requested", () => closeWindow()) : undefined),
    [holdsClose],
  );
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A tick later: a closing dialog gives the focus back first, and would take it from the tab.
    const offClosed = onModalsClosed(() => {
      timer = setTimeout(() => showAsked());
    });
    const offNavigate = listenWhileActive(events.settingsNavigate, "settings_navigate", ({ section }) =>
      navigate(section),
    );
    return () => {
      clearTimeout(timer);
      offClosed();
      offNavigate();
    };
  }, []);

  // Opening the window focuses the selected item, once the stored section is known.
  const settled = !stored.isPending;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the first settled render moves focus.
  useEffect(() => {
    if (settled) focusSection();
  }, [settled]);

  // The scroll position resets to the top when the section changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on the change of the section only.
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
    setScrolled(false);
  }, [selected.id]);

  // ⌘⇧] / ⌘⇧[: next / previous section from anywhere in the window; stops at the ends.
  const onKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (!event.metaKey || !event.shiftKey) return;
    // The character as well as the physical key: on an AZERTY keyboard `]` is not where a QWERTY one has it.
    const step =
      event.code === "BracketRight" || event.key === "]" || event.key === "}"
        ? 1
        : event.code === "BracketLeft" || event.key === "[" || event.key === "{"
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = SECTIONS[SECTIONS.findIndex((s) => s.id === selected.id) + step];
    if (!next) return;
    const onTab = document.activeElement?.getAttribute("role") === "tab";
    // A guarded section keeps its focus: « Annuler » gives it back.
    if (guard.current || leaveField()) select(next.id, onTab);
  });
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  // The database is back: refetch what failed while it was locked.
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && maintenance.phase !== "on") void client.invalidateQueries();
    wasActive.current = maintenance.phase === "on";
  }, [maintenance.phase, client]);

  const Section = selected.component;

  return (
    <MaintenanceContext
      value={{
        active: maintenance.phase === "on",
        restartRequired: maintenance.restartRequired,
        markActive: maintenance.markActive,
      }}
    >
      <AnnounceProvider>
        <BackupProvider>
          <ExportProvider>
            <div
              ref={root}
              className="grid h-screen grid-cols-[var(--reglages-barre-laterale-largeur)_minmax(0,1fr)] bg-background text-foreground"
            >
              <div className="flex min-h-0 flex-col border-r border-sidebar-border bg-translucide-barre-laterale reduced-transparency:bg-sidebar">
                <div data-tauri-drag-region className="h-(--coque-barre-outils-hauteur) shrink-0" />
                <SectionList selected={selected} onSelect={select} />
              </div>
              <div className="flex min-h-0 min-w-0 flex-col">
                <header
                  data-tauri-drag-region
                  className={cn(
                    "flex h-(--coque-barre-outils-hauteur) shrink-0 items-center border-b px-6",
                    scrolled ? "border-border" : "border-transparent",
                  )}
                >
                  <h1 className="titre-carte truncate text-foreground">{t(selected.labelKey)}</h1>
                </header>
                <main
                  ref={mainRef}
                  onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
                  className="min-h-0 flex-1 overflow-y-auto px-6 pt-2 pb-8"
                >
                  <div className="mx-auto w-full max-w-(--reglages-colonne-largeur-max)">
                    <MaintenanceBanner phase={maintenance.phase} restartRequired={maintenance.restartRequired} />
                    <div
                      role="tabpanel"
                      id={PANEL_ID}
                      aria-labelledby={tabId(selected.id)}
                      tabIndex={selected.interactive ? undefined : 0}
                      className="rounded-(--rayon-petit) outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      <SectionBoundary
                        resetKey={selected.id}
                        onReset={errors.reset}
                        onRetry={() => void client.invalidateQueries()}
                      >
                        <LeaveGuardContext value={registerGuard}>
                          <OpenSectionContext value={openSection}>
                            <Section section={selected} />
                          </OpenSectionContext>
                        </LeaveGuardContext>
                      </SectionBoundary>
                    </div>
                  </div>
                </main>
              </div>
            </div>
            <ExportConfirm focusSection={focusSection} />
            <RestoreWizard focusSection={focusSection} />
          </ExportProvider>
        </BackupProvider>
      </AnnounceProvider>
    </MaintenanceContext>
  );
}
