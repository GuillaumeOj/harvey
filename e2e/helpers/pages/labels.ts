// The French labels, read from the catalog of the UI: a renamed key fails the typecheck.

import fr from "../../../ui/src/i18n/fr.json" with { type: "json" };

export type LabelKey = keyof typeof fr;

export function label(key: LabelKey, params: Readonly<Record<string, string>> = {}): string {
  return fr[key].replace(/\{(\w+)\}/g, (hole, name: string) => params[name] ?? hole);
}

/** A message up to its first parameter. */
export function labelPrefix(key: LabelKey): string {
  return fr[key].split("{")[0] ?? "";
}
