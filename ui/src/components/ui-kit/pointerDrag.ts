import { DRAG_THRESHOLD_PX } from "./reorder";

export interface PointerDragHandlers {
  /** How far the pointer has gone, against the threshold. Default: in any direction. */
  distance?: (event: PointerEvent) => number;
  /** The threshold is passed; `onMove` follows with the same event. */
  onStart?: () => void;
  onMove: (event: PointerEvent) => void;
  /** Released. */
  onDrop: (event: PointerEvent) => void;
  /** The system took the pointer away. */
  onLost: (event: PointerEvent) => void;
  /** `Échap`. */
  onCancel: () => void;
}

/**
 * Follows the pointer from a `pointerdown` until its release (#44 §5.6), for the rows of a list and the cards of a
 * board. Nothing is called before the threshold is passed: a release until then is a click. Returns what stops it
 * without a word; stopping twice does nothing.
 */
export function startPointerDrag(
  down: { clientX: number; clientY: number },
  { distance, onStart, onMove, onDrop, onLost, onCancel }: PointerDragHandlers,
): () => void {
  const travelled = distance ?? ((ev) => Math.hypot(ev.clientX - down.clientX, ev.clientY - down.clientY));
  let started = false;
  let stopped = false;

  const move = (ev: PointerEvent) => {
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
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", lost);
    window.removeEventListener("keydown", key, true);
    document.body.style.userSelect = "";
  };
  document.body.style.userSelect = "none";
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", lost);
  window.addEventListener("keydown", key, true);
  return stop;
}
