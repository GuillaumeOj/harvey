/** The French company identifiers, as typed and as shown (firm profile and companies). */

export type IdentifierField = "siren" | "siret" | "vat_number";

const NBSP = "\u00a0";

/** Groups of digits, joined by no-break spaces so a number never wraps. */
const group = (text: string, sizes: readonly number[]): string => {
  let at = 0;
  const parts = sizes.map((size) => {
    const part = text.slice(at, at + size);
    at += size;
    return part;
  });
  return parts.join(NBSP);
};

/**
 * What an identifier's text means once sent: every whitespace gone (U+00A0 and U+202F included: the backend strips
 * ASCII and U+00A0 only), the VAT number uppercased.
 */
export function compactIdentifier(field: IdentifierField, text: string): string {
  const compact = text.replace(/\s/gu, "");
  return field === "vat_number" ? compact.toUpperCase() : compact;
}

/**
 * How a stored identifier shows (general-ux.md D5): SIREN `732 829 320`, SIRET `732 829 320 00074`, VAT
 * `FR44 732 829 320`. A value of another shape (an invalid draft) shows as it is.
 */
export function formatIdentifier(field: IdentifierField, value: string): string {
  if (field === "siren" && /^\d{9}$/.test(value)) return group(value, [3, 3, 3]);
  if (field === "siret" && /^\d{14}$/.test(value)) return group(value, [3, 3, 3, 5]);
  if (field === "vat_number" && /^FR\d{11}$/.test(value)) return group(value, [4, 3, 3, 3]);
  return value;
}
