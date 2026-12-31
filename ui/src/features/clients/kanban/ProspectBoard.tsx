/** The kanban of prospects (clients-ux.md §3 to §6): a column per status, where a drop moves, loses or converts. */
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import type { RefValue_Serialize } from "@/bindings";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { ListFrame, SEARCH_DEBOUNCE_MS } from "@/components/ui-kit/data-table/ListFrame";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { ContactListProps, ListBodyParts } from "../../contacts/lists/ContactList";
import { boardColumns, cardAfterKey, cardIn, columnKey } from "../board";
import { cardOfRow } from "../move";
import type { ClientRow } from "../queries";
import { type CardActions, LiftedCard } from "./Card";
import { COLUMN_BODY, COLUMN_HEADER, COLUMN_WIDTH, Column, dropKind } from "./Column";
import { CARD } from "./dom";
import { MoveDialog } from "./MoveDialogs";
import { type MenuOf, MoveMenu } from "./MoveMenu";
import { useBoardMoves } from "./useBoardMoves";
import { useCardDrag } from "./useCardDrag";
import { useCardFocus } from "./useCardFocus";

export type ProspectBoardProps = Omit<
  ContactListProps<ClientRow>,
  "entity" | "columns" | "actions" | "body" | "tableKey" | "filters"
> &
  ListBodyParts & {
    filters: NonNullable<ContactListProps<ClientRow>["filters"]>;
    /** The list of prospect statuses, deactivated ones included. */
    statuses: readonly RefValue_Serialize[];
  };

/** The scroll bar shows as long as columns are out of sight: a styled one does not fade away in WebKit. */
const BOARD =
  "flex min-h-0 flex-1 gap-2 overflow-x-auto [&::-webkit-scrollbar]:h-3.5 [&::-webkit-scrollbar-track]:mx-0 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:border-t-8 [&::-webkit-scrollbar-thumb]:border-transparent [&::-webkit-scrollbar-thumb]:bg-surface-bordure-controle [&::-webkit-scrollbar-thumb]:bg-clip-padding";

export function ProspectBoard({
  rows,
  statuses,
  filters,
  view,
  onViewChange,
  status,
  totalCount,
  archivedCount,
  errorDetail,
  onRetry,
  searchPlaceholder,
  itemNoun,
  empty,
  openRecord,
}: ProspectBoardProps) {
  const boardRef = useRef<HTMLElement>(null);
  const [menu, setMenu] = useState<MenuOf | null>(null);
  const moves = useBoardMoves({
    openRecord,
    onStart: (id) => focus.follow(id),
    onEnd: (id) => focus.settle(id),
  });
  const columns = useMemo(() => boardColumns(statuses, rows, moves.pending), [statuses, rows, moves.pending]);
  const ready = status === "ready";
  const focus = useCardFocus(boardRef, columns, ready, menu !== null || moves.question !== null);
  const active = useMemo(() => columns.flatMap((column) => column.status ?? []), [columns]);

  const { drag, lifted, abort, onPointerDown } = useCardDrag({
    boardRef,
    onDrop: (row, card, key) => void moves.move(row, card, active.find((value) => value.id === key) ?? null),
    onCancel: (row) => {
      moves.cancelled();
      focus.focusCard(row.id);
    },
  });
  // The card held, or the one of the menu, left the board: archived or converted elsewhere, or searched away.
  const gone = (id: string | undefined) => id !== undefined && (!ready || !cardIn(columns, id));
  const dragGone = gone(drag?.row.id);
  const menuGone = gone(menu?.row.id);
  useEffect(() => {
    if (dragGone) abort();
    if (menuGone) setMenu(null);
  }, [dragGone, menuGone, abort]);

  const onMenu = (row: ClientRow, opener: HTMLElement) => {
    const button = opener.closest(`[${CARD}]`)?.querySelector("button") ?? opener;
    setMenu({ row, card: cardOfRow(row), anchor: button.getBoundingClientRect(), opener });
  };
  const onKeyDown = (row: ClientRow, event: KeyboardEvent<HTMLElement>) => {
    const { key, shiftKey, metaKey, ctrlKey, altKey } = event;
    if (metaKey || ctrlKey || altKey) return;
    if (key.toLowerCase() === "d" || (key === "F10" && shiftKey)) {
      event.preventDefault();
      if (!moves.pending.has(row.id)) onMenu(row, event.currentTarget);
      return;
    }
    if (!/^Arrow|^(Home|End)$/.test(key)) return;
    // At an end too: the board does not scroll away from the card.
    event.preventDefault();
    const next = cardAfterKey(columns, row.id, key);
    if (next !== null) focus.focusCard(next);
  };
  const latest = { onPointerDown, onKeyDown, onFocus: focus.onCardFocus, onMenu };
  const latestRef = useRef<CardActions>(latest);
  latestRef.current = latest;
  /** The same object all along, so that only the cards that change are drawn again. */
  const [actions] = useState<CardActions>(() => ({
    onPointerDown: (...args) => latestRef.current.onPointerDown(...args),
    onKeyDown: (...args) => latestRef.current.onKeyDown(...args),
    onFocus: (...args) => latestRef.current.onFocus(...args),
    onMenu: (...args) => latestRef.current.onMenu(...args),
  }));

  const helpId = useId();
  const over = drag && drag.over !== drag.from ? drag.over : null;
  const overColumn = over === null ? undefined : columns.find((column) => columnKey(column) === over);
  const overKind = overColumn && dropKind(overColumn.status);

  const board = (
    <section
      ref={boardRef}
      aria-label={t("clients.board.label")}
      aria-describedby={helpId}
      className={BOARD}
      {...focus.boardProps}
    >
      <p id={helpId} hidden>
        {t("clients.board.help")}
      </p>
      {columns.map((column) => {
        const holds = (id: string | null | undefined) =>
          id && column.cards.some((card) => card.row.id === id) ? id : null;
        const key = columnKey(column);
        return (
          <Column
            key={key}
            column={column}
            tabStop={holds(focus.tabStop)}
            held={holds(drag?.row.id)}
            over={key === over}
            actions={actions}
          />
        );
      })}
    </section>
  );

  const bodyOf = (block: ReactNode) => {
    if (block) return <div className="flex min-h-0 flex-1 flex-col">{block}</div>;
    return status === "loading" ? <BoardSkeleton /> : board;
  };

  return (
    <>
      <ListFrame<ClientRow>
        query={view}
        onPatch={(change) => onViewChange({ ...view, ...change })}
        filters={filters}
        archivable={false}
        debounceMs={SEARCH_DEBOUNCE_MS.server}
        shown={rows.length}
        total={totalCount}
        hasArchived={() => (archivedCount === undefined ? undefined : archivedCount > 0)}
        drawsNone
        status={status}
        onRetry={onRetry}
        errorTitle="clients.board.error_title"
        {...(errorDetail !== undefined && { errorDetail })}
        empty={empty}
        searchPlaceholder={searchPlaceholder}
        itemNoun={itemNoun}
        onFocusBody={() => focus.tabStop !== null && focus.focusCard(focus.tabStop)}
      >
        {bodyOf}
      </ListFrame>
      {drag && (
        <LiftedCard
          ref={lifted}
          row={drag.row}
          rect={drag.rect}
          over={{ converts: overKind === "converted", forbidden: overKind === "forbidden" }}
          returning={drag.returning}
        />
      )}
      <DropdownMenu open={menu !== null && !menuGone} onOpenChange={(open) => !open && setMenu(null)}>
        {menu && !menuGone && (
          <MoveMenu
            of={menu}
            statuses={active}
            onMove={(target) => void moves.move(menu.row, menu.card, target)}
            onOpenRecord={() => openRecord(menu.row.id)}
          />
        )}
      </DropdownMenu>
      {moves.question && (
        <MoveDialog
          key={`${moves.question.kind}-${moves.question.row.id}`}
          question={moves.question}
          onAnswer={moves.answered}
        />
      )}
    </>
  );
}

/** How many cards each column of the loading board has. */
const SKELETON = [2, 1, 1, 2, 0, 1];
const BAR = "h-3 rounded-full bg-surface-separateur";

function BoardSkeleton() {
  return (
    <div aria-busy="true" className={cn(BOARD, "overflow-x-hidden")}>
      {SKELETON.map((count, column) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static columns.
        <div key={column} aria-hidden="true" className={COLUMN_WIDTH}>
          <div className={COLUMN_HEADER}>
            <div className={cn(BAR, "mt-1 w-16")} />
          </div>
          <div className={cn(COLUMN_BODY, "flex flex-col gap-2 p-1")}>
            {["first", "second"].slice(0, count).map((card) => (
              <div
                key={card}
                className="flex flex-col gap-2 rounded-(--rayon-petit) border border-border bg-card px-2.5 py-3"
              >
                <div className={cn(BAR, "w-3/4")} />
                <div className={cn(BAR, "w-3/5")} />
                <div className={cn(BAR, "w-1/2")} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
