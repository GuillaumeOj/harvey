/**
 * Records this window deletes or has seen deleted, so nothing pending is sent to them and no notice is raised. Ids are
 * never reused, but a restore can bring a deleted record back; kept in memory only.
 */
import { onDatabaseReplaced } from "@/lib/databaseReplaced";
import { type RecordEntity, type RecordRef, scopeId } from "./keys";

const gone = new Set<string>();
const listeners = new Set<(key: string) => void>();

export const isGone = (ref: RecordRef<RecordEntity>): boolean => gone.has(scopeId(ref));

/** Called with the `scopeId` of a record whose unsaved state is to be dropped. */
export function onForget(listener: (key: string) => void): void {
  listeners.add(listener);
}

/** Drops what is held for a record that no longer exists. */
export function forget(ref: RecordRef<RecordEntity>): void {
  for (const listener of listeners) listener(scopeId(ref));
}

/** Set before the delete is sent: its `entity_changed` can arrive before its answer. */
export function markGone(ref: RecordRef<RecordEntity>): void {
  gone.add(scopeId(ref));
}

/** The delete was refused: the record is still there. */
export function unmarkGone(ref: RecordRef<RecordEntity>): void {
  gone.delete(scopeId(ref));
}

/** The restored database may hold these records. */
export function resetGone(): void {
  gone.clear();
}

onDatabaseReplaced(resetGone);
