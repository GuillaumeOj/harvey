/**
 * Load-time sanitiser of the `mention` and `date` inline content (spec §3.8): an invalid mention (unknown entity,
 * id that is not a canonical UUIDv7, empty or over-long label) becomes the text `@label`, an invalid date is dropped.
 * Rust stays the authority; this keeps the editor from ever being given a chip it cannot render. An id is lowercased
 * first, like the Rust parser. Pure, same array back when nothing changes, and it logs nothing (content).
 */
import { isRealDate } from "@/lib/format";
import { isObject, type JsonObject, mapDocumentInline } from "../links";
import { isMentionId } from "./ids";

const ENTITIES: readonly unknown[] = ["person", "company", "matter"];
/** The longest label Rust stores, in characters (code points). */
export const MAX_LABEL_CHARS = 200;
const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const isValidDate = (value: unknown): boolean => {
  const m = typeof value === "string" ? LOCAL_DATE.exec(value) : null;
  // Rust accepts years 0001-9999 only.
  return m !== null && Number(m[1]) >= 1 && isRealDate(Number(m[1]), Number(m[2]), Number(m[3]));
};

/** The label as Rust stores it (`clean_label`): line breaks and tabs become spaces, other control characters go. */
export const cleanLabel = (label: string): string => label.replace(/[\n\r\t]/g, " ").replace(/\p{Cc}/gu, "");

/** Whether `props` (id compared lower-cased, like the Rust parser) make a mention Rust accepts. */
export function isValidMention(props: { entity?: unknown; id?: unknown; label?: unknown }): boolean {
  const { label } = props;
  const id = typeof props.id === "string" ? props.id.toLowerCase() : "";
  // Rust validates the cleaned label: one of control characters only is empty there, and refuses the whole document.
  const cleaned = typeof label === "string" ? cleanLabel(label) : "";
  return ENTITIES.includes(props.entity) && isMentionId(id) && cleaned !== "" && [...cleaned].length <= MAX_LABEL_CHARS;
}

export const textOf = (label: unknown): JsonObject[] => {
  const cleaned = typeof label === "string" ? cleanLabel(label) : "";
  return cleaned !== "" ? [{ type: "text", text: `@${cleaned}`, styles: {} }] : [];
};

/** `item` as it stays: itself, a replacement run (`@label`), or `null` when it must go. */
function sanitizeItem(item: unknown): unknown {
  if (!isObject(item)) return item;
  const props = isObject(item.props) ? item.props : {};
  if (item.type === "date") return isValidDate(props.date) ? item : null;
  if (item.type !== "mention") return item;
  const id = typeof props.id === "string" ? props.id.toLowerCase() : "";
  if (!isValidMention(props)) return textOf(props.label);
  return id === props.id ? item : { ...item, props: { ...props, id } };
}

function sanitizeInline(content: readonly unknown[]): readonly unknown[] {
  let changed = false;
  const out: unknown[] = [];
  for (const item of content) {
    const result = sanitizeItem(item);
    if (result !== item) changed = true;
    if (Array.isArray(result)) out.push(...result);
    else if (result !== null) out.push(result);
  }
  return changed ? out : content;
}

/** `doc` with every invalid mention turned into `@label` and every invalid date dropped; the same array if none. */
export function sanitizeDocumentMentions<T>(doc: readonly T[]): T[] {
  return mapDocumentInline(doc, sanitizeInline);
}
