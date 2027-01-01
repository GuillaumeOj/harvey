import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { chordOf, useShortcutHandler } from "@/app/shortcuts";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { TEXT_BUTTON } from "../buttons";
import {
  getRemainingMs,
  getToasts,
  pauseToasts,
  resumeToasts,
  runAction,
  subscribe,
  type ToastItem,
  type ToastKind,
  toast,
} from "./store";

const ICONS = {
  success: { Icon: CircleCheck, className: "text-statut-succes" },
  error: { Icon: CircleAlert, className: "text-destructive" },
  info: { Icon: Info, className: "text-statut-info" },
  undo: { Icon: CircleCheck, className: "text-statut-succes" },
} satisfies Record<ToastKind, { Icon: typeof Info; className: string }>;

/** What a screen reader hears when a toast appears: the message, and how to reach its action. */
function announcement(item: ToastItem): string {
  const message = item.message.replace(/\n/g, ". ");
  if (!item.action) return message;
  const chord = chordOf("toasts");
  return item.kind === "undo"
    ? t("toast.undo.announce", { message, chord })
    : t("toast.action.announce", { message: message.replace(/\.$/, ""), action: item.action.label, chord });
}

/** « 5 s » under reduced motion, where the bar does not move: refreshed once a second, read by nobody. */
function Seconds({ id }: { id: string }) {
  const [seconds, setSeconds] = useState(() => Math.ceil(getRemainingMs(id) / 1000));
  useEffect(() => {
    const handle = setInterval(() => setSeconds(Math.ceil(getRemainingMs(id) / 1000)), 1000);
    return () => clearInterval(handle);
  }, [id]);
  return (
    <span aria-hidden="true" className="hidden corps text-muted-foreground tabular-nums motion-reduce:inline">
      {t("toast.undo.seconds", { seconds })}
    </span>
  );
}

function ToastView({
  item,
  paused,
  leaving,
  onRemove,
}: {
  item: ToastItem;
  paused: boolean;
  leaving: boolean;
  /** Called before a button removes its toast: focus must leave first or it drops on the body. */
  onRemove: () => void;
}) {
  const { Icon, className: iconClass } = ICONS[item.kind];
  const [message, ...detail] = item.message.split("\n");
  const { action } = item;
  // An error's action leads somewhere (« Voir les détails »): under the message, without a countdown.
  // Beside any other action, a hidden × would keep room that the message needs: it takes the place of the icon instead,
  // so that nothing moves under the pointer. An error's stays visible, on the right.
  const beside = action !== undefined && item.kind !== "error";
  const actionButton = action && (
    <button
      type="button"
      data-toast-action=""
      aria-label={action.name}
      onClick={() => {
        onRemove();
        void runAction(item.id);
      }}
      // Under the message, the negative margin lines the label up with it, over the button's own padding.
      className={cn(TEXT_BUTTON, beside ? "h-5 shrink-0" : "mt-2 -ml-1 h-auto min-h-5 text-left")}
    >
      {action.label}
    </button>
  );
  return (
    <li
      data-toast-kind={item.kind}
      data-toast-id={item.id}
      {...(leaving && { inert: true, "aria-hidden": true })}
      className={cn(
        "group relative flex items-start gap-3 overflow-hidden rounded-(--rayon-moyen) border border-border bg-card py-3 pr-3 pl-4 shadow-flottant motion-safe:animate-[toast-in_var(--duree)_ease-out]",
        leaving && "pointer-events-none opacity-0 motion-safe:transition-opacity motion-safe:duration-100",
      )}
    >
      <span
        className={cn(
          "flex h-5 shrink-0 items-center",
          beside && "group-focus-within:invisible group-hover:invisible",
        )}
      >
        <Icon className={cn("size-[1rem]", iconClass)} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="corps text-foreground">{message}</p>
        {detail.length > 0 && <p className="corps text-muted-foreground">{detail.join(" ")}</p>}
        {!beside && actionButton}
      </div>
      {beside && <Seconds id={item.id} />}
      {beside && actionButton}
      <button
        type="button"
        data-toast-close=""
        aria-label={t("toast.close")}
        onClick={() => {
          onRemove();
          toast.dismiss(item.id);
        }}
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded-(--rayon-petit) text-muted-foreground hover:text-foreground",
          item.kind !== "error" &&
            "opacity-0 focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100",
          beside && "absolute top-3 left-3.5",
          FOCUS_RING,
        )}
      >
        <X className="size-[0.875rem]" aria-hidden="true" />
      </button>
      {beside && (
        <span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-0.5 bg-surface-separateur motion-reduce:hidden"
        >
          <span
            className="block h-full origin-left bg-primary"
            style={{
              animation: `toast-countdown ${item.durationMs}ms linear forwards`,
              animationPlayState: paused ? "paused" : "running",
              // A later render must not restart the bar: its start is the toast's, kept by the element.
            }}
          />
        </span>
      )}
    </li>
  );
}

/** The page's `h1` (after a navigation) when the element focus came from is gone. */
function fallbackFocus(): HTMLElement | null {
  return document.querySelector<HTMLElement>("main h1");
}

/**
 * The toasts of the store (kit-ux.md §3): top-right of the content, newest first, polite announcements, countdown on
 * those with an action beside the message, `⌥⌘T` to reach them (also inside a modal, whose focus trap is told to leave
 * the viewport alone).
 */
export function Toaster() {
  const toasts = useSyncExternalStore(subscribe, getToasts);
  const viewportRef = useRef<HTMLOListElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [backgrounded, setBackgrounded] = useState(() => !document.hasFocus());
  const [announced, setAnnounced] = useState({ text: "", n: 0 });
  const seen = useRef(new Set<string>());
  const paused = hovered || focused || backgrounded;

  useEffect(() => {
    if (paused) pauseToasts();
    else resumeToasts();
  }, [paused]);

  useEffect(() => () => resumeToasts(), []);

  // The viewport unmounts with the last toast, and with it any pointer or focus that was on it.
  const empty = toasts.length === 0;
  useEffect(() => {
    if (!empty) return;
    setHovered(false);
    setFocused(false);
  }, [empty]);

  // The countdown stops while the window is in the background (the time left is kept).
  useEffect(() => {
    const away = () => setBackgrounded(true);
    const back = () => setBackgrounded(false);
    window.addEventListener("blur", away);
    window.addEventListener("focus", back);
    return () => {
      window.removeEventListener("blur", away);
      window.removeEventListener("focus", back);
    };
  }, []);

  // New toasts are announced once, politely.
  useEffect(() => {
    const fresh = toasts.filter((item) => !seen.current.has(item.id));
    for (const item of toasts) seen.current.add(item.id);
    if (fresh.length > 0) setAnnounced((prev) => ({ text: fresh.map(announcement).join(" "), n: prev.n + 1 }));
  }, [toasts]);

  // A modal's focus trap pulls focus back to the dialog; focus moving into the viewport is not its business. These
  // listeners are registered before any dialog's, so they run first on `document` and end the event there.
  useEffect(() => {
    const inViewport = (target: EventTarget | null) =>
      target instanceof Node && !!viewportRef.current?.contains(target);
    const onFocusIn = (event: FocusEvent) => {
      if (inViewport(event.target)) event.stopImmediatePropagation();
    };
    const onFocusOut = (event: FocusEvent) => {
      if (inViewport(event.relatedTarget)) event.stopImmediatePropagation();
    };
    // A click on a toast is not an outside click for the dialog under it.
    const onPointerDown = (event: PointerEvent) => {
      if (inViewport(event.target)) event.stopImmediatePropagation();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  // A removed toast fades out for 100 ms (kit-ux.md §3.1) in the place it had, then goes.
  const [displayed, setDisplayed] = useState(() => toasts.map((item) => ({ item, leaving: false })));
  const displayedRef = useRef(displayed);
  displayedRef.current = displayed;
  useEffect(() => {
    const prev = displayedRef.current;
    const live = (id: string) => toasts.some((toastItem) => toastItem.id === id);
    const next = toasts.map((item) => ({ item, leaving: false }));
    // What just left, and what is still leaving, stay where they were.
    const gone = prev.filter((entry) => !live(entry.item.id));
    for (const entry of gone) {
      next.splice(Math.min(prev.indexOf(entry), next.length), 0, { item: entry.item, leaving: true });
    }
    setDisplayed(next);
    const fresh = gone.filter((entry) => !entry.leaving).map((entry) => entry.item.id);
    if (fresh.length === 0) return;
    // Not cleared on the next change: each leaving toast has its own timer to finish.
    setTimeout(
      () => setDisplayed((now) => now.filter((entry) => !(entry.leaving && fresh.includes(entry.item.id)))),
      100,
    );
  }, [toasts]);

  const restoreFocus = useCallback(() => {
    const target = returnTo.current?.isConnected ? returnTo.current : fallbackFocus();
    returnTo.current = null;
    target?.focus();
  }, []);

  const focusOutOfToast = useCallback(() => {
    if (viewportRef.current?.contains(document.activeElement)) restoreFocus();
  }, [restoreFocus]);

  // Échap on a focused toast dismisses it and nothing else. A modal's own Échap listens on `document` in the capture
  // phase, so this one sits on `window` and ends the event before it gets there.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !(event.target instanceof Element)) return;
      const id = event.target.closest<HTMLElement>("li[data-toast-id]")?.dataset.toastId;
      if (!id || !viewportRef.current?.contains(event.target)) return;
      event.stopPropagation();
      event.preventDefault();
      // Focus leaves first: removing the focused toast would drop it on the body.
      restoreFocus();
      toast.dismiss(id);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [restoreFocus]);

  useShortcutHandler("toasts", () => {
    const newest = viewportRef.current?.querySelector<HTMLElement>("li:not([inert])");
    const first =
      newest?.querySelector<HTMLElement>("[data-toast-action]") ??
      newest?.querySelector<HTMLElement>("[data-toast-close]");
    if (!first) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && !viewportRef.current?.contains(active))
      returnTo.current = active;
    first.focus();
  });

  return (
    <>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {/* The same text twice in a row is only spoken again if the node changes. */}
        {announced.text}
        {announced.n % 2 === 0 ? "" : "\u00a0"}
      </div>
      {displayed.length > 0 && (
        <section
          aria-label={t("toast.region", { chord: chordOf("toasts") })}
          // 16 px under the toolbar, or under the alert strip, which publishes its height (`BackupBanner`).
          // A live region (off: the announcer speaks) is kept out of a modal's aria-hidden lock.
          aria-live="off"
          className="pointer-events-auto fixed top-[calc(var(--coque-barre-outils-hauteur)+var(--bandeau-alerte-hauteur,0px)+16px)] right-4 z-[60] w-(--kit-toast-largeur) max-w-[90vw]"
          onPointerEnter={() => setHovered(true)}
          onPointerLeave={() => setHovered(false)}
          onFocus={() => setFocused(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
          }}
        >
          <ol ref={viewportRef} className="flex list-none flex-col gap-2 p-0">
            {displayed.map(({ item, leaving }) => (
              <ToastView key={item.id} item={item} paused={paused} leaving={leaving} onRemove={focusOutOfToast} />
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
