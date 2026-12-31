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
