import type {
  FirmProfile_Serialize as FirmProfile,
  FirmProfilePatch_Deserialize as FirmProfilePatch,
} from "@/bindings";

/** The editable fields of Général, in DOM order (general-ux.md §7). Country is shown read-only, outside this list. */
export const FIRM_FIELDS = [
  "name",
  "bar",
  "address_line1",
  "address_line2",
  "postal_code",
  "city",
  "siren",
  "siret",
  "vat_number",
] as const;

export type FirmField = (typeof FIRM_FIELDS)[number];

/** SIREN, SIRET and VAT number are checked together: a save of one sends every dirty one (spec decision 8). */
export const IDENTIFIERS: readonly FirmField[] = ["siren", "siret", "vat_number"];

export const isIdentifier = (field: FirmField): boolean => IDENTIFIERS.includes(field);

/** Character limits of the text fields (api-contract.md); the identifiers have their own format instead. */
export const MAX_LENGTH: Partial<Record<FirmField, number>> = {
  name: 200,
  bar: 100,
  address_line1: 200,
  address_line2: 200,
  postal_code: 20,
  city: 100,
};

/** The form's values: one display string per field (grouped digits for the identifiers). */
export type FirmValues = Record<FirmField, string>;

/**
 * What a field's text means once sent: trimmed; the identifiers lose every whitespace (U+00A0 and U+202F
 * included: the backend strips ASCII and U+00A0 only) and the VAT number is uppercased; the name's line breaks are
 * spaces. "" means empty.
 */
export function normalize(field: FirmField, text: string): string {
  if (isIdentifier(field)) {
    const compact = text.replace(/\s/gu, "");
    return field === "vat_number" ? compact.toUpperCase() : compact;
  }
  return (field === "name" ? text.replace(/[\r\n]+/g, " ") : text).trim();
}

const NBSP = "\u00a0";

/** Groups of digits, joined by no-break spaces so a number never wraps. */
const group = (text: string, sizes: readonly number[]): string => {
  const parts: string[] = [];
  let at = 0;
  for (const size of sizes) {
    parts.push(text.slice(at, at + size));
    at += size;
  }
  return parts.join(NBSP);
};

/**
 * How a stored value shows (general-ux.md D5): SIREN `732 829 320`, SIRET `732 829 320 00074`, VAT
 * `FR44 732 829 320`. A value of another shape (an invalid draft) shows as it is.
 */
export function display(field: FirmField, value: string | null | undefined): string {
  const text = value ?? "";
  if (field === "siren" && /^\d{9}$/.test(text)) return group(text, [3, 3, 3]);
  if (field === "siret" && /^\d{14}$/.test(text)) return group(text, [3, 3, 3, 5]);
  if (field === "vat_number" && /^FR\d{11}$/.test(text)) return group(text, [4, 3, 3, 3]);
  return text;
}

/** The field's display re-formatted from its own text: a typed identifier groups on blur. */
export const reformat = (field: FirmField, text: string): string =>
  isIdentifier(field) ? display(field, normalize(field, text)) : text;

/** The display values of a profile. */
export function valuesOf(profile: FirmProfile): FirmValues {
  return Object.fromEntries(FIRM_FIELDS.map((f) => [f, display(f, profile[f])])) as FirmValues;
}

/** Whether the text of `field` differs from what `profile` stores. */
export const isDirty = (field: FirmField, text: string, profile: FirmProfile): boolean =>
  normalize(field, text) !== (profile[field] ?? "");

/** The patch of `fields`, normalized ("" clears). */
export function patchOf(fields: readonly FirmField[], values: FirmValues): FirmProfilePatch {
  return Object.fromEntries(fields.map((f) => [f, normalize(f, values[f])])) as FirmProfilePatch;
}

/** The patch of every field that differs from `profile` (the onboarding variant reports it on each change). */
export const changedPatch = (values: FirmValues, profile: FirmProfile): FirmProfilePatch =>
  patchOf(
    FIRM_FIELDS.filter((f) => isDirty(f, values[f], profile)),
    values,
  );

/** The fields a save of `field` sends: itself if dirty, or for an identifier every dirty identifier, in order. */
export function fieldsToSave(field: FirmField, values: FirmValues, profile: FirmProfile): FirmField[] {
  const candidates = isIdentifier(field) ? IDENTIFIERS : [field];
  return candidates.filter((f) => isDirty(f, values[f], profile));
}

/** Whether `name` is one of the form's fields (a server error names a patch field). */
export const isFirmField = (name: string): name is FirmField => (FIRM_FIELDS as readonly string[]).includes(name);
