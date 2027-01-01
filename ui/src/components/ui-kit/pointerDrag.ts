import { DRAG_THRESHOLD_PX } from "./reorder";

interface PointerDragHandlers {
  /** How far the pointer has gone, against the threshold. Default: in any direction. */
  distance?: (event: PointerEvent) => number;
  /** The threshold is passed; `onMove` follows with the same event. */
  onStart?: () => void;
  onMove: (event: PointerEvent) => void;
  /** Released. */
  onDrop: (event: PointerEvent) => void;
  /** The system took the pointer away, or its release never reached the window: that is no drop. */
  onLost: (event: PointerEvent) => void;
  /** `Échap`. */
  onCancel: () => void;
}

/**
 * Follows the pointer from a `pointerdown` until its release (#44 §5.6), for the rows of a list and the cards of a
 * board. Nothing is called before the threshold is passed: a release until then is a click. Returns what stops it
 * without a word; stopping twice does nothing. A new press ends an earlier one: the caller has nothing to stop first.
 */
export function startPointerDrag(
  down: { clientX: number; clientY: number },
  { distance, onStart, onMove, onDrop, onLost, onCancel }: PointerDragHandlers,
): () => void {
  const travelled = distance ?? ((ev) => Math.hypot(ev.clientX - down.clientX, ev.clientY - down.clientY));
  let started = false;
  let stopped = false;

  const move = (ev: PointerEvent) => {
    // No button is down: the release was lost (outside the window, behind a system dialog).
    if (ev.buttons === 0) return lost(ev);
    if (!started) {
      if (travelled(ev) < DRAG_THRESHOLD_PX) return;
      started = true;
      onStart?.();
    }
    onMove(ev);
  };
  const up = (ev: PointerEvent) => {
    stop();
    if (started) onDrop(ev);
  };
  const lost = (ev: PointerEvent) => {
    stop();
    if (started) onLost(ev);
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    stop();
    if (started) onCancel();
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerdown", lost, true);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", lost);
    window.removeEventListener("keydown", key, true);
    document.body.style.userSelect = "";
  };
  document.body.style.userSelect = "none";
  window.addEventListener("pointermove", move);
  // A new press without a move in between: the release of this one was lost too. Captured, so that it ends before the
  // new one starts; the press under way is already past this phase.
  window.addEventListener("pointerdown", lost, true);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", lost);
  window.addEventListener("keydown", key, true);
  return stop;
}
