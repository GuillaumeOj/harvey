import { IpcError } from "@/lib/ipc";

/**
 * A write refused here, before anything was sent: the stored values of `fields` changed since the user began to edit
 * them (spec #58 decision 5). It reads as a conflict.
 */
export class ChangedElsewhere extends IpcError {
  readonly fields: readonly string[];

  constructor(fields: readonly string[]) {
    super({ kind: "conflict", key: "conflict.stale" });
    this.name = "ChangedElsewhere";
    this.fields = fields;
  }
}

/** The server refused the version sent: nothing was written. `ChangedElsewhere` never reached it. */
export const isStale = (error: unknown): boolean =>
  !(error instanceof ChangedElsewhere) &&
  error instanceof IpcError &&
  error.error.kind === "conflict" &&
  error.error.key === "conflict.stale";

export const isNotFound = (error: unknown): boolean => error instanceof IpcError && error.error.kind === "not_found";
