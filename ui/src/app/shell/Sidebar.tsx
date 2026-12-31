import { Link } from "@tanstack/react-router";
import { type LucideIcon, Settings } from "lucide-react";
import { type ReactElement, type Ref, useEffect, useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { FOCUS_RING, ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { NAV_ITEMS, type NavItem } from "../nav";
import { openSettings } from "../settingsWindow";
import { chordOf } from "../shortcuts";
import { useSection } from "./section";

/** Row of the nav list and Réglages: 16 px icon at x 20 from the sidebar edge in both states (mx-2 + px-3). */
const ROW = `group flex min-h-(--coque-ligne-navigation) items-center gap-2.5 rounded-(--rayon-petit) px-3 corps text-foreground hover:bg-surface-survol active:bg-marque-primaire-teinte-appuye active:text-sidebar-accent-foreground ${FOCUS_RING}`;

/** `aria-current="page"` (TanStack sets `data-status="active"`, `NavLink` for a page that names its section): the fill wins over hover and is kept, muted, when the window is inactive. */
const ROW_ACTIVE =
  "data-[status=active]:bg-sidebar-accent data-[status=active]:corps-fort data-[status=active]:text-sidebar-accent-foreground data-[status=active]:hover:bg-sidebar-accent data-[status=active]:active:bg-marque-primaire-teinte-appuye in-data-[window-inactive]:data-[status=active]:text-muted-foreground";

const ROW_ICON = `${ICON} text-muted-foreground group-active:text-sidebar-accent-foreground group-data-[status=active]:text-sidebar-accent-foreground in-data-[window-inactive]:group-data-[status=active]:text-muted-foreground`;

/** Collapsed: a 40 px pill with the icon centred at any text size (same x 20 icon at 100 %). */
const PILL = "w-10 justify-center px-0";

/** The visible label of a row: measured to tell whether `truncate` cut it. */
function isTruncated(row: HTMLElement | null): boolean {
  const label = row?.querySelector<HTMLElement>("[data-row-label]");
  return !!label && label.scrollWidth > label.clientWidth;
}

/**
 * The label plus its chord: always shown in the collapsed sidebar, and in the expanded one only for a label that a
 * larger text size truncates (shell-ux.md §3.1, §6). The tree is the same either way, so a focused row never remounts
 * when the sidebar collapses.
 */
function RowTooltip({
  collapsed,
  label,
  chord,
  children,
}: {
  collapsed: boolean;
  label: string;
  chord: string;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  // Collapsing or expanding under an open tooltip closes it; the next hover or focus decides again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on the change of `collapsed` only.
  useEffect(() => setOpen(false), [collapsed]);
  return (
    <Tooltip open={open} onOpenChange={(next) => setOpen(next && (collapsed || isTruncated(row.current)))}>
      <TooltipTrigger asChild ref={row}>
        {children}
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={14}>
        {label}
        <span className="text-border">{chord}</span>
      </TooltipContent>
    </Tooltip>
  );
}

/** Icon plus label of a row; the label stays in the DOM (`sr-only`) when icons only, and `isTruncated` measures it. */
function RowBody({ icon: Icon, label, iconsOnly }: { icon: LucideIcon; label: string; iconsOnly: boolean }) {
  return (
    <>
      <Icon className={ROW_ICON} strokeWidth={1.5} aria-hidden="true" />
      <span data-row-label className={cn("truncate", iconsOnly && "sr-only")}>
        {label}
      </span>
    </>
  );
}

function NavLink({ item, collapsed, onNavigate }: { item: NavItem; collapsed: boolean; onNavigate: () => void }) {
  const label = t(item.labelKey);
  const section = useSection();
  return (
    <li>
      <RowTooltip collapsed={collapsed} label={label} chord={chordOf(`go.${item.id}`)}>
        <Link
          to={item.to}
          // The section a page names replaces the one its address starts with.
          activeOptions={{ exact: item.to === "/" || section !== null }}
          onClick={onNavigate}
          className={cn(ROW, ROW_ACTIVE, collapsed && PILL)}
          {...(section === item.id && { "data-status": "active", "aria-current": "page" })}
        >
          <RowBody icon={item.icon} label={label} iconsOnly={collapsed} />
        </Link>
      </RowTooltip>
    </li>
  );
}

export interface SidebarProps {
  /** Icons only (by the setting or because the window is narrow). */
  collapsed: boolean;
  /** Narrow window, toggled open: the expanded sidebar over the content. */
  overlay: boolean;
  /** A nav link was followed (closes the overlay). */
  onNavigate: () => void;
  ref?: Ref<HTMLDivElement>;
}

/** The section list, Réglages pinned at the bottom, and a header that holds the traffic lights (design/README.md). */
export function Sidebar({ collapsed, overlay, onNavigate, ref }: SidebarProps) {
  const iconsOnly = collapsed && !overlay;
  return (
    <div
      className={cn(
        // Expanded: spans the toolbar's row too. Collapsed: the rail starts under the full-width toolbar.
        "relative col-start-1 min-h-0",
        collapsed ? "row-start-2" : "row-span-2 row-start-1",
      )}
    >
      <div
        ref={ref}
        data-testid="sidebar"
        data-overlay={overlay || undefined}
        className={cn(
          "flex h-full flex-col border-r border-sidebar-border",
          overlay
            ? "fixed inset-y-0 left-0 z-30 w-(--coque-barre-laterale-largeur) bg-sidebar shadow-flottant"
            : "w-full bg-translucide-barre-laterale reduced-transparency:bg-sidebar",
        )}
      >
        {/* Expanded or overlay: the header only holds the traffic lights (native, x 16 → 68). The collapsed rail has no
            header: the toolbar above it carries the window controls. */}
        {(!collapsed || overlay) && (
          <div data-tauri-drag-region className="h-(--coque-barre-outils-hauteur) shrink-0" />
        )}
        <nav aria-label={t("a11y.nav_main")} className="flex min-h-0 flex-1 flex-col">
          {/* The inset is padding inside the scroll box, so the focus ring is not clipped by overflow. */}
          <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pt-2 pb-1">
            {NAV_ITEMS.map((item) => (
              <NavLink key={item.id} item={item} collapsed={iconsOnly} onNavigate={onNavigate} />
            ))}
          </ul>
          <div aria-hidden="true" className="mx-3 mt-1 h-px shrink-0 bg-sidebar-border" />
          <div className="mx-2 mt-2 mb-3 shrink-0">
            <RowTooltip collapsed={iconsOnly} label={t("nav.settings")} chord={chordOf("settings")}>
              <button
                type="button"
                aria-label={t("a11y.settings", { chord: chordOf("settings") })}
                onClick={() => openSettings()}
                className={cn(ROW, "w-full", iconsOnly && PILL)}
              >
                <RowBody icon={Settings} label={t("nav.settings")} iconsOnly={iconsOnly} />
              </button>
            </RowTooltip>
          </div>
        </nav>
      </div>
    </div>
  );
}
