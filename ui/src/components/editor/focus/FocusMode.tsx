/**
 * Editor focus mode (#53, spec decisions 1-7, ux-notes, ui-notes): a `RichTextEditor` variant `document` that the
 * user can switch to a full-window reading layer (button, `⇧⌘↩`; `Échap` leaves), with native full screen on top.
 *
 * The layer is the same DOM subtree with a state attribute (`data-active`, CSS `position: fixed`), never a portal or
 * a second editor: BlockNote's instance, selection, undo stack, IME state and the host's autosave session are the
 * same before and after (decision 2). The bar is one element too: the status row (save status + entry button)
 * normally, the top bar (title, save status, exit button) in focus mode, so the save status and its live region are
 * mounted once (decision 7).
 */
import { Maximize2, Minimize2 } from "lucide-react";
import { type Ref, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { NAV_IDS } from "@/app/nav";
import { chordOf, type ShortcutId, useShortcutHandler, useSuppressedShortcuts } from "@/app/shortcuts";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { ICON, ICON_BUTTON } from "@/lib/controlClasses";
import { isAppError } from "@/lib/errors";
import { commands, events, listenWhileActive } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { SaveStatus } from "../autosave/SaveStatus";
import type { AutosaveStatus } from "../autosave/session";
import { RichTextEditor, type RichTextEditorHandle, type RichTextEditorProps } from "../RichTextEditor";
import { escapeLeavesFocus } from "./escape";
import { inertAround } from "./shell-inert";
import { addFocusTarget, pickFocusTarget } from "./targets";
import { useFocusBar } from "./useFocusBar";

export type FocusModeProps = Omit<RichTextEditorProps, "variant" | "status"> & {
  /** The document's title, shown in the top bar; « Sans titre » when empty. */
  title?: string;
  /** The host's autosave status (#52): shown next to the entry button, and in the top bar in focus mode. */
  status?: AutosaveStatus;
};

/** Shortcuts acting on the shell or the page under the layer, which are inert while focus mode is on (ux-notes §5). */
const SUPPRESSED: readonly ShortcutId[] = [...NAV_IDS.map((id) => `go.${id}` as const), "toggle_sidebar", "new"];

/** Statuses that keep the bar visible: the save is not reliable (ux-notes §3). */
const HOLDING_STATUSES: ReadonlySet<AutosaveStatus> = new Set<AutosaveStatus>(["offline", "failed"]);

const NOTICE_SELECTOR = ".harvey-autosave-notice, .harvey-notice p";

/**
 * A full-screen request that started a transition and got no settled event within this long was refused by macOS:
 * the bar switches to the fallback layout (api-contract §1, lead's timeout rule). A later event still corrects it.
 */
export const FULLSCREEN_SETTLE_TIMEOUT_MS = 2000;

type FullscreenReply = { fullscreen: boolean; transition: boolean };

/** Requests of this window, chained so they reach Rust in the order the user toggled (async commands do not). */
let lastRequest: Promise<unknown> = Promise.resolve();

/**
 * Asks Rust for native full screen (or to leave the one focus mode entered). Never throws: a refusal or a failure
 * leaves the in-window layout as the whole mode (fallback); only the error kind is logged. Returns the state the
 * window is in or heading to and whether the call started a transition, `null` on failure.
 */
function requestNativeFullscreen(enter: boolean): Promise<FullscreenReply | null> {
  const request = lastRequest.then(async (): Promise<FullscreenReply | null> => {
    try {
      const result = await commands.windowFocusFullscreen(enter);
      if (result.status === "ok") {
        const { fullscreen, transition } = result.data as { fullscreen: boolean; transition?: boolean };
        return { fullscreen, transition: transition ?? false };
      }
      console.warn(`window_focus_fullscreen: ${isAppError(result.error) ? result.error.kind : "internal"}`);
    } catch {
      console.warn("window_focus_fullscreen: internal");
    }
    return null;
  });
  lastRequest = request;
  return request;
}

/** Scrolls the caret line to the vertical centre if it is out of view; otherwise nothing moves (ux-notes §2). */
function revealCaret(): void {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0) return;
  const range = selection.getRangeAt(0);
  // jsdom has no layout for ranges.
  if (typeof range.getBoundingClientRect !== "function") return;
  const rect = range.getBoundingClientRect();
  const element = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  if (!element || (rect.top === 0 && rect.bottom === 0)) return;
  if (rect.top >= 0 && rect.bottom <= window.innerHeight) return;
  element.scrollIntoView({ block: "center" });
}

function assignRef<T>(ref: Ref<T> | undefined, value: T): void {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

export function FocusMode(props: FocusModeProps) {
  const { title, status, ref: hostRef, ...editorProps } = props;
  const disabled = editorProps.disabled ?? false;
  const [active, setActive] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  // A requested transition waiting for its settled event (`data-fullscreen-transition`, read by the e2e spec).
  const [transitioning, setTransitioning] = useState(false);
  // Settled events seen: one that comes before the request's reply already settled the transition.
  const settledEvents = useRef(0);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const [noticeShown, setNoticeShown] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const handle = useRef<RichTextEditorHandle | null>(null);
  const descriptionId = useId();

  const activeRef = useRef(active);
  const disabledRef = useRef(disabled);
  useEffect(() => {
    activeRef.current = active;
    disabledRef.current = disabled;
  });

  const setHandle = useCallback(
    (value: RichTextEditorHandle | null) => {
      handle.current = value;
      assignRef(hostRef, value);
    },
    [hostRef],
  );

  // A disabled editor cannot enter, but one disabled while on can still leave by the shortcut it advertises.
  const toggle = useCallback(() => {
    if (disabledRef.current && !activeRef.current) return;
    setActive((on) => !on);
  }, []);

  // `⇧⌘↩`: every mounted FocusMode registers, the shared list picks the target (decision 3).
  useEffect(() => addFocusTarget({ root: () => rootRef.current, active: () => activeRef.current, toggle }), [toggle]);
  useShortcutHandler("focus_mode", () => pickFocusTarget()?.toggle(), "page");
  useSuppressedShortcuts(SUPPRESSED, active);

  // The shell is inert and hidden from VoiceOver before the next paint.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!active || !root) return;
    return inertAround(root);
  }, [active]);

  // Each toggle (not the first render): the editor gets the focus back with its selection, then the announcement and
  // the native full-screen request, which is never awaited by the layout.
  const shownActive = useRef(false);
  useEffect(() => {
    if (shownActive.current === active) return;
    shownActive.current = active;
    handle.current?.focus();
    revealCaret();
    handle.current?.announce(t(active ? "focus.announce_on" : "focus.announce_off"));
    const eventsBefore = settledEvents.current;
    void requestNativeFullscreen(active).then((reply) => {
      if (reply === null || activeRef.current !== active || settledEvents.current !== eventsBefore) return;
      setFullscreen(reply.fullscreen);
      setTransitioning(active && reply.transition);
    });
  }, [active]);

  // No settled event in time after a requested transition: macOS refused it, show the traffic-lights layout.
  useEffect(() => {
    if (!active || !transitioning) return;
    const timer = setTimeout(() => {
      setTransitioning(false);
      setFullscreen(false);
    }, FULLSCREEN_SETTLE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [active, transitioning]);

  // Unmounted while on: leave silently, and leave the full screen focus mode entered (Rust knows which).
  useEffect(
    () => () => {
      if (activeRef.current) void requestNativeFullscreen(false);
    },
    [],
  );

  // The settled native state drives the top bar's left padding (traffic lights or not).
  useEffect(() => {
    if (!active) {
      setTransitioning(false);
      return;
    }
    return listenWhileActive(events.focusFullscreenChanged, "focus-fullscreen-changed", (payload) => {
      settledEvents.current++;
      setTransitioning(false);
      setFullscreen(payload.fullscreen);
    });
  }, [active]);

  // `Échap` leaves, unless something else takes it (decision 4).
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root || !escapeLeavesFocus(event, root)) return;
      // BlockNote would blur the editor: the exit puts the focus back in it instead.
      event.preventDefault();
      event.stopPropagation();
      setActive(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [active]);

  // A notice (autosave or paste) pins the bar visible; only the two notice slots are watched, never the document.
  useEffect(() => {
    const root = rootRef.current;
    if (!active || !root) {
      setNoticeShown(false);
      // The exit tooltip unmounts with the mode (⇧⌘↩ under a hovering pointer) without reporting its close.
      setTooltipOpen(false);
      return;
    }
    const check = () => setNoticeShown(root.querySelector(NOTICE_SELECTOR) !== null);
    check();
    const observer = new MutationObserver(check);
    for (const slot of root.querySelectorAll(".harvey-autosave-notice-slot, .harvey-notice"))
      observer.observe(slot, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [active]);

  const held = noticeShown || tooltipOpen || (status !== undefined && HOLDING_STATUSES.has(status));
  const barVisible = useFocusBar({ active, layer: rootRef, bar: barRef, held });
  const chord = chordOf("focus_mode");
  // The fallback layout keeps the bar draggable, as the title bar it covers (ux-notes §2).
  const drag = active && !fullscreen ? { "data-tauri-drag-region": "" } : {};
  // Landmark and group only while on (ux-notes §7): normally the wrapper and the status row are plain containers.
  const layerRole = active ? { role: "region", "aria-label": t("focus.enter") } : {};
  const barRole = active ? { role: "group", "aria-label": t("focus.bar_label") } : {};

  return (
    <div
      ref={rootRef}
      className="harvey-focus"
      data-active={active || undefined}
      data-fullscreen={(active && fullscreen) || undefined}
      data-fullscreen-transition={(active && transitioning) || undefined}
      {...layerRole}
    >
      <TooltipProvider>
        <div ref={barRef} className="harvey-focus-bar" data-hidden={!barVisible || undefined} {...barRole} {...drag}>
          {active && (
            <span className="harvey-focus-title" {...drag}>
              {title || t("focus.untitled")}
            </span>
          )}
          {status !== undefined && <SaveStatus status={status} />}
          {active ? (
            <Tooltip key="exit" onOpenChange={setTooltipOpen}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className={cn(ICON_BUTTON, "size-7")}
                  aria-label={t("focus.exit")}
                  aria-describedby={descriptionId}
                  aria-keyshortcuts="Escape Shift+Meta+Enter"
                  onClick={() => setActive(false)}
                >
                  <Minimize2 aria-hidden="true" className={ICON} strokeWidth={1.5} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="end">
                {t("focus.exit")}
                <span className="text-border">{t("focus.key_escape")}</span>
                <span className="text-border">{chord}</span>
              </TooltipContent>
            </Tooltip>
          ) : (
            <Tooltip key="enter" {...(disabled ? { open: false } : {})}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  // 28 px in the 16 px status row: the negative margin keeps the row and the title in place.
                  className={cn(
                    ICON_BUTTON,
                    "-my-1.5 size-7 aria-disabled:pointer-events-none aria-disabled:opacity-60",
                  )}
                  aria-label={t("focus.enter")}
                  aria-describedby={descriptionId}
                  aria-keyshortcuts="Shift+Meta+Enter"
                  aria-disabled={disabled || undefined}
                  tabIndex={disabled ? -1 : undefined}
                  onClick={toggle}
                >
                  <Maximize2 aria-hidden="true" className={ICON} strokeWidth={1.5} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="end">
                {t("focus.enter")}
                <span className="text-border">{chord}</span>
              </TooltipContent>
            </Tooltip>
          )}
          <span id={descriptionId} hidden>
            {active ? t("focus.exit_shortcuts_description", { chord }) : t("focus.shortcut_description", { chord })}
          </span>
        </div>
      </TooltipProvider>
      <RichTextEditor {...editorProps} ref={setHandle} variant="document" />
    </div>
  );
}
