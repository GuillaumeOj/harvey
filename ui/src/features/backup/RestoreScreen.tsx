import { TriangleAlert } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { SHORTCUTS, useModalOpen, useSuppressedShortcuts } from "@/app/shortcuts";
import { Button } from "@/components/ui/button";
import { PRIMARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { ScreenSpinner } from "@/startup/LoadingScreen";
import { MessageScreen } from "@/startup/MessageScreen";
import { quit } from "@/startup/StartupGate";

/** Everything but ⌘, (⌘W and ⌘Q are the native menu's). */
const SUPPRESSED = SHORTCUTS.map((def) => def.id).filter((id) => id !== "settings");

/**
 * Makes every other child of `<body>` inert while `screen` is up: the app, and the dialogs open over it, which are
 * portals there. One opened meanwhile is caught too. `aria-hidden` is left alone: an open dialog manages it, and
 * would not find it as it left it.
 */
function inertAllBut(screen: HTMLElement): () => void {
  const body = screen.ownerDocument.body;
  const changed: Element[] = [];
  const cover = () => {
    for (const element of Array.from(body.children)) {
      if (element === screen || element.tagName === "SCRIPT" || element.hasAttribute("inert")) continue;
      element.setAttribute("inert", "");
      changed.push(element);
    }
  };
  cover();
  const observer = new MutationObserver(cover);
  observer.observe(body, { childList: true });
  return () => {
    observer.disconnect();
    for (const element of changed) element.removeAttribute("inert");
  };
}

/**
 * The main window during a restore (backup-ux.md §8.9): « Restauration en cours… », or « Rouvrez Harvey pour terminer »
 * when only a restart can end it. It covers everything, open dialogs and toasts included, and takes the focus.
 */
export function RestoreScreen({ restart }: { restart: boolean }) {
  const screen = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useSuppressedShortcuts(SUPPRESSED);
  // Holds back a `harvey://` link, which stays pending in Rust.
  useModalOpen(true);

  useLayoutEffect(() => (screen.current ? inertAllBut(screen.current) : undefined), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new title is a new message, so it is read again.
  useEffect(() => title.current?.focus(), [restart]);

  // A dialog under the screen would take a click here, or Échap, as a wish to close it.
  useEffect(() => {
    const node = screen.current;
    const onPointerDown = (event: PointerEvent) => event.stopPropagation();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") event.stopImmediatePropagation();
    };
    node?.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      node?.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);

  return createPortal(
    <MessageScreen
      ref={screen}
      // Over the toasts (60). An open dialog turns off the pointer on `<body>`.
      className="pointer-events-auto fixed inset-0 z-[70] overflow-y-auto"
      icon={
        restart ? (
          <TriangleAlert className="size-5 text-statut-attention" strokeWidth={1.5} aria-hidden="true" />
        ) : (
          <ScreenSpinner />
        )
      }
      title={t(restart ? "backup.restart.title" : "backup.restoring.title")}
      titleRef={title}
      body={t(restart ? "backup.restart.body" : "backup.restoring.body")}
      alert={restart}
    >
      {restart && (
        <Button type="button" className={PRIMARY_BUTTON} onClick={quit}>
          {t("startup.quit")}
        </Button>
      )}
    </MessageScreen>,
    document.body,
  );
}
