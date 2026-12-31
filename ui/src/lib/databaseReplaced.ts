/**
 * A restore replaced the database under this window (#66 spec decision 24). `RestoreGate` says so once; a module that
 * keeps something about records outside the query cache registers here to forget it.
 */
const listeners = new Set<() => void>();
let replacements = 0;

/** Calls `listener` when the database was replaced, before the app is built again. Returns the removal. */
export function onDatabaseReplaced(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function databaseReplaced(): void {
  replacements += 1;
  for (const listener of [...listeners]) listener();
}

/**
 * The answer of a command, unless the database was replaced meanwhile: it then never comes, neither as a value nor as
 * an error. Whatever waits for it (a cache entry, a second try, a toast with « Annuler », a navigation) is about the
 * old database. So nothing the restored app needs may wait for it.
 */
export function fromSameDatabase<T>(answer: Promise<T>): Promise<T> {
  const asked = replacements;
  return new Promise((resolve, reject) => {
    answer.then(
      (value) => {
        if (asked === replacements) resolve(value);
      },
      (error: unknown) => {
        if (asked === replacements) reject(error);
      },
    );
  });
}
