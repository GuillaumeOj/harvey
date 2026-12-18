/**
 * What a `value` becomes before it is editor content (spec §3.9, ADR-006 review finding): the editor never throws on
 * stored content, whatever the API guarantees.
 * - refused links turn into text;
 * - a block prop outside its allowed values (an unknown code language, a `variant: "pirate"`, `level: 9`) goes back to
 *   its default, and a prop the block does not have is dropped;
 * - a block whose type is not in the schema (a later version's block, a hand-edited row) becomes a paragraph when it
 *   has inline content (kept, children included), and is dropped when it has none, its children staying in its place;
 * - inline content outside the schema, and anything that is not a block, is dropped.
 * Pure and applied on the JSON, so it never emits `onChange` and adds no undo step, and it logs nothing (no content in
 * logs). The transaction guards enforce the same rules on everything the user or the API does afterwards.
 */
import { sanitizeDocumentLinks } from "./links";
import { harveySchema } from "./schema";

type JsonObject = Record<string, unknown>;
type PropSpec = { default?: unknown; values?: readonly unknown[] };

const blockSchema = harveySchema.blockSchema as unknown as Record<string, { propSchema: Record<string, PropSpec> }>;
const inlineSchema = harveySchema.inlineContentSchema as unknown as Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isKnownBlock(type: unknown): type is string {
  return typeof type === "string" && Object.hasOwn(blockSchema, type);
}

/** `props` of a `type` block: unknown props dropped, enum props outside their values reset to their default; the same object when nothing changed. */
function cleanProps(type: string, props: JsonObject): JsonObject {
  const specs = blockSchema[type]?.propSchema ?? {};
  let out = props;
  for (const name of Object.keys(props)) {
    const spec = Object.hasOwn(specs, name) ? specs[name] : undefined;
    if (!spec) {
      if (out === props) out = { ...props };
      delete out[name];
    } else if (spec.values && !spec.values.includes(props[name])) {
      if (out === props) out = { ...props };
      out[name] = spec.default;
    }
  }
  return out;
}

/** `content` without the inline items outside the schema; the same array when nothing changed. */
function cleanInline(content: unknown[]): unknown[] {
  const kept = content.filter(
    (item) => typeof item === "string" || (isObject(item) && Object.hasOwn(inlineSchema, String(item.type))),
  );
  return kept.length === content.length ? content : kept;
}

/** Normalises the blocks of a list; the same array when none changed. */
function normaliseList(blocks: readonly unknown[]): unknown[] {
  const out: unknown[] = [];
  let changed = false;
  for (const block of blocks) {
    const result = normaliseBlock(block);
    if (result.length !== 1 || result[0] !== block) changed = true;
    out.push(...result);
  }
  return changed ? out : (blocks as unknown[]);
}

/** The blocks `block` becomes: itself (cleaned), a paragraph, or its children alone when it is dropped. */
function normaliseBlock(block: unknown): unknown[] {
  if (!isObject(block)) return [];
  const children = Array.isArray(block.children) ? normaliseList(block.children) : block.children;
  const content = Array.isArray(block.content) ? cleanInline(block.content) : block.content;
  const known = isKnownBlock(block.type);
  if (!known) {
    const text = typeof content === "string" ? content.length > 0 : Array.isArray(content) && content.length > 0;
    if (!text) return Array.isArray(children) ? children : [];
  }
  const type = known ? (block.type as string) : "paragraph";
  const props = isObject(block.props) ? cleanProps(type, block.props) : block.props;
  if (known && props === block.props && children === block.children && content === block.content) return [block];
  // Only the keys the block had: `undefined` values would not be absent keys.
  const out: JsonObject = { ...block, type };
  if ("props" in block) out.props = props;
  if ("content" in block) out.content = content;
  if ("children" in block) out.children = children;
  return [out];
}

export function sanitizeLoadedDocument<T>(doc: readonly T[]): T[] {
  return normaliseList(sanitizeDocumentLinks(doc)) as T[];
}
