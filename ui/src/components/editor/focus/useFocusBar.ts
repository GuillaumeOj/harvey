/**
 * Visibility of the focus-mode top bar (ux-notes §3): one `visible | hidden` state, visible on enter, hidden 1 s after
 * the last typing keystroke, shown again by pointer movement in the reveal zone or by keyboard focus entering the
 * bar. A hold (notice, unreliable save, open tooltip, pointer over the bar, focus inside it) keeps it visible; when
 * the hold ends the bar stays until the next typing.
 *
 * Hiding is `opacity: 0` + `pointer-events: none` in CSS (`data-hidden`): the bar stays in the tab order and the
 * accessibility tree, so `focus-within` can reveal it.
 */
import { type RefObject, useEffect, useRef, useState } from "react";

export const HIDE_AFTER_TYPING_MS = 1000;
export const HIDE_AFTER_LEAVE_MS = 800;
/** Top of the layer, full width, the bar's own area included. */
const REVEAL_ZONE_PX = 64;
/** Pointer movement below this distance is jitter, not a reveal. */
const POINTER_JITTER_PX = 4;

const EDITING_KEYS = new Set(["Backspace", "Delete", "Enter"]);

/** A keystroke that types: a printable key, `Backspace`, `Delete` or `Entrée`; never a ⌘ / ⌃ chord or a bare modifier. */
export function isTypingKey(event: KeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey) return false;
  return EDITING_KEYS.has(event.key) || [...event.key].length === 1;
}

type Options = {
  active: boolean;
  layer: RefObject<HTMLElement | null>;
  bar: RefObject<HTMLElement | null>;
  /** Something that keeps the bar visible (notice, offline / failed status, open tooltip). */
  held: boolean;
};

export function useFocusBar({ active, layer, bar, held }: Options): boolean {
  const [shown, setShown] = useState(true);
  const heldRef = useRef(held);
  useEffect(() => {
    heldRef.current = held;
  });
  // Shared with the hold effect below, so a hold that starts can cancel a pending hide.
  const cancelHide = useRef<() => void>(() => {});

  useEffect(() => {
    const layerEl = layer.current;
    const barEl = bar.current;
    if (!active) {
      // Back to visible on exit, so the next entry does not paint one frame with the bar still hidden from the last one.
      setShown(true);
      return;
    }
    if (!layerEl || !barEl) return;
    setShown(true);
    let typed = false;
    let inZone = false;
    let overBar = false;
    let focusInBar = barEl.contains(barEl.ownerDocument.activeElement);
    let last: { x: number; y: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const stop = () => {
      clearTimeout(timer);
      timer = undefined;
    };
    const cancel = () => {
      stop();
      typed = false;
    };
    cancelHide.current = cancel;
    const show = () => {
      cancel();
      setShown(true);
    };
    const leaveZone = () => {
      inZone = false;
      hideLater(HIDE_AFTER_LEAVE_MS, true);
    };
    /** Hides after `ms` unless something holds the bar then; `afterTyping`: only if the user typed since it showed. */
    const hideLater = (ms: number, afterTyping: boolean) => {
      stop();
      timer = setTimeout(() => {
        timer = undefined;
        if (heldRef.current || inZone || overBar || focusInBar) return;
        if (afterTyping && !typed) return;
        setShown(false);
      }, ms);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest(".bn-editor") || !isTypingKey(event)) return;
      typed = true;
      hideLater(HIDE_AFTER_TYPING_MS, false);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (last && Math.hypot(event.clientX - last.x, event.clientY - last.y) < POINTER_JITTER_PX) return;
      const first = last === null;
      last = { x: event.clientX, y: event.clientY };
      if (first) return;
      // The active layer is fixed at the top of the window: no layout read on the pointer path.
      const nowInZone = event.clientY < REVEAL_ZONE_PX;
      if (nowInZone && !inZone) {
        inZone = true;
        show();
      } else if (!nowInZone && inZone) leaveZone();
    };
    const onLayerLeave = () => {
      last = null;
      if (inZone) leaveZone();
    };
    const onBarEnter = () => {
      overBar = true;
    };
    const onBarLeave = () => {
      overBar = false;
      if (!inZone) hideLater(HIDE_AFTER_LEAVE_MS, true);
    };
    const onFocusIn = () => {
      focusInBar = true;
      show();
    };
    const onFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget instanceof Node && barEl.contains(event.relatedTarget)) return;
      focusInBar = false;
      hideLater(HIDE_AFTER_LEAVE_MS, true);
    };

    layerEl.addEventListener("keydown", onKeyDown, true);
    layerEl.addEventListener("pointermove", onPointerMove);
    layerEl.addEventListener("pointerleave", onLayerLeave);
    barEl.addEventListener("pointerenter", onBarEnter);
    barEl.addEventListener("pointerleave", onBarLeave);
    barEl.addEventListener("focusin", onFocusIn);
    barEl.addEventListener("focusout", onFocusOut);
    return () => {
      stop();
      cancelHide.current = () => {};
      layerEl.removeEventListener("keydown", onKeyDown, true);
      layerEl.removeEventListener("pointermove", onPointerMove);
      layerEl.removeEventListener("pointerleave", onLayerLeave);
      barEl.removeEventListener("pointerenter", onBarEnter);
      barEl.removeEventListener("pointerleave", onBarLeave);
      barEl.removeEventListener("focusin", onFocusIn);
      barEl.removeEventListener("focusout", onFocusOut);
    };
  }, [active, layer, bar]);

  // A hold that starts shows the bar and cancels a pending hide; the hide timer restarts only on the next typing.
  useEffect(() => {
    if (!active || !held) return;
    cancelHide.current();
    setShown(true);
  }, [active, held]);

  return !active || shown || held;
}
