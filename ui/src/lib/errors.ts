import type { AppError } from "@/bindings";
import { catalogs, type MessageKey, type Params, t } from "@/i18n";

const errorKey = (kind: string): MessageKey => `error.${kind}` as MessageKey;

/** Every `AppError` kind; the compiler rejects a missing or extra one. */
const KINDS: Record<AppError["kind"], true> = {
  not_found: true,
  validation: true,
  conflict: true,
  permission_denied: true,
  calendar_unavailable: true,
  maintenance: true,
  schema_mismatch: true,
  migration_failed: true,
  storage: true,
  login_item_failed: true,
  internal: true,
};

/**
 * The catalog message of a server key (`validation.<key>`, `conflict.<key>`), with its placeholders filled from
 * `params`; `undefined` when the catalog has none.
 */
export function keyMessage(kind: string, key: string, params?: Params): string | undefined {
  const candidate = `${kind}.${key}`;
  return Object.hasOwn(catalogs.fr, candidate) ? t(candidate as MessageKey, params) : undefined;
}

/** True when `value` is a well-formed `AppError` (an object whose `kind` is a known variant). */
export function isAppError(value: unknown): value is AppError {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    typeof value.kind === "string" &&
    Object.hasOwn(KINDS, value.kind)
  );
}

/** The French message of an `AppError` kind, from the catalog (`error.*`). Identifiers never appear in it. */
export function messageFor(error: AppError): string {
  return t(errorKey(error.kind));
}

/**
 * The `AppError` carried by `err`: a bare one, or an `IpcError`'s `.error` (duck-typed on `.error` so this module does
 * not import `ipc.ts`, which imports it). `null` for anything else.
 */
export function appErrorOf(err: unknown): AppError | null {
  if (isAppError(err)) return err;
  if (err instanceof Error && "error" in err && isAppError(err.error)) return err.error;
  return null;
}

/**
 * The message to show for anything a call may throw: an `IpcError` (carries its `AppError` in `.error`) or a bare
 * `AppError` gives the message of its key when the catalog has one, else of its kind; everything else the `internal`
 * one. Duck-typed on `.error` so this
 * module does not import `ipc.ts` (which imports it).
 */
export function formatAppError(err: unknown): string {
  const error = appErrorOf(err);
  if (!error) return t("error.internal");
  return ("key" in error ? keyMessage(error.kind, error.key) : undefined) ?? messageFor(error);
}

/** `formatAppError` for a failed read: the `storage` message speaks of a save, so a read has its own. */
export function formatReadError(err: unknown): string {
  return appErrorOf(err)?.kind === "storage" ? t("read_error.storage") : formatAppError(err);
}
