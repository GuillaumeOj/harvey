/**
 * What a `value` becomes before it is editor content (spec §3.9, ADR-006 review finding): refused links turn into
 * text, and a block prop outside its allowed values (an unknown code language, a `variant: "pirate"`, `level: 9`) goes
 * back to its default, so stored content can neither make a node view throw nor reach the editor with a bad prop.
 * Pure and applied on the JSON, so it never emits `onChange` and adds no undo step. The transaction guards enforce the
 * same rules on everything the user or the API does afterwards.
 */
import { sanitizeDocumentLinks } from "./links";
import { harveySchema } from "./schema";

type JsonObject = Record<string, unknown>;
type PropSpec = { default?: unknown; values?: readonly unknown[] };

const blockSchema = harveySchema.blockSchema as unknown as Record<string, { propSchema: Record<string, PropSpec> }>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `props` with every enum prop outside its values reset to its default; the same object when nothing changed. */
function resetProps(type: unknown, props: JsonObject): JsonObject {
  if (typeof type !== "string" || !Object.hasOwn(blockSchema, type)) return props;
  const specs = blockSchema[type]?.propSchema ?? {};
  let out = props;
  for (const [name, spec] of Object.entries(specs)) {
    if (!spec.values || !(name in props) || spec.values.includes(props[name])) continue;
    if (out === props) out = { ...props };
    out[name] = spec.default;
  }
  return out;
}

function normaliseBlock(block: unknown): unknown {
  if (!isObject(block)) return block;
  const props = isObject(block.props) ? resetProps(block.type, block.props) : block.props;
  const children = Array.isArray(block.children) ? block.children.map(normaliseBlock) : block.children;
  const sameChildren =
    !Array.isArray(children) || children.every((child, i) => child === (block.children as unknown[])[i]);
  if (props === block.props && sameChildren) return block;
  return { ...block, props, children: sameChildren ? block.children : children };
}

/** The sanitised document; the same array when it needed no change (so an echo can be recognised cheaply). */
export function sanitizeLoadedDocument<T>(doc: readonly T[]): T[] {
  const links = sanitizeDocumentLinks(doc);
  const out = links.map(normaliseBlock) as T[];
  return out.every((block, i) => block === links[i]) ? links : out;
}
