/**
 * The link of an e-mail or a phone, which is not the stored text: `openLink` refuses any space (contacts-ux.md §5.1).
 * `null` when there is nothing to write to or to dial.
 */
import type { ContactPoint } from "../../contactPoints";

/** The number up to a letter, `,`, `;` or `#`: what follows is an extension or a note, not to be dialled. */
function telHref(value: string): string | null {
  const start = value.search(/[+\d]/);
  if (start === -1) return null;
  const [number = ""] = value.slice(start).split(/[\p{L},;#]/u);
  const plus = number.startsWith("+");
  // The trunk zero is not dialled after a country code: « +33 (0)6 … ».
  const digits = (plus ? number.replace(/\(\s*0\s*\)/, "") : number).replace(/\D/g, "");
  return digits === "" ? null : `tel:${plus ? "+" : ""}${digits}`;
}

function mailHref(value: string): string | null {
  const address = value.trim();
  const at = address.lastIndexOf("@");
  if (at < 1) return null;
  return `mailto:${encodeURIComponent(address.slice(0, at))}${address.slice(at)}`;
}

export function contactHref({ kind, value }: Pick<ContactPoint, "kind" | "value">): string | null {
  if (!value) return null;
  if (kind === "phone") return telHref(value);
  return kind === "email" ? mailHref(value) : null;
}
