/**
 * Block props outside their allowed values (spec §3.3, #49's validator): BlockNote reads a prop from its `data-*`
 * attribute without checking the prop's `values`, so a pasted, dropped or forged `data-variant="pirate"` or
 * `data-level="9"` would be stored as is and refused by Rust later. This guard resets such a prop to its default in
 * whatever a transaction changed, whatever the source (paste, HTML import, API).
 */
import { createExtension } from "@blocknote/core";
import type { Node as PmNode } from "prosemirror-model";
import { Plugin, PluginKey, type Transaction } from "prosemirror-state";
import { AttrStep } from "prosemirror-transform";

type PropSpec = { default?: unknown; values?: readonly unknown[] };
type BlockSchemaLike = Record<string, { propSchema: Record<string, PropSpec> }>;
/** Allowed values for props whose spec has none: `{ codeBlock: { language: [...] } }`. */
export type ExtraPropValues = Record<string, Record<string, readonly unknown[]>>;

/** Positions (in the final document) of everything the transactions changed, attribute-only steps included. */
function changedRanges(transactions: readonly Transaction[]): [number, number][] {
  let ranges: [number, number][] = [];
  for (const step of transactions.flatMap((t) => t.steps)) {
    const map = step.getMap();
    ranges = ranges.map(([from, to]) => [map.map(from, -1), map.map(to, 1)]);
    if (step instanceof AttrStep) ranges.push([step.pos, step.pos + 1]);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      ranges.push([newStart, newEnd]);
    });
  }
  return ranges;
}

/** The props of `node` whose value is not one of its spec's `values`, with the default to put back. */
function invalidProps(node: PmNode, blockSchema: BlockSchemaLike, extra: ExtraPropValues): [string, unknown][] {
  const propSchema = Object.hasOwn(blockSchema, node.type.name) ? blockSchema[node.type.name]?.propSchema : undefined;
  if (!propSchema) return [];
  const out: [string, unknown][] = [];
  const extraValues = Object.hasOwn(extra, node.type.name) ? extra[node.type.name] : undefined;
  for (const [name, spec] of Object.entries(propSchema)) {
    const values = spec.values ?? (extraValues && Object.hasOwn(extraValues, name) ? extraValues[name] : undefined);
    if (!values || !(name in node.attrs)) continue;
    const value = node.attrs[name];
    if (value !== undefined && !values.includes(value)) out.push([name, spec.default]);
  }
  return out;
}

/** Resets out-of-range enum props in what `transactions` changed; returns how many props it reset. */
function resetInvalidProps(
  transactions: readonly Transaction[],
  tr: Transaction,
  blockSchema: BlockSchemaLike,
  extra: ExtraPropValues,
) {
  let count = 0;
  const size = tr.doc.content.size;
  for (const [from, to] of changedRanges(transactions)) {
    const start = Math.max(0, Math.min(from, size));
    const end = Math.min(Math.max(to, start + 1), size);
    if (start >= end) continue;
    tr.doc.nodesBetween(start, end, (node, pos) => {
      if (node.isInline) return false;
      for (const [name, value] of invalidProps(node, blockSchema, extra)) {
        tr.setNodeAttribute(pos, name, value);
        count++;
      }
      return true;
    });
  }
  return count;
}

/**
 * Editor extension: `blockSchema` is the schema's (`harveySchema.blockSchema`); `extra` adds allowed values to props
 * that have none in their spec (the code block's `language`: BlockNote's node view throws on an unknown one).
 */
export function createPropGuard(blockSchema: BlockSchemaLike, extra: ExtraPropValues = {}) {
  return createExtension({
    key: "harveyPropGuard",
    prosemirrorPlugins: [
      new Plugin({
        key: new PluginKey("harveyPropGuard"),
        appendTransaction: (transactions, _old, state) => {
          if (!transactions.some((t) => t.docChanged)) return null;
          const tr = state.tr;
          return resetInvalidProps(transactions, tr, blockSchema, extra) > 0 ? tr : null;
        },
      }),
    ],
  });
}
