import { PanelLeft, Plus, Search } from "lucide-react";
import type { Ref, RefObject } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useQuickCreateEntries } from "../quickCreate";
import { chordOf, useModalOpen } from "../shortcuts";
import { ApprovalsBadgeSlot, TimerChipSlot } from "../slots";
import { FOCUS_RING, ICON, ICON_BUTTON, ICON_BUTTON_HELD } from "./classes";
import { Keycap } from "./Keycap";

function SearchTrigger({ open, onOpen }: { open: boolean; onOpen: (trigger: HTMLElement) => void }) {
  const chord = chordOf("search");
  return (
    <button
      type="button"
      aria-label={t("a11y.search_trigger", { chord })}
      aria-haspopup="dialog"
      data-open={open || undefined}
      onClick={(event) => onOpen(event.currentTarget)}
      className={cn(
        "flex h-(--coque-controle) w-full max-w-(--coque-recherche-largeur-max) min-w-0 items-center gap-2 rounded-(--rayon-petit) border border-input bg-card pr-1.5 pl-2.5 text-muted-foreground hover:border-muted-foreground active:bg-surface-separateur data-open:bg-surface-separateur",
        FOCUS_RING,
        // Below ~560 px of room (rem, so it follows the text size) the trigger is the icon alone.
        "@max-[35rem]:w-(--coque-controle) @max-[35rem]:justify-center @max-[35rem]:border-transparent @max-[35rem]:bg-transparent @max-[35rem]:p-0 @max-[35rem]:hover:border-transparent @max-[35rem]:hover:bg-surface-separateur @max-[35rem]:active:bg-surface-bordure",
      )}
    >
      <Search className={ICON} aria-hidden="true" />
      <span className="corps truncate @max-[35rem]:hidden">{t("toolbar.search.placeholder")}</span>
      <Keycap className="ml-auto max-[1100px]:hidden @max-[35rem]:hidden">{chord}</Keycap>
    </button>
  );
}

function QuickCreateMenu({
  open,
  onOpenChange,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const entries = useQuickCreateEntries();
  useModalOpen(open);
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t("a11y.quick_create", { chord: chordOf("new") })}
          className={cn(ICON_BUTTON, open && ICON_BUTTON_HELD)}
        >
          <Plus className={ICON} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-70"
        onCloseAutoFocus={(event) => {
          // Opened by ⌘N: back to where the focus was, not to « + » (shell-ux.md §7).
          if (!returnFocus.current) return;
          event.preventDefault();
          returnFocus.current.focus();
          returnFocus.current = null;
        }}
      >
        {entries.length === 0 ? (
          <DropdownMenuItem disabled className="py-1.5 whitespace-normal">
            {t("quick_create.empty")}
          </DropdownMenuItem>
        ) : (
          entries.map(({ id, labelKey, icon: Icon, run }) => (
            <DropdownMenuItem key={id} onSelect={run}>
              {Icon && <Icon aria-hidden="true" />}
              {t(labelKey)}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export interface ToolbarProps {
  /** The sidebar shows icons only: wider leading inset, clear of the traffic lights. */
  collapsed: boolean;
  /** The toggle will hide the sidebar (expanded in place, or the narrow overlay is open). */
  sidebarShown: boolean;
  overlayOpen: boolean;
  onToggleSidebar: () => void;
  toggleRef: Ref<HTMLButtonElement>;
  searchOpen: boolean;
  onOpenSearch: (trigger: HTMLElement) => void;
  createOpen: boolean;
  onCreateOpenChange: (open: boolean) => void;
  /** Where focus goes when the « + » menu closes, if it was opened by ⌘N; else Radix returns it to « + ». */
  createReturnFocus: RefObject<HTMLElement | null>;
}

/** Toggle · search trigger · [drag spacer] · timer slot · « + » · approvals slot (shell-ux.md §1). */
export function Toolbar(props: ToolbarProps) {
  return (
    <div
      role="toolbar"
      aria-label={t("a11y.toolbar")}
      data-tauri-drag-region
      className={cn(
        "flex h-(--coque-barre-outils-hauteur) shrink-0 items-center gap-2 border-b border-border bg-background pr-3",
        props.collapsed ? "pl-6" : "pl-3",
      )}
    >
      {/* Above the narrow overlay (z-30), so it stays the visible way to close it. */}
      <button
        ref={props.toggleRef}
        type="button"
        aria-label={t(props.sidebarShown ? "nav.sidebar.collapse" : "nav.sidebar.expand")}
        onClick={props.onToggleSidebar}
        className={cn(ICON_BUTTON, "relative z-40", props.overlayOpen && ICON_BUTTON_HELD)}
      >
        <PanelLeft className={ICON} aria-hidden="true" />
      </button>
      <div data-tauri-drag-region className="@container flex h-full min-w-0 flex-1 items-center">
        <SearchTrigger open={props.searchOpen} onOpen={props.onOpenSearch} />
      </div>
      <TimerChipSlot />
      <QuickCreateMenu
        open={props.createOpen}
        onOpenChange={props.onCreateOpenChange}
        returnFocus={props.createReturnFocus}
      />
      <ApprovalsBadgeSlot />
    </div>
  );
}
