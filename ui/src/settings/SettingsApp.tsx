import { useQueryClient, useQueryErrorResetBoundary } from "@tanstack/react-query";
import { Check, TriangleAlert, Wrench } from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useWindowInactiveAttribute } from "@/app/shell/windowInactive";
import { isConfirmationOpen, isEditableTarget, isModalOpen, onModalsClosed } from "@/app/shortcuts";
import type { SettingsSection } from "@/bindings";
import { AnnounceProvider } from "@/components/ui-kit/announce";
import { t } from "@/i18n";
import { useBackupRefresh } from "@/lib/backup/status";
import { FOCUS_RING, ICON } from "@/lib/controlClasses";
import { events, listenWhileActive } from "@/lib/ipc";
import { useEntityChangedInvalidation } from "@/lib/query/entityEvents";
import { useSetting, useUpdateSetting } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { BackupProvider } from "./backup/BackupProvider";
import { ExportConfirm } from "./backup/ExportConfirm";
import { ExportProvider } from "./backup/ExportProvider";
import { RestoreWizard } from "./backup/restore/RestoreWizard";
import { MaintenanceContext, type OpenSection, OpenSectionContext } from "./context";
import { type Maintenance, useMaintenance } from "./maintenance";
import { Notice } from "./Notice";
import { SECTIONS, type SectionDef, sectionById } from "./sections";
import { SectionBoundary } from "./sections/ReadError";
import { setSessionList } from "./sections/ReferenceLists";

const TAB_ITEM = `group flex min-h-(--coque-ligne-navigation) w-full items-center gap-2.5 rounded-(--rayon-petit) px-3 text-left corps text-foreground hover:bg-surface-survol active:bg-marque-primaire-teinte-appuye active:text-sidebar-accent-foreground aria-selected:bg-sidebar-accent aria-selected:corps-fort aria-selected:text-sidebar-accent-foreground aria-selected:hover:bg-sidebar-accent aria-selected:active:bg-marque-primaire-teinte-appuye in-data-[window-inactive]:aria-selected:text-muted-foreground ${FOCUS_RING}`;

const TAB_ICON = `${ICON} text-muted-foreground group-active:text-sidebar-accent-foreground group-aria-selected:text-sidebar-accent-foreground in-data-[window-inactive]:group-aria-selected:text-muted-foreground`;

const tabId = (id: SettingsSection) => `settings-tab-${id}`;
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
  useWindowInactiveAttribute(root);
  // Both windows listen: a Device key written by the other window refreshes here (spec decision 12).
  useBackupRefresh();
  useEntityChangedInvalidation();

  const select = useCallback(
    (id: SettingsSection, focus: boolean) => {
      if (id !== selected.id) {
        setPicked(id);
        update.mutate({ key: "ui.settings_section", value: id });
      }
      if (focus) document.getElementById(tabId(id))?.focus();
    },
    [selected.id, update],
  );

  /** A section asked for from inside the one on screen. */
  const openSection = useCallback<OpenSection>(
    (id, { list } = {}) => {
      if (list) setSessionList(list);
      select(id, true);
    },
    [select],
  );

  /** The section asked for while a question was open: it shows once that is answered. */
  const asked = useRef<SettingsSection | null>(null);
  const showAsked = useEffectEvent(() => {
    const section = asked.current;
    if (section === null) return;
    asked.current = null;
    setPicked(section);
    document.getElementById(tabId(section))?.focus();
  });
  // `settings_navigate` (spec 11): the main window asked for a section while this window was open. Rust already stored
  // it, so only the pick and the focus move here.
  const navigate = useEffectEvent((section: SettingsSection) => {
    // The section on screen: nothing is left, and a request that waited is given up.
    if (section === selected.id) {
      asked.current = null;
      if (!isModalOpen() && !isEditableTarget(document.activeElement)) document.getElementById(tabId(section))?.focus();
      return;
    }
    // Already waiting: only what is asked for changes. The dialog open now may follow the question (the new key).
    const waiting = asked.current !== null && isModalOpen();
    asked.current = section;
    if (waiting) return;
    // The stored section is the new one already: the one on screen is held.
    setPicked(selected.id);
    // A confirmation goes with its section: it is answered first.
    if (leaveField() && !isConfirmationOpen()) showAsked();
  });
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
    if (settled) document.getElementById(tabId(selected.id))?.focus();
  }, [settled]);

  // The scroll position resets to the top when the section changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on the change of the section only.
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
    setScrolled(false);
  }, [selected.id]);

  // ⌘⇧] / ⌘⇧[: next / previous section from anywhere in the window; stops at the ends.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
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
      if (leaveField()) select(next.id, onTab);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected.id, select]);

  // The database is back: refetch what failed while it was locked.
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && maintenance.phase !== "on") void client.invalidateQueries();
    wasActive.current = maintenance.phase === "on";
  }, [maintenance.phase, client]);

  const Section = selected.component;
  const focusSection = () => document.getElementById(tabId(selected.id))?.focus();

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
                        <OpenSectionContext value={openSection}>
                          <Section section={selected} />
                        </OpenSectionContext>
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
