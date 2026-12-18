import { type FieldValues, get, type Path, type UseFormReturn } from "react-hook-form";
import { catalogs, DEFAULT_LOCALE, type MessageKey, t } from "@/i18n";
import { isAppError } from "@/lib/errors";

/** The `AppError` carried by `err`: a bare one, or an `IpcError`'s `.error` (duck-typed, like `formatAppError`). */
function appErrorOf(err: unknown) {
  if (isAppError(err)) return err;
  if (err instanceof Error && "error" in err && isAppError(err.error)) return err.error;
  return null;
}

/** `validation.<key>` for a bare key, the key itself when it already starts with `validation.`, else the generic one. */
export function validationMessageKey(key: string): MessageKey {
  const candidate = key.startsWith("validation.") ? key : `validation.${key}`;
  return Object.hasOwn(catalogs[DEFAULT_LOCALE], candidate) ? (candidate as MessageKey) : "error.validation";
}

/**
 * Puts a server `validation` error on the form field it names (the command input's snake_case name) and focuses it.
 * Returns `false`, touching nothing, for any other error or a field the form does not have: the caller then shows
 * `formatAppError(err)` in its banner or a toast.
 */
export function mapAppErrorToForm<V extends FieldValues>(err: unknown, form: UseFormReturn<V>): boolean {
  const error = appErrorOf(err);
  if (error?.kind !== "validation") return false;
  // `_f` marks a registered field; a bare prefix such as `client` (of `client.name`) is only a container.
  if (!get(form.control._fields, `${error.field}._f`)) return false;
  const name = error.field as Path<V>;
  form.setError(name, { type: "server", message: t(validationMessageKey(error.key)) });
  form.setFocus(name);
  return true;
}
