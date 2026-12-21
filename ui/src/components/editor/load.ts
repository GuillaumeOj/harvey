/**
 * What a `value` becomes before it is editor content (spec §3.9, ADR-006 review finding): the editor never throws on
 * stored content, whatever the API guarantees.
 * - refused links turn into text; an invalid mention (unknown entity, id not a canonical UUIDv7, empty label) turns into
 *   the text `@label`, an invalid date is dropped (`mentions/sanitise.ts`);
 * - a block prop outside its allowed values (an unknown code language, a `variant: "pirate"`, `level: 9`) goes back to
 *   its default, and a prop the block does not have is dropped;
 * - a block whose type is not in the schema (a later version's block, a hand-edited row) becomes a paragraph when it
 *   has inline content (kept, children included), and is dropped when it has none, its children staying in its place;
 * - inline content outside the schema, and anything that is not a block, is dropped.
 * Pure and applied on the JSON, so it never emits `onChange` and adds no undo step, and it logs nothing (no content in
 * logs). The transaction guards enforce the same rules on everything the user or the API does afterwards.
 */
import { isObject, type JsonObject, sanitizeDocumentLinks } from "./links";
import { sanitizeDocumentMentions } from "./mentions/sanitise";
import { harveySchema } from "./schema";

type PropSpec = { default?: unknown; values?: readonly unknown[] };

const blockSchema = harveySchema.blockSchema as unknown as Record<string, { propSchema: Record<string, PropSpec> }>;
const inlineSchema = harveySchema.inlineContentSchema as unknown as Record<string, unknown>;

/** `props` of a `type` block: unknown props dropped, enum props outside their values reset to their default; the same object when nothing changed. */
function cleanProps(type: string, props: JsonObject): JsonObject {
  const specs = blockSchema[type]?.propSchema ?? {};
  let out = props;
  const own = () => {
    if (out === props) out = { ...props };
    return out;
  };
  for (const name of Object.keys(props)) {
    const spec = Object.hasOwn(specs, name) ? specs[name] : undefined;
    if (!spec) delete own()[name];
    else if (spec.values && !spec.values.includes(props[name])) own()[name] = spec.default;
  }
  return out;
}

const isInline = (item: unknown) =>
  typeof item === "string" || (isObject(item) && Object.hasOwn(inlineSchema, String(item.type)));

/** `content` without the inline items outside the schema; the same array when nothing changed. */
function cleanInline(content: unknown[]): unknown[] {
  return content.every(isInline) ? content : content.filter(isInline);
}

/** Normalises the blocks of a list; the same array when none changed (and nothing allocated then). */
function normaliseList(blocks: readonly unknown[]): unknown[] {
  let out: unknown[] | null = null;
  for (const [i, block] of blocks.entries()) {
    const result = normaliseBlock(block);
    if (result === block) {
      out?.push(block);
      continue;
    }
    out ??= blocks.slice(0, i);
    if (Array.isArray(result)) for (const item of result) out.push(item);
    else out.push(result);
  }
  return out ?? (blocks as unknown[]);
}

/**
 * What `block` becomes: itself when it needs no change, a changed copy (the block cleaned, or a paragraph for an
 * unknown type with text), or an array: nothing for what is not a block, the children alone for a dropped block.
 */
function normaliseBlock(block: unknown): unknown {
  if (!isObject(block)) return [];
  const children = Array.isArray(block.children) ? normaliseList(block.children) : block.children;
  const content = Array.isArray(block.content) ? cleanInline(block.content) : block.content;
  const known = typeof block.type === "string" && Object.hasOwn(blockSchema, block.type);
  if (!known) {
    const hasText = typeof content === "string" ? content !== "" : Array.isArray(content) && content.length > 0;
    if (!hasText) return Array.isArray(children) ? children : [];
  }
  const type = known ? (block.type as string) : "paragraph";
  const props = isObject(block.props) ? cleanProps(type, block.props) : block.props;
  if (known && props === block.props && children === block.children && content === block.content) return block;
  // Only the keys the block had: `undefined` values would not be absent keys.
  const out: JsonObject = { ...block, type };
  if ("props" in block) out.props = props;
  if ("content" in block) out.content = content;
  if ("children" in block) out.children = children;
  return out;
}

export function sanitizeLoadedDocument<T>(doc: readonly T[]): T[] {
  return normaliseList(sanitizeDocumentMentions(sanitizeDocumentLinks(doc))) as T[];
}
