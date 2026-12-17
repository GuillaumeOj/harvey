import type { AppError } from "@/bindings";
import { catalogs, type MessageKey, t } from "@/i18n";

const errorKey = (kind: string): MessageKey => `error.${kind}` as MessageKey;

/** True when `value` is a well-formed `AppError` (an object whose `kind` is a known variant). */
export function isAppError(value: unknown): value is AppError {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    typeof value.kind === "string" &&
    Object.hasOwn(catalogs.fr, `error.${value.kind}`)
  );
}

/** The French message of an `AppError` kind, from the catalog (`error.*`). Identifiers never appear in it. */
export function messageFor(error: AppError): string {
  return t(errorKey(error.kind));
}

/**
 * The message to show for anything a call may throw: an `IpcError` (carries its `AppError` in `.error`) gives its
 * kind's message, a bare `AppError` its own, everything else the `internal` one. Duck-typed on `.error` so this
 * module does not import `ipc.ts` (which imports it).
 */
export function formatAppError(err: unknown): string {
  if (isAppError(err)) return messageFor(err);
  if (err instanceof Error && "error" in err && isAppError(err.error)) return messageFor(err.error);
  return t("error.internal");
}
