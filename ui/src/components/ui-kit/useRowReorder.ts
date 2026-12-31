/**
 * The reorder gestures of a list (#44 §5.6, §5.7), shared by the reference lists and the contact points: pick up with
 * the pointer or `Espace` / `↩` on the row's `RowHandle`, move, drop. The list draws the rows (`drag.order` while the
 * keyboard holds one, `drag.lift` and `drag.indicator` under the pointer) and stores the order it is given.
 */
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { t } from "@/i18n";
import { useAnnounce } from "./announce";
import {
  AUTO_SCROLL_EDGE_PX,
  AUTO_SCROLL_STEP_PX,
  DRAG_THRESHOLD_PX,
  landingIndex,
  moveTo,
  sameMembers,
} from "./reorder";

export interface RowDrag {
  id: string;
  mode: "keyboard" | "pointer";
  /** The order shown while the row is held; dropped as is. */
  order: string[];
  origin: number;
  /** Pointer: the row's offset from where it was picked up. */
  lift: number;
  /** Pointer: the drop indicator's offset from the top of the rows. */
  indicator: number | null;
}

export interface RowReorderOptions {
  /** The rows, in the stored order. */
  ids: readonly string[];
  /** The list's name and a row's, for the announcements. */
  listName: string;
  labelOf: (id: string) => string | undefined;
  disabled?: boolean;
  /** A pointer released outside it drops nothing. */
  containerRef: RefObject<HTMLElement | null>;
  /** The element the indicator is placed in; it holds the rows. */
  rowsRef: RefObject<HTMLElement | null>;
  rowElement: (id: string) => Element | null | undefined;
  onPickUp?: (id: string) => void;
  /** The row was put down by keyboard, moved or not: its handle keeps the focus. */
  onKeyboardDrop?: (id: string) => void;
  /** A new order to store; announced already. */
  onReorder: (id: string, order: string[]) => void;
  /** A row came or went while one was held: the move is dropped. */
  onInterrupted?: () => void;
}

export function useRowReorder(options: RowReorderOptions) {
  const announce = useAnnounce();
  const latest = useRef(options);
  latest.current = options;
  const [drag, setDragState] = useState<RowDrag | null>(null);
  const dragRef = useRef(drag);
  const pointerCleanup = useRef<(() => void) | null>(null);
  const { ids, listName, labelOf } = options;

  const setDrag = (next: RowDrag | null) => {
    dragRef.current = next;
    setDragState(next);
  };

  useEffect(() => () => pointerCleanup.current?.(), []);

  const cancel = (announceIt: boolean) => {
    const current = dragRef.current;
    if (!current) return;
    pointerCleanup.current?.();
    setDrag(null);
    const label = labelOf(current.id);
    if (announceIt && label !== undefined)
      announce(t("ref.reorder.cancel", { label, n: current.origin + 1, total: current.order.length }));
  };

  const drop = (current: RowDrag) => {
    pointerCleanup.current?.();
    setDrag(null);
    const { labelOf, listName, onKeyboardDrop, onReorder } = latest.current;
    const label = labelOf(current.id);
    if (label === undefined) return;
    const index = current.order.indexOf(current.id);
    const at = { label, n: index + 1, total: current.order.length };
    if (current.mode === "keyboard") onKeyboardDrop?.(current.id);
    if (index === current.origin) {
      if (current.mode === "keyboard") announce(t("ref.reorder.cancel", at));
      return;
    }
    announce(t("ref.reorder.drop", { list: listName, ...at }));
    onReorder(current.id, current.order);
  };

  // A refetch while a row is held never moves it; a row added or removed meanwhile cancels the pick-up.
  useEffect(() => {
    const current = dragRef.current;
    if (current && !sameMembers(current.order, ids)) {
      cancel(false);
      latest.current.onInterrupted?.();
    }
  });

  const onKeyDown = (id: string, event: KeyboardEvent<HTMLElement>) => {
    const current = dragRef.current;
    const key = event.key;
    const label = labelOf(id) ?? "";
    if (!current) {
      if (key !== " " && key !== "Enter") return;
      event.preventDefault();
      if (options.disabled) return;
      const order = [...ids];
      const origin = order.indexOf(id);
      options.onPickUp?.(id);
      setDrag({ id, mode: "keyboard", order, origin, lift: 0, indicator: null });
      announce(t("ref.reorder.pickup", { label, n: origin + 1, total: order.length }));
      return;
    }
    if (current.id !== id || current.mode !== "keyboard") return;
    if (key === "Tab") return cancel(true);
    event.preventDefault();
    event.stopPropagation();
    if (key === " " || key === "Enter") return drop(current);
    if (key === "Escape") return cancel(true);
    const index = current.order.indexOf(id);
    const targets: Record<string, number> = {
      ArrowUp: index - 1,
      ArrowDown: index + 1,
      Home: 0,
      End: current.order.length - 1,
    };
    const target = targets[key];
    if (target === undefined) return;
    const order = moveTo(current.order, id, target);
    const landed = order.indexOf(id);
    if (landed === index) return;
    setDrag({ ...current, order });
    announce(t("ref.reorder.move", { list: listName, label, n: landed + 1, total: order.length }));
    requestAnimationFrame(() => latest.current.rowElement(id)?.scrollIntoView({ block: "nearest" }));
  };

  // Leaving the handle while a row is held cancels the move (#44 D15).
  const onBlur = (id: string) => {
    const current = dragRef.current;
    if (current?.mode === "keyboard" && current.id === id) cancel(true);
  };

  const onPointerDown = (id: string, event: ReactPointerEvent<HTMLElement>) => {
    if (options.disabled || event.button !== 0 || dragRef.current) return;
    const startY = event.clientY;
    const scroller = options.containerRef.current?.closest("main") ?? null;
    const startScroll = scroller?.scrollTop ?? 0;
    const origin = ids.indexOf(id);
    let started = false;
    let held: RowDrag | null = null;

    const onMove = (ev: PointerEvent) => {
      const { ids, rowElement, rowsRef, onPickUp } = latest.current;
      const lift = ev.clientY - startY + ((scroller?.scrollTop ?? 0) - startScroll);
      if (!started && Math.abs(lift) < DRAG_THRESHOLD_PX) return;
      if (!started) onPickUp?.(id);
      started = true;
      const others = ids.filter((other) => other !== id);
      const rects = others.map((other) => rowElement(other)?.getBoundingClientRect() ?? { top: 0, bottom: 0 });
      const landing = landingIndex(rects, ev.clientY);
      const top = rowsRef.current?.getBoundingClientRect().top ?? 0;
      const edge = landing === 0 ? rects[0]?.top : rects[landing - 1]?.bottom;
      held = {
        id,
        mode: "pointer",
        order: moveTo(others, id, landing),
        origin,
        lift,
        indicator: edge === undefined ? null : edge - top,
      };
      setDrag(held);
      if (scroller) {
        const box = scroller.getBoundingClientRect();
        if (ev.clientY < box.top + AUTO_SCROLL_EDGE_PX) scroller.scrollTop -= AUTO_SCROLL_STEP_PX;
        else if (ev.clientY > box.bottom - AUTO_SCROLL_EDGE_PX) scroller.scrollTop += AUTO_SCROLL_STEP_PX;
      }
    };
    const onUp = (ev: PointerEvent) => {
      cleanup();
      if (!started || !held) return;
      const box = latest.current.containerRef.current?.getBoundingClientRect();
      const inside =
        !box ||
        (ev.clientX >= box.left && ev.clientX <= box.right && ev.clientY >= box.top && ev.clientY <= box.bottom);
      if (inside) drop(held);
      else setDrag(null);
    };
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      cleanup();
      if (started) setDrag(null);
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey, true);
      document.body.style.userSelect = "";
      pointerCleanup.current = null;
    };
    pointerCleanup.current?.();
    pointerCleanup.current = cleanup;
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey, true);
  };

  return { drag, isDragging: () => dragRef.current !== null, cancel, onKeyDown, onPointerDown, onBlur };
}
