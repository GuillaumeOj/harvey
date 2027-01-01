/** A prospect on the board (clients-ux.md §3.2). */
import { Link } from "@tanstack/react-router";
import { EllipsisIcon, LoaderCircle, UserCheckIcon } from "lucide-react";
import { type KeyboardEvent, memo, type PointerEvent, type ReactNode, type Ref, type RefObject } from "react";
import { StatusBadge } from "@/components/ui-kit";
import { t } from "@/i18n";
import { ICON, ICON_14, SMALL_ICON_BUTTON } from "@/lib/controlClasses";
import { asLocalDate, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { KIND } from "../kind";
import type { ClientRow } from "../queries";
import { Clamped } from "./Clamped";
import type { DropKind } from "./Column";

/** The border counts in the 8 px of padding: with 9, a name has too little room for a word such as « Transports ». */
const BOX =
  "corps flex flex-col gap-1 rounded-(--rayon-petit) border bg-card p-[calc(0.5rem-1px)] text-muted-foreground";

const firstContact = (row: ClientRow) => row.first_contact_date && formatDate(asLocalDate(row.first_contact_date));

/** What the card says, read as the name of its link. */
function spokenCard(row: ClientRow): string {
  const date = firstContact(row);
  const inSentence = (text: string) => text.charAt(0).toLocaleLowerCase("fr") + text.slice(1);
  return [
    row.display_name,
    t(KIND[row.kind].label),
    row.expected_area?.label,
    date && inSentence(t("clients.card.first_contact", { date })),
    row.source && inSentence(t("clients.card.source", { source: row.source.label })),
    // « Autres statuts » does not say which.
    !row.status.active && row.status.label,
  ]
    .filter(Boolean)
    .join(", ");
}

/** How many lines there are under the name: what the height of a card not yet drawn is guessed from. */
export const linesOf = (row: ClientRow) =>
  [row.expected_area, row.first_contact_date, row.source, !row.status.active].filter(Boolean).length;

function CardContent({ row, corner, badge }: { row: ClientRow; corner: ReactNode; badge?: ReactNode }) {
  const { icon: Icon } = KIND[row.kind];
  const date = firstContact(row);
  return (
    <>
      <span className="flex items-start gap-1">
        <Icon className={ICON} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <Clamped text={row.display_name} className="corps-fort text-foreground" />
        </span>
        <span className="flex size-5 shrink-0 items-center justify-center">{corner}</span>
      </span>
      {row.expected_area && <span className="truncate">{row.expected_area.label}</span>}
      {date && <span className="truncate tabular-nums">{date}</span>}
      {row.source && <span className="truncate">{row.source.label}</span>}
      {!row.status.active && (
        <span className="grid grid-cols-[minmax(0,max-content)]">
          <StatusBadge color={row.status.color} label={row.status.label} inactive />
        </span>
      )}
      {badge}
    </>
  );
}

export interface CardActions {
  onPointerDown: (row: ClientRow, column: string, event: PointerEvent<HTMLElement>) => void;
  onKeyDown: (row: ClientRow, event: KeyboardEvent<HTMLElement>) => void;
  onFocus: (id: string) => void;
  onMenu: (row: ClientRow, opener: HTMLElement) => void;
}

export const Card = memo(function Card({
  row,
  pending,
  column,
  tabStop,
  held,
  actions,
}: {
  row: ClientRow;
  /** A move of this card waits for the server: it is locked. */
  pending: boolean;
  column: string;
  /** The one card in the Tab order. */
  tabStop: boolean;
  /** It is under the pointer: only its place shows. */
  held: boolean;
  /** The same object all along: only the cards that change are drawn again. */
  actions: RefObject<CardActions>;
}) {
  const name = row.display_name;
  const tabIndex = tabStop ? 0 : -1;
  return (
    <div className="group relative" aria-busy={pending || undefined}>
      <Link
        to="/clients/$id"
        params={{ id: row.id }}
        tabIndex={tabIndex}
        aria-label={pending ? t("clients.card.pending", { name }) : spokenCard(row)}
        // The browser's own drag of a link would take the pointer.
        draggable={false}
        onDragStart={(event) => event.preventDefault()}
        onPointerDown={(event) => !pending && actions.current.onPointerDown(row, column, event)}
        onKeyDown={(event) => actions.current.onKeyDown(row, event)}
        onContextMenu={(event) => {
          event.preventDefault();
          if (!pending) actions.current.onMenu(row, event.currentTarget);
        }}
        onFocus={() => actions.current.onFocus(row.id)}
        className={cn(
          BOX,
          "select-none border-border outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid group-hover:border-surface-bordure-controle",
          pending && "opacity-60",
          held && "opacity-0",
        )}
      >
        <CardContent
          row={row}
          corner={
            pending && (
              <LoaderCircle className={cn(ICON, "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
            )
          }
        />
      </Link>
      {!pending && !held && (
        <button
          type="button"
          tabIndex={tabIndex}
          aria-label={t("clients.card.move", { name })}
          aria-haspopup="menu"
          className={cn(SMALL_ICON_BUTTON, "absolute top-2 right-2 rounded-(--rayon-petit)")}
          onFocus={() => actions.current.onFocus(row.id)}
          onClick={(event) => actions.current.onMenu(row, event.currentTarget)}
        >
          <EllipsisIcon className={ICON} aria-hidden="true" />
        </button>
      )}
      {held && (
        <div
          aria-hidden="true"
          data-card-slot
          className="absolute inset-0 rounded-(--rayon-petit) border border-surface-bordure-controle border-dashed"
        />
      )}
    </div>
  );
});

/** The card under the pointer, over the whole window: it takes the cursor, and no tooltip opens under it. */
export function LiftedCard({
  ref,
  row,
  rect,
  over,
  returning,
}: {
  ref: Ref<HTMLDivElement>;
  row: ClientRow;
  rect: { left: number; top: number; width: number };
  /** The kind of column under the pointer. */
  over: DropKind | undefined;
  returning: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      data-lifted-card
      className={cn("fixed inset-0 z-50 select-none", over === "forbidden" ? "cursor-not-allowed" : "cursor-grabbing")}
    >
      <div
        ref={ref}
        style={rect}
        className={cn(BOX, "fixed border-primary shadow-flottant", returning && "transition-transform duration-120")}
      >
        <CardContent
          row={row}
          corner={<EllipsisIcon className={ICON} />}
          badge={
            over === "converted" && (
              <span className="etiquette inline-flex h-5 items-center gap-1 self-start rounded-full bg-primary px-2 text-primary-foreground">
                <UserCheckIcon className={ICON_14} strokeWidth={1.5} />
                {t("clients.drop.convert_badge")}
              </span>
            )
          }
        />
      </div>
    </div>
  );
}
