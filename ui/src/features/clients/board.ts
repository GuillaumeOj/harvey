/** The columns of the prospect kanban (spec #59 decisions 11 and 12), from the reference list and the rows. */
import type { RefValue_Serialize } from "@/bindings";
import { collator } from "@/components/ui-kit/data-table/model";
import type { MoveTarget } from "./move";
import type { ClientRow } from "./queries";

export type BoardCard = {
  row: ClientRow;
  /** A move of this card waits for the server: it is locked. */
  pending: boolean;
};

/** `status: null` is « Autres statuts »: the cards of deactivated statuses, where nothing can be dropped. */
export type BoardColumn = { status: RefValue_Serialize | null; cards: BoardCard[] };

/** Latest first contact first, undated last, then by name. */
function byFirstContact({ row: a }: BoardCard, { row: b }: BoardCard): number {
  const [left, right] = [a.first_contact_date ?? "", b.first_contact_date ?? ""];
  if (left !== right) return left < right ? 1 : -1;
  return collator.compare(a.list_name, b.list_name);
}

/**
 * One column per active status by position, then « Autres statuts » when a card needs it. A `converted` column never
 * has a card. `pending` puts a moving card in the column it goes to, except on a conversion, where it stays.
 */
export function boardColumns(
  statuses: readonly RefValue_Serialize[],
  rows: readonly ClientRow[],
  pending: ReadonlyMap<string, MoveTarget> = new Map(),
): BoardColumn[] {
  const columns: BoardColumn[] = statuses
    .filter((status) => status.active)
    .sort((a, b) => a.position - b.position)
    .map((status) => ({ status, cards: [] }));
  const byId = new Map(columns.map((column) => [column.status?.id, column]));
  const others: BoardCard[] = [];
  for (const row of rows) {
    if (row.stage !== "prospect" || row.archived_at !== null) continue;
    const target = pending.get(row.id);
    const id = target && target.semantic !== "converted" ? target.id : row.status.id;
    (byId.get(id)?.cards ?? others).push({ row, pending: target !== undefined });
  }
  if (others.length > 0) columns.push({ status: null, cards: others });
  for (const column of columns) column.cards.sort(byFirstContact);
  return columns;
}

/** The key of « Autres statuts » among the columns. */
export const OTHER_COLUMN = "other";
export const columnKey = ({ status }: BoardColumn): string => status?.id ?? OTHER_COLUMN;

/** What a card can be moved to in the column of `status`; `null` where nothing can be dropped. */
export function targetOf(status: RefValue_Serialize | null): MoveTarget | null {
  const semantic = status?.semantic;
  if (semantic !== "open" && semantic !== "lost" && semantic !== "converted") return null;
  return { id: status?.id as string, semantic };
}

const placeOf = (columns: readonly BoardColumn[], id: string) => {
  for (const [column, { cards }] of columns.entries()) {
    const rank = cards.findIndex((card) => card.row.id === id);
    if (rank >= 0) return { column, rank };
  }
  return null;
};

export const cardIn = (columns: readonly BoardColumn[], id: string): BoardCard | null => {
  const place = placeOf(columns, id);
  return place && (columns[place.column]?.cards[place.rank] ?? null);
};

/** The nearest column with cards on one side of `from`, or on the closer of the two (`from` included). */
function nearestCards(columns: readonly BoardColumn[], from: number, side?: -1 | 1): readonly BoardCard[] {
  for (let distance = side ? 1 : 0; distance < columns.length; distance += 1) {
    for (const way of side ? [side] : [-1, 1]) {
      const cards = columns[from + way * distance]?.cards ?? [];
      if (cards.length > 0) return cards;
    }
  }
  return [];
}

/** Where a key leads from a card (clients-ux.md §6.1); `null` when it leads nowhere. */
export function cardAfterKey(columns: readonly BoardColumn[], id: string, key: string): string | null {
  const place = placeOf(columns, id);
  if (!place) return null;
  const { column, rank } = place;
  const cards = columns[column]?.cards ?? [];
  const sideways = (side: -1 | 1) => {
    const others = nearestCards(columns, column, side);
    return others[Math.min(rank, others.length - 1)];
  };
  const to: Record<string, BoardCard | undefined> = {
    ArrowUp: cards[rank - 1],
    ArrowDown: cards[rank + 1],
    ArrowLeft: sideways(-1),
    ArrowRight: sideways(1),
    Home: cards[0],
    End: cards.at(-1),
  };
  return to[key]?.row.id ?? null;
}

/**
 * Which card takes the focus of one that left the board (§6.3): the next of the column it had in `before`, else the
 * previous, else the first of the nearest column that has one. `null`: the board has no card.
 */
export function neighbourOf(before: readonly BoardColumn[], now: readonly BoardColumn[], id: string): string | null {
  const place = placeOf(before, id);
  const cards = (place && before[place.column]?.cards) || [];
  const rank = place?.rank ?? 0;
  const near = [...cards.slice(rank + 1), ...cards.slice(0, rank).reverse()].find((card) => cardIn(now, card.row.id));
  return (near ?? nearestCards(now, place?.column ?? 0)[0])?.row.id ?? null;
}
