/** Which card of the board has the focus, through its moves and what changes elsewhere (clients-ux.md §6). */
import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { focusMainHeading } from "@/app/shell/focusHeading";
import { type BoardColumn, cardIn, neighbourOf } from "../board";
import { CARD, cardLink } from "./dom";

type Columns = readonly BoardColumn[];

const NONE: Columns = [];

export function useCardFocus(
  boardRef: RefObject<HTMLElement | null>,
  columns: Columns,
  /** `false` while the cards are not there to focus (loading, error). */
  ready: boolean,
  /** A menu or a dialog keeps the focus: the card gets it once it has closed. */
  trapped: boolean,
) {
  const [lastFocused, setLastFocused] = useState<string | null>(null);
  const [, render] = useState(0);
  const latest = useRef(columns);
  latest.current = columns;
  /** The board as it was at the start of each move in progress: a card that leaves gives its focus to a neighbour there. */
  const origins = useRef(new Map<string, Columns>());
  const wanted = useRef<{ id: string; before: Columns } | null>(null);
  const inBoard = useRef(false);
  const shown = useRef(columns);

  useLayoutEffect(() => {
    if (!ready || trapped) return;
    const before = shown.current;
    shown.current = columns;
    // The focused card left the page, for another column or for good: that drops the focus without a blur.
    const dropped = before !== columns && inBoard.current && document.activeElement === document.body;
    if (!wanted.current && dropped && lastFocused !== null) {
      wanted.current = { id: lastFocused, before: origins.current.get(lastFocused) ?? before };
    }
    if (!wanted.current) return;
    const { id: asked, before: board } = wanted.current;
    const id = cardIn(columns, asked) ? asked : neighbourOf(board, columns, asked);
    if (id === null) {
      wanted.current = null;
      inBoard.current = false;
      focusMainHeading();
      return;
    }
    if (id !== lastFocused) {
      // Rendered first, even scrolled away: a column keeps its card that has the focus.
      wanted.current = { id, before: columns };
      setLastFocused(id);
      return;
    }
    const link = cardLink(boardRef.current, id);
    if (!link) return;
    wanted.current = null;
    link.focus({ preventScroll: true });
    link.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  const focusCard = useCallback((id: string, before: Columns = latest.current) => {
    wanted.current = { id, before };
    render((n) => n + 1);
  }, []);
  /** A move starts: the focus goes with the card. */
  const follow = useCallback(
    (id: string) => {
      origins.current.set(id, latest.current);
      focusCard(id);
    },
    [focusCard],
  );
  /** It has ended: the focus goes to the card, or to a neighbour, unless the user has taken it elsewhere. */
  const settle = useCallback(
    (id: string) => {
      const before = origins.current.get(id);
      origins.current.delete(id);
      const active = document.activeElement;
      const free = !active || active === document.body || active.closest(`[${CARD}]`)?.getAttribute(CARD) === id;
      if (free) focusCard(id, before);
    },
    [focusCard],
  );

  const first = columns.find((column) => column.cards.length > 0)?.cards[0]?.row.id ?? null;
  return {
    /** The one card in the Tab order. */
    tabStop: lastFocused !== null && cardIn(ready ? columns : NONE, lastFocused) ? lastFocused : first,
    focusCard,
    follow,
    settle,
    onCardFocus: setLastFocused,
    boardProps: {
      onFocus: () => {
        inBoard.current = true;
      },
      onBlur: () => {
        inBoard.current = false;
      },
    },
  };
}
