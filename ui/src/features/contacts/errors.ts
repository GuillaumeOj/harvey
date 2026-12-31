import { appErrorOf } from "@/lib/errors";
import { IpcError } from "@/lib/ipc";

/**
 * A write refused here, before anything was sent: the stored values of `fields` changed since the user began to edit
 * them (spec #58 decision 5). It reads as a conflict.
 */
export class ChangedElsewhere extends IpcError {
  readonly fields: readonly string[];

  constructor(fields: readonly string[]) {
    // A key of its own, with no catalog entry: it shows as any conflict, and is never taken for a stale write.
    super({ kind: "conflict", key: "conflict.changed_elsewhere" });
    this.name = "ChangedElsewhere";
    this.fields = fields;
  }
}

/** The server refused the version sent: nothing was written. */
export const isStale = (error: unknown): boolean => {
  const appError = appErrorOf(error);
  return appError?.kind === "conflict" && appError.key === "conflict.stale";
};

/**
 * `attempt` on the copy at hand (else on the stored one). A stale write reads the stored one and tries once more:
 * `attempt` must refuse whatever would overwrite a change made elsewhere.
 */
export async function retryStale<T, R>(
  cached: T | undefined,
  reload: () => Promise<T>,
  attempt: (current: T) => Promise<R>,
): Promise<R> {
  try {
    return await attempt(cached ?? (await reload()));
  } catch (error) {
    if (!isStale(error)) throw error;
    return attempt(await reload());
  }
}

export const isNotFound = (error: unknown): boolean => appErrorOf(error)?.kind === "not_found";
