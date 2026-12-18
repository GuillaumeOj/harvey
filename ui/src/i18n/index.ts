import fr from "./fr.json";

/** Every key of the French catalog (the source catalog). */
export type MessageKey = keyof typeof fr;
export type Locale = "fr";
export type Params = Record<string, string | number>;

/** Keys K that have both `${K}.one` and `${K}.other`: the ones `tn` accepts. */
export type PluralBase = {
  [K in MessageKey]: K extends `${infer Base}.one` ? (`${Base}.other` extends MessageKey ? Base : never) : never;
}[MessageKey];

export const DEFAULT_LOCALE: Locale = "fr";

/** One flat catalog per locale. A catalog added here must carry exactly the keys of `fr` (see `missingKeys`). */
export const catalogs: Record<Locale, Record<MessageKey, string>> = { fr };

/** Keys present in `reference` but not in `other`, then keys in `other` that `reference` does not have. */
export function catalogDiff(reference: Record<string, string>, other: Record<string, string>) {
  return {
    missing: Object.keys(reference).filter((key) => !Object.hasOwn(other, key)),
    extra: Object.keys(other).filter((key) => !Object.hasOwn(reference, key)),
  };
}

const locale: Locale = DEFAULT_LOCALE;
const pluralRules = new Intl.PluralRules("fr-FR");

function interpolate(message: string, params: Params | undefined): string {
  if (!params) return message;
  // An unknown placeholder stays visible (`{name}`) rather than vanishing.
  return message.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  );
}

/** The French text for `key`, with `{name}` placeholders replaced from `params`. */
export function t(key: MessageKey, params?: Params): string {
  return interpolate(catalogs[locale][key], params);
}

/**
 * The plural form of `key` for `count` (`<key>.one` / `<key>.other`, `fr-FR` rules: 0 and 1 are singular).
 * `{count}` is always available to the message.
 */
export function tn(key: PluralBase, count: number, params?: Params): string {
  const form = pluralRules.select(count) === "one" ? "one" : "other";
  return t(`${key}.${form}` as MessageKey, { count, ...params });
}
