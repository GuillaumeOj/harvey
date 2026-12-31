/**
 * The link of an e-mail or a phone, which is not the stored text: `openLink` refuses any space (contacts-ux.md §5.1).
 * `null` when there is nothing to write to or to dial.
 */
import type { ContactPoint } from "../../contactPoints";

/**
 * The number up to a letter, `,`, `;`, `#` or a « / » between spaces: what follows is an extension, a note or another
 * number, not to be dialled. A « / » without spaces only separates digits.
 */
function telHref(value: string): string | null {
  const start = value.search(/[+\d]/);
  if (start === -1) return null;
  const [number = ""] = value.slice(start).split(/[\p{L},;#]|\s\/\s/u);
  const plus = number.startsWith("+");
  // The trunk zero is not dialled after a country code: « +33 (0)6 … », « 0033 (0)6 … ».
  const digits = (plus || number.startsWith("00") ? number.replace(/\(\s*0\s*\)/, "") : number).replace(/\D/g, "");
  return digits === "" ? null : `tel:${plus ? "+" : ""}${digits}`;
}

function mailHref(value: string): string | null {
  const address = value.trim();
  const at = address.lastIndexOf("@");
  const domain = address.slice(at + 1);
  // In a domain, `?`, `&` or `%` would add headers or recipients to the message (« ?bcc=… »).
  if (at < 1 || !/^[\p{L}\p{M}\p{N}._-]+$/u.test(domain)) return null;
  return `mailto:${encodeURIComponent(address.slice(0, at))}@${domain}`;
}

export function contactHref({ kind, value }: Pick<ContactPoint, "kind" | "value">): string | null {
  if (!value) return null;
  if (kind === "phone") return telHref(value);
  return kind === "email" ? mailHref(value) : null;
}
