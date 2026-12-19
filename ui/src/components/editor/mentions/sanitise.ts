/**
 * Load-time sanitiser of the `mention` and `date` inline content (spec §3.8): an invalid mention (unknown entity,
 * id that is not a canonical UUIDv7, empty or over-long label) becomes the text `@label`, an invalid date is dropped.
 * Rust stays the authority; this keeps the editor from ever being given a chip it cannot render. An id is lowercased
 * first, like the Rust parser. Pure, same array back when nothing changes, and it logs nothing (content).
 */
import { isRealDate } from "@/lib/format";
import { isObject, type JsonObject } from "../links";
import { isMentionId } from "./ids";

const ENTITIES: readonly unknown[] = ["person", "company", "matter"];
const MAX_LABEL_CHARS = 200;
const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const isValidDate = (value: unknown): boolean => {
  const m = typeof value === "string" ? LOCAL_DATE.exec(value) : null;
  // Rust accepts years 0001-9999 only.
  return m !== null && Number(m[1]) >= 1 && isRealDate(Number(m[1]), Number(m[2]), Number(m[3]));
};

const textOf = (label: unknown): JsonObject[] =>
  typeof label === "string" && label !== "" ? [{ type: "text", text: `@${label}`, styles: {} }] : [];

/** `item` as it stays: itself, a replacement run (`@label`), or `null` when it must go. */
function sanitizeItem(item: unknown): unknown {
  if (!isObject(item)) return item;
  const props = isObject(item.props) ? item.props : {};
  if (item.type === "date") return isValidDate(props.date) ? item : null;
  if (item.type !== "mention") return item;
  const label = props.label;
  const id = typeof props.id === "string" ? props.id.toLowerCase() : "";
  const valid =
    ENTITIES.includes(props.entity) &&
    isMentionId(id) &&
    typeof label === "string" &&
    label !== "" &&
    [...label].length <= MAX_LABEL_CHARS;
  if (!valid) return textOf(label);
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

function sanitizeCell(cell: unknown): unknown {
  if (Array.isArray(cell)) return sanitizeInline(cell);
  if (isObject(cell) && Array.isArray(cell.content)) {
    const content = sanitizeInline(cell.content);
    return content === cell.content ? cell : { ...cell, content };
  }
  return cell;
}

function sanitizeContent(content: unknown): unknown {
  if (Array.isArray(content)) return sanitizeInline(content);
  if (isObject(content) && content.type === "tableContent" && Array.isArray(content.rows)) {
    let changed = false;
    const rows = content.rows.map((row: unknown) => {
      if (!isObject(row) || !Array.isArray(row.cells)) return row;
      const cells = row.cells.map(sanitizeCell);
      if (cells.every((cell, i) => cell === (row.cells as unknown[])[i])) return row;
      changed = true;
      return { ...row, cells };
    });
    return changed ? { ...content, rows } : content;
  }
  return content;
}

function sanitizeBlock<T>(block: T): T {
  if (!isObject(block)) return block;
  const content = "content" in block ? sanitizeContent(block.content) : block.content;
  const children = Array.isArray(block.children) ? sanitizeDocumentMentions(block.children) : block.children;
  if (content === block.content && children === block.children) return block;
  return { ...block, content, children } as T;
}

/** `doc` with every invalid mention turned into `@label` and every invalid date dropped; the same array if none. */
export function sanitizeDocumentMentions<T>(doc: readonly T[]): T[] {
  const out = doc.map(sanitizeBlock);
  return out.every((block, i) => block === doc[i]) ? (doc as T[]) : out;
}
