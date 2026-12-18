import { PanelLeft, Plus, Search } from "lucide-react";
import { useRef } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { t } from "@/i18n";
import { FOCUS_RING, ICON, ICON_BUTTON, ICON_BUTTON_HELD } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { useQuickCreateEntries } from "../quickCreate";
import { chordOf, useModalOpen, useShortcutHandler } from "../shortcuts";
import { ApprovalsBadgeSlot, TimerChipSlot } from "../slots";
import type { SidebarState } from "./AppShell";
import { type ShellDialog, useShellDialog } from "./dialogs";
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
        "flex h-(--coque-controle) w-full max-w-(--coque-recherche-largeur-max) min-w-0 items-center gap-2 rounded-(--rayon-petit) border border-input bg-card pr-1.5 pl-2.5 text-muted-foreground hover:border-foreground active:bg-surface-separateur data-open:bg-surface-separateur",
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

/** « + »: the quick-create menu. ⌘N opens it when the page has no handler of its own (shell-ux.md §7). */
function QuickCreateMenu() {
  const entries = useQuickCreateEntries();
  const menu = useShellDialog();
  const trigger = useRef<HTMLButtonElement>(null);
  useModalOpen(menu.open);
  useShortcutHandler("new", () => menu.setOpen(true));
  return (
    // A Radix-driven open comes from the trigger: WebKit does not focus a button on a mouse click, so name it as the
    // element to return to (⌘N has no trigger and keeps the focused element).
    <DropdownMenu open={menu.open} onOpenChange={(next) => menu.setOpen(next, trigger.current ?? undefined)}>
      <DropdownMenuTrigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-label={t("a11y.quick_create", { chord: chordOf("new") })}
          className={cn(ICON_BUTTON, menu.open && ICON_BUTTON_HELD)}
        >
          <Plus className={ICON} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-70" onCloseAutoFocus={menu.onCloseAutoFocus}>
        {entries.length === 0 ? (
          <DropdownMenuItem disabled className="py-1.5 whitespace-normal">
            {t("quick_create.empty")}
          </DropdownMenuItem>
        ) : (
          entries.map(({ id, labelKey, icon: Icon, run }) => (
            <DropdownMenuItem key={id} onSelect={() => run(trigger.current ?? undefined)}>
              {Icon && <Icon aria-hidden="true" />}
              {t(labelKey)}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Toggle · search trigger · [drag spacer] · timer slot · « + » · approvals slot (shell-ux.md §1). */
export function Toolbar({ sidebar, search }: { sidebar: SidebarState; search: ShellDialog }) {
  // The toggle will hide the sidebar when it is expanded in place or the narrow overlay is open.
  const shown = sidebar.overlay || !sidebar.collapsed;
  return (
    <div
      role="toolbar"
      aria-label={t("a11y.toolbar")}
      data-tauri-drag-region
      className={cn(
        "row-start-1 flex min-w-0 items-center gap-2 border-b border-border bg-background pr-3",
        // Icons-only sidebar: the bar spans the window, so the traffic lights (x 16 → 68, not scaled by the text
        // size, hence px) sit in its leading padding and the toggle starts at x 80.
        sidebar.collapsed ? "col-span-2 col-start-1 pl-[80px]" : "col-start-2 pl-3",
      )}
    >
      {/* Above the narrow overlay (z-30), so it stays the visible way to close it. */}
      <button
        ref={sidebar.toggleRef}
        type="button"
        aria-label={t(shown ? "nav.sidebar.collapse" : "nav.sidebar.expand")}
        onClick={sidebar.toggle}
        className={cn(ICON_BUTTON, "relative z-40", sidebar.overlay && ICON_BUTTON_HELD)}
      >
        <PanelLeft className={ICON} aria-hidden="true" />
      </button>
      <div data-tauri-drag-region className="@container flex h-full min-w-0 flex-1 items-center">
        <SearchTrigger open={search.open} onOpen={(trigger) => search.setOpen(true, trigger)} />
      </div>
      <TimerChipSlot />
      <QuickCreateMenu />
      <ApprovalsBadgeSlot />
    </div>
  );
}
