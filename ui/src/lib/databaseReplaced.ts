/**
 * A restore replaced the database under this window (#66 spec decision 24). `RestoreGate` says so once, before it
 * unmounts the app; a module that keeps something about records outside the query cache registers here to forget it.
 */
import { unwrap } from "@/lib/ipc";

const listeners = new Set<() => void>();
let replacements = 0;

/** Calls `listener` each time the database was replaced: once per module, for the life of the window. */
export function onDatabaseReplaced(listener: () => void): void {
  listeners.add(listener);
}

export function databaseReplaced(): void {
  replacements += 1;
  for (const listener of listeners) listener();
}

/**
 * `unwrap` for a command on records, unless the database was replaced meanwhile: its answer then never comes, neither
 * as a value nor as an error. Whatever waits for it (a cache entry, a second try, a toast with « Annuler », a
 * navigation) is about the old database. For every write, and every read that something else follows; a plain query
 * goes with the cache.
 */
export const unwrapRecord: typeof unwrap = (result) => {
  const asked = replacements;
  return unwrap(result).finally(() => (asked === replacements ? undefined : new Promise<never>(() => {})));
};
