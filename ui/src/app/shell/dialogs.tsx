import { Search } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { NAV_ITEMS } from "../nav";
import {
  formatChord,
  SHORTCUTS,
  type ShortcutDef,
  type ShortcutGroup,
  type ShortcutId,
  useShortcutHandler,
} from "../shortcuts";
import { Keycap } from "./Keycap";

/** The focused element, or `null` when focus is on the body (nothing to return to). */
/** The focused element, or `null` when focus is on the body. */
export function currentFocus(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
}

/**
 * Open state of a shell dialog opened by a shortcut as well as by a control. Radix returns focus to its own trigger
 * only, so the element to return to is kept and focused again on close (shell-ux.md §3.3, §7). A control that is not
 * the dialog's Radix trigger passes itself: WebKit does not focus a button on a mouse click, so
 * `document.activeElement` would be the body.
 */
export function useShellDialog() {
  const [open, setOpenState] = useState(false);
  const returnTo = useRef<HTMLElement | null>(null);
  // Mirrors `open` for the opening check: a state updater must stay pure (React may run it twice, or during render,
  // when the focused element is no longer the one that asked to open).
  const isOpen = useRef(false);
  const setOpen = useCallback((next: boolean, opener?: HTMLElement) => {
    if (next && !isOpen.current) returnTo.current = opener ?? currentFocus();
    isOpen.current = next;
    setOpenState(next);
  }, []);
  // Nothing saved (focus was on the body): Radix's own default, its trigger if it has one.
  const onCloseAutoFocus = useCallback((event: Event) => {
    if (!returnTo.current) return;
    event.preventDefault();
    returnTo.current.focus();
    returnTo.current = null;
  }, []);
  return { open, setOpen, onCloseAutoFocus };
}

export type ShellDialog = ReturnType<typeof useShellDialog>;

/** Registers `id` in the modal scope while mounted, so the dialog's own chord closes it. */
function ModalShortcut({ id, run }: { id: ShortcutId; run: () => void }) {
  useShortcutHandler(id, run, "modal");
  return null;
}

const DIALOG_WIDTH = "w-(--coque-dialogue-largeur)";

/** ⌘K: the search palette placeholder until #82. Typing does nothing. */
export function SearchPalette({ dialog }: { dialog: ShellDialog }) {
  return (
    <Dialog open={dialog.open} onOpenChange={dialog.setOpen}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        onCloseAutoFocus={dialog.onCloseAutoFocus}
        className={`top-[15vh] translate-y-0 overflow-hidden ${DIALOG_WIDTH}`}
      >
        <ModalShortcut id="search" run={() => dialog.setOpen(false)} />
        <DialogTitle className="sr-only">{t("search.dialog_title")}</DialogTitle>
        <div className="flex min-h-(--coque-barre-outils-hauteur) items-center gap-2.5 px-4">
          <Search className="size-[1.125rem] shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            type="text"
            aria-label={t("search.dialog_title")}
            placeholder={t("search.placeholder")}
            className="titre-carte min-w-0 flex-1 bg-transparent text-foreground caret-primary outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div aria-hidden="true" className="h-px bg-border" />
        <div className="flex flex-col gap-1 px-4 py-7 text-center">
          <p className="corps text-muted-foreground">{t("search.coming_soon")}</p>
          <p className="legende text-muted-foreground">{t("search.close_hint")}</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const GROUPS: readonly ShortcutGroup[] = ["general", "create_time", "page", "navigation"];

function shortcutLabel(def: ShortcutDef): string {
  const item = NAV_ITEMS.find((nav) => def.id === `go.${nav.id}`);
  return item ? t(def.labelKey, { section: t(item.labelKey) }) : t(def.labelKey);
}

/** ⌘/: every default shortcut, by group, chords from the registry. */
export function ShortcutsHelp({ dialog }: { dialog: ShellDialog }) {
  return (
    <Dialog open={dialog.open} onOpenChange={dialog.setOpen}>
      <DialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={dialog.onCloseAutoFocus}
        className={`max-h-[80vh] ${DIALOG_WIDTH}`}
      >
        <ModalShortcut id="shortcuts_help" run={() => dialog.setOpen(false)} />
        <div className="flex min-h-16 shrink-0 items-center pr-16 pl-6">
          <DialogTitle>{t("shortcuts.title")}</DialogTitle>
        </div>
        <div className="flex min-h-0 flex-col gap-6 overflow-y-auto px-6 pb-6">
          {GROUPS.map((group) => (
            <section key={group} className="flex flex-col gap-1">
              <h3 className="legende text-muted-foreground">{t(`shortcuts.group.${group}`)}</h3>
              <dl>
                {SHORTCUTS.filter((def) => def.group === group).map((def) => (
                  <div
                    key={def.id}
                    className="flex min-h-(--coque-ligne-navigation) items-center justify-between gap-4"
                  >
                    <dt className="corps text-foreground">{shortcutLabel(def)}</dt>
                    <dd>
                      <Keycap>{formatChord(def.chord)}</Keycap>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
