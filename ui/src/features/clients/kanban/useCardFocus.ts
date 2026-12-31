/** Which card of the board has the focus, through its moves and what changes elsewhere (clients-ux.md §6). */
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { focusMainHeading } from "@/app/shell/focusHeading";
import { type BoardColumn, hasCard, neighbourOf } from "../board";
import { CARD, cardLink } from "./dom";

type Columns = readonly BoardColumn[];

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
    const id = hasCard(columns, asked) ? asked : neighbourOf(board, columns, asked);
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

  const focusCard = (id: string, before: Columns = columns) => {
    wanted.current = { id, before };
    render((n) => n + 1);
  };
  /** The card left while a menu had the focus: a neighbour of where it was before the menu opened takes it. */
  const focusNeighbourOf = (id: string) => focusCard(id, shown.current);
  /** A move starts: the focus goes with the card. */
  const follow = (id: string) => {
    origins.current.set(id, columns);
    focusCard(id);
  };
  /** It has ended: the focus goes to the card, or to a neighbour, unless the user has taken it elsewhere. */
  const settle = (id: string) => {
    const before = origins.current.get(id);
    origins.current.delete(id);
    const active = document.activeElement;
    const free = !active || active === document.body || active.closest(`[${CARD}]`)?.getAttribute(CARD) === id;
    if (free) focusCard(id, before);
  };

  const first = columns.find((column) => column.cards.length > 0)?.cards[0]?.row.id ?? null;
  return {
    /** The one card in the Tab order. */
    tabStop: ready && lastFocused !== null && hasCard(columns, lastFocused) ? lastFocused : first,
    focusCard,
    focusNeighbourOf,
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
