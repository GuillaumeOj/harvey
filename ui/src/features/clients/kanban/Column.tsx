/** A status of the board: its header and its cards, drawn as they scroll into view (clients-ux.md §3, §4). */
import { measureElement, type Range, useVirtualizer } from "@tanstack/react-virtual";
import { UserCheckIcon } from "lucide-react";
import { memo, type ReactNode, type RefObject, useCallback, useId, useRef, useState } from "react";
import type { RefValue_Serialize } from "@/bindings";
import { StatusDot } from "@/components/ui-kit";
import { keepInRange } from "@/components/ui-kit/keepInRange";
import { rootFontPx } from "@/components/ui-kit/rootFontPx";
import { t, tn } from "@/i18n";
import { ICON_SLOT } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { type BoardCard, type BoardColumn, columnKey, targetOf } from "../board";
import { Card, type CardActions, linesOf } from "./Card";
import { Clamped } from "./Clamped";
import { CARD, CARDS, COLUMN } from "./dom";

export const COLUMN_WIDTH = "flex min-w-34 max-w-72 flex-1 flex-col gap-1";
export const COLUMN_HEADER = "flex h-11 shrink-0 items-start gap-1.5 px-2 py-1";
export const COLUMN_BODY = "relative min-h-0 flex-1 overflow-hidden rounded-(--rayon-moyen) bg-surface-separateur";

const OVERSCAN = 3;
/** At 100 %: a card with one line of name, each line under it, the gap between two cards, the padding of the column. */
const SIZES = { card: 36, line: 22, gap: 8, padding: 4 };

const NAMES = {
  open: "clients.drop.here",
  lost: "clients.drop.lost",
  converted: "clients.drop.convert",
  forbidden: "clients.drop.forbidden",
} as const;

export type DropKind = keyof typeof NAMES;
export const dropKind = (status: RefValue_Serialize | null): DropKind => targetOf(status)?.semantic ?? "forbidden";

/** What a drop does here, over the top of the cards: nothing moves. */
function DropStrip({ kind }: { kind: DropKind }) {
  return (
    <>
      {kind !== "forbidden" && (
        <div
          className={cn(
            "pointer-events-none absolute inset-0 z-10 rounded-(--rayon-moyen) border-2 border-ring",
            kind === "converted" ? "border-solid" : "border-dashed",
          )}
        />
      )}
      <div
        data-drop-strip
        className={cn(
          "corps-fort wrap-anywhere pointer-events-none absolute inset-x-1 top-1 z-10 flex flex-col items-center gap-2 rounded-(--rayon-petit) p-2 text-center",
          kind === "forbidden" ? "border border-input bg-card text-foreground" : "bg-primary text-primary-foreground",
        )}
      >
        {kind === "converted" && <UserCheckIcon className="size-6 shrink-0" strokeWidth={1.5} aria-hidden="true" />}
        {t(NAMES[kind])}
        {kind === "converted" && <span className="corps">{t("clients.drop.convert_final")}</span>}
      </div>
    </>
  );
}

interface ColumnProps {
  column: BoardColumn;
  /** The card in the Tab order, when it is here. */
  tabStop: string | null;
  /** The card under the pointer, when it comes from here. */
  held: string | null;
  /** A card of another column is over this one. */
  over: boolean;
  actions: RefObject<CardActions>;
}

export const Column = memo(function Column({ column, tabStop, held, over, actions }: ColumnProps) {
  const { status, cards } = column;
  const headingId = useId();
  const kind = dropKind(status);
  const label = status?.label ?? t("clients.board.other_statuses");
  const dimmed = over && kind === "forbidden" && "opacity-60";
  return (
    <div {...{ [COLUMN]: columnKey(column) }} data-testid="kanban-column" className={COLUMN_WIDTH}>
      <div className={cn(COLUMN_HEADER, dimmed)}>
        <h2 id={headingId} className="sr-only">
          {kind === "converted"
            ? t("clients.board.column.convert", { status: label })
            : tn("clients.board.column", cards.length, { status: label })}
        </h2>
        {status && (
          <span className={ICON_SLOT}>
            <StatusDot color={status.color} />
          </span>
        )}
        <div aria-hidden="true" className="min-w-0 flex-1">
          <Clamped text={label} className="corps-fort text-foreground" />
        </div>
        {kind !== "converted" && (
          <span aria-hidden="true" className="corps text-muted-foreground tabular-nums">
            {cards.length}
          </span>
        )}
      </div>
      <div
        className={cn(
          COLUMN_BODY,
          over && kind === "converted" && "bg-marque-primaire-teinte-appuye",
          over && (kind === "open" || kind === "lost") && "bg-marque-primaire-teinte",
        )}
      >
        <Cards
          column={column}
          labelledBy={headingId}
          tabStop={tabStop}
          held={held}
          actions={actions}
          className={dimmed}
        >
          {kind === "forbidden" && (
            <p className={cn("px-1 pt-1 pb-3 text-[0.75rem]/[1rem] text-muted-foreground", over && "invisible")}>
              {t("clients.board.other_hint")}
            </p>
          )}
          {kind === "converted" && !over && (
            <div className="corps flex flex-col items-center gap-2 px-1 pt-5 text-center text-muted-foreground">
              <UserCheckIcon className="size-5" strokeWidth={1.5} aria-hidden="true" />
              {t("clients.board.convert_hint")}
            </div>
          )}
          {kind !== "converted" && cards.length === 0 && (
            <p className="corps pt-2 text-center text-muted-foreground">{t("clients.board.empty_column")}</p>
          )}
        </Cards>
        {over && <DropStrip kind={kind} />}
      </div>
    </div>
  );
});

const sizeOf = (card: BoardCard | undefined, scale: number) =>
  card ? scale * (SIZES.card + SIZES.line * linesOf(card.row)) : 0;

function Cards({
  column,
  labelledBy,
  tabStop,
  held,
  actions,
  className,
  children,
}: Omit<ColumnProps, "over"> & { labelledBy: string; className?: string | false; children: ReactNode }) {
  const { cards } = column;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scale] = useState(() => rootFontPx() / 16);
  // The card with the focus stays in the page when it is scrolled away.
  const kept = tabStop === null ? -1 : cards.findIndex((card) => card.row.id === tabStop);
  const virtualizer = useVirtualizer({
    count: cards.length,
    getScrollElement: () => scrollRef.current,
    // The same function as long as the cards are: a new one makes it measure the whole column again.
    getItemKey: useCallback((index: number) => cards[index]?.row.id ?? index, [cards]),
    estimateSize: (index) => sizeOf(cards[index], scale),
    // A card not laid out yet has no height: its estimate stands.
    measureElement: (element, entry, instance) =>
      measureElement(element, entry, instance) || sizeOf(cards[instance.indexFromElement(element)], scale),
    gap: SIZES.gap * scale,
    paddingEnd: SIZES.padding * scale,
    overscan: OVERSCAN,
    rangeExtractor: useCallback((range: Range) => keepInRange(range, kept), [kept]),
  });
  return (
    <div
      ref={scrollRef}
      {...{ [CARDS]: "" }}
      className={cn("absolute inset-0 overflow-y-auto overflow-x-hidden px-1 pt-1", className)}
    >
      {children}
      {cards.length > 0 && (
        <ul
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the role of a list without markers.
          role="list"
          aria-labelledby={labelledBy}
          className="relative m-0 list-none p-0"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map(({ index, key, start }) => {
            const card = cards[index];
            if (!card) return null;
            const { id } = card.row;
            return (
              <li
                key={key}
                ref={virtualizer.measureElement}
                data-index={index}
                {...{ [CARD]: id }}
                data-testid="kanban-card"
                aria-setsize={cards.length}
                aria-posinset={index + 1}
                className="absolute top-0 left-0 w-full"
                style={{ transform: `translateY(${start}px)` }}
              >
                <Card
                  row={card.row}
                  pending={card.pending}
                  column={columnKey(column)}
                  tabStop={id === tabStop}
                  held={id === held}
                  actions={actions}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
