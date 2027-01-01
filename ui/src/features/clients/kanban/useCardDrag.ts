/** The drag of a card (clients-ux.md §4): what is under the pointer, the scrolling near the edges, the way back. */
import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { startPointerDrag } from "@/components/ui-kit/pointerDrag";
import { rootFontPx } from "@/components/ui-kit/rootFontPx";
import { OTHER_COLUMN } from "../board";
import type { ClientRow } from "../queries";
import { CARDS, COLUMN, cardLink } from "./dom";

const EDGE_REM = 3;
/** At the very edge, or past it. */
const MAX_SCROLL_PX_PER_S = 1200;
/** The card goes back to its place in this time (§4). */
const RETURN_MS = 120;

export interface CardDrag {
  row: ClientRow;
  /** The column it was picked up in. */
  from: string;
  /** The column under the pointer. */
  over: string | null;
  /** Where the card was when it was picked up. */
  rect: { left: number; top: number; width: number };
  /** Let go without a move: it is on its way back. */
  returning: boolean;
}

interface CardDragOptions {
  boardRef: RefObject<HTMLElement | null>;
  /** Dropped on another column that takes cards. `row`: the prospect as it was when picked up. */
  onDrop: (row: ClientRow, column: string) => void;
  /** Let go anywhere else, except on its own column. */
  onCancel: (row: ClientRow) => void;
}

/** From -1 (the start) to 1 (the end): how much a scroller moves with the pointer at `at`. */
export function edgePull(at: number, start: number, end: number, edge: number): number {
  const pull = (distance: number) => Math.min(1, Math.max(0, 1 - distance / edge));
  return pull(end - at) - pull(at - start);
}

const within = (box: DOMRect, x: number, y: number) =>
  x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;

/** The release that ends a drag is also a click for the browser, on the card's link when it comes back over it. */
function swallowClick(): void {
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, true), 0);
}

export function useCardDrag(options: CardDragOptions) {
  const latest = useRef(options);
  latest.current = options;
  const [drag, setDragState] = useState<CardDrag | null>(null);
  const dragRef = useRef(drag);
  const liftedRef = useRef<HTMLDivElement | null>(null);
  /** The lifted card's offset from where it was picked up; written to the page without a render. */
  const offset = useRef({ x: 0, y: 0 });
  const stopRef = useRef<(() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const setDrag = useCallback((next: CardDrag | null) => {
    dragRef.current = next;
    setDragState(next);
  }, []);
  const place = useCallback((x: number, y: number) => {
    offset.current = { x, y };
    if (liftedRef.current) liftedRef.current.style.transform = `translate(${x}px, ${y}px)`;
  }, []);
  const lifted = useCallback(
    (element: HTMLDivElement | null) => {
      liftedRef.current = element;
      if (element) place(offset.current.x, offset.current.y);
    },
    [place],
  );

  /** Drops everything without a word: the card is gone from the board, or the board from the page. */
  const abort = useCallback(() => {
    stopRef.current?.();
    clearTimeout(timer.current);
    if (dragRef.current) setDrag(null);
  }, [setDrag]);
  useEffect(() => abort, [abort]);

  const goBack = (held: CardDrag) => {
    const slot = cardLink(latest.current.boardRef.current, held.row.id)?.getBoundingClientRect();
    if (!slot) return setDrag(null);
    setDrag({ ...held, over: null, returning: true });
    place(slot.left - held.rect.left, slot.top - held.rect.top);
    timer.current = setTimeout(() => setDrag(null), RETURN_MS);
  };

  const onPointerDown = (row: ClientRow, from: string, event: ReactPointerEvent<HTMLElement>) => {
    // ⌃-click is a right click.
    if (event.button !== 0 || event.ctrlKey || dragRef.current) return;
    const down = { clientX: event.clientX, clientY: event.clientY };
    const box = event.currentTarget.getBoundingClientRect();
    const pointer = { x: down.clientX, y: down.clientY };
    let frame = 0;
    let last = 0;
    let edge = 0;

    const columnUnder = (board: HTMLElement): HTMLElement | null => {
      if (!within(board.getBoundingClientRect(), pointer.x, pointer.y)) return null;
      const columns = board.querySelectorAll<HTMLElement>(`[${COLUMN}]`);
      return [...columns].find((column) => within(column.getBoundingClientRect(), pointer.x, pointer.y)) ?? null;
    };
    const update = (): HTMLElement | null => {
      const { current: board } = latest.current.boardRef;
      const { current: held } = dragRef;
      if (!board || !held) return null;
      // Read before it is written: the page is laid out once.
      const column = columnUnder(board);
      place(pointer.x - down.clientX, pointer.y - down.clientY);
      const over = column?.getAttribute(COLUMN) ?? null;
      if (over !== held.over) setDrag({ ...held, over });
      return column;
    };
    // Every frame, and not on a move: the columns go on passing under a pointer held still at the edge.
    const tick = (now: number) => {
      const step = MAX_SCROLL_PX_PER_S * Math.min(0.05, last === 0 ? 0 : (now - last) / 1000);
      last = now;
      const { current: board } = latest.current.boardRef;
      const area = board?.getBoundingClientRect();
      if (board && area && pointer.y >= area.top && pointer.y <= area.bottom) {
        board.scrollLeft += step * edgePull(pointer.x, area.left, area.right, edge);
      }
      const cards = update()?.querySelector<HTMLElement>(`[${CARDS}]`);
      const body = cards?.getBoundingClientRect();
      if (cards && body) cards.scrollTop += step * edgePull(pointer.y, body.top, body.bottom, edge);
      frame = requestAnimationFrame(tick);
    };
    const end = (): CardDrag | null => {
      cancelAnimationFrame(frame);
      return dragRef.current;
    };
    const cancel = () => {
      const held = end();
      if (!held) return;
      goBack(held);
      latest.current.onCancel(row);
    };

    // An earlier press whose release never reached the window would drag its own card too.
    stopRef.current?.();
    const stop = startPointerDrag(down, {
      onStart: () => {
        const rect = { left: box.left, top: box.top, width: box.width };
        edge = EDGE_REM * rootFontPx();
        setDrag({ row, from, over: from, rect, returning: false });
        frame = requestAnimationFrame(tick);
      },
      onMove: (ev) => {
        pointer.x = ev.clientX;
        pointer.y = ev.clientY;
        update();
      },
      onDrop: (ev) => {
        swallowClick();
        pointer.x = ev.clientX;
        pointer.y = ev.clientY;
        update();
        const held = end();
        if (!held) return;
        if (held.over === from) return goBack(held);
        if (held.over === null || held.over === OTHER_COLUMN) return cancel();
        setDrag(null);
        latest.current.onDrop(row, held.over);
      },
      onLost: cancel,
      onCancel: () => {
        // The button is still down.
        window.addEventListener("pointerup", swallowClick, { once: true });
        // A release the window never saw must not eat the next click.
        window.addEventListener("pointerdown", () => window.removeEventListener("pointerup", swallowClick), {
          capture: true,
          once: true,
        });
        cancel();
      },
    });
    stopRef.current = () => {
      stop();
      cancelAnimationFrame(frame);
    };
  };

  return { drag, lifted, abort, onPointerDown };
}
