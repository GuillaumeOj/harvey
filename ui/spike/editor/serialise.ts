/**
 * Document → JSON and plain text (spec §2.7). Typed structurally (not against the editor schema) so it can serialise
 * any BlockNote document, including generated fixtures, and #49 can mirror the rules.
 *
 * Plain-text rules: one line per block (a line break inside a list item continues under its text); nested children indented by two spaces per level; `- ` bullets, `1. ` numbers
 * (counted over consecutive siblings, from the block's `start` when set), `[ ] ` / `[x] ` check items; headings,
 * quotes, callouts and toggles are their text; divider `---`; table rows one per line, cells tab-separated; mention
 * `@label`; date `jj/mm/aaaa`; code verbatim (each line indented with its block).
 */
import { ISO_DATE, isIsoDate } from "./dates";

/** Inline content as BlockNote stores it: `text`, `link` (with styled text inside), or custom (`mention`, `date`). */
export type SerialisableInline = {
  type: string;
  text?: string;
  href?: string;
  styles?: Record<string, unknown>;
  content?: SerialisableInline[];
  props?: Record<string, unknown>;
};

export type SerialisableTableCell = SerialisableInline[] | { type: "tableCell"; content: SerialisableInline[] };

export type SerialisableBlock = {
  type: string;
  props?: Record<string, unknown>;
  content?: SerialisableInline[] | { type: "tableContent"; rows: { cells: SerialisableTableCell[] }[] } | undefined;
  children?: SerialisableBlock[];
};

export function toJson(blocks: readonly SerialisableBlock[]): string {
  return JSON.stringify(blocks);
}

/** `YYYY-MM-DD` → `jj/mm/aaaa`; anything else is returned unchanged. */
export function formatDate(iso: string): string {
  const match = ISO_DATE.exec(iso);
  return match && isIsoDate(iso) ? `${match[3]}/${match[2]}/${match[1]}` : iso;
}

export function inlineToText(content: readonly SerialisableInline[] | undefined): string {
  let out = "";
  for (const item of content ?? []) {
    if (item.type === "link") out += inlineToText(item.content);
    else if (item.type === "mention") out += `@${String(item.props?.label ?? "")}`;
    else if (item.type === "date") out += formatDate(String(item.props?.date ?? ""));
    else out += item.text ?? "";
  }
  return out;
}

function cellInlines(cell: SerialisableTableCell): SerialisableInline[] {
  return Array.isArray(cell) ? cell : cell.content;
}

/** Every inline item of a block, table cells included. */
export function blockInlines(block: SerialisableBlock): SerialisableInline[] {
  const content = block.content;
  if (!content) return [];
  if (Array.isArray(content)) return content;
  return content.rows.flatMap((row) => row.cells.flatMap(cellInlines));
}

/** `marker` before the first line; a line break inside the item (⇧↩) continues under the text, not at column 0. */
function itemLines(marker: string, text: string): string[] {
  const [first = "", ...rest] = text.split("\n");
  const hang = " ".repeat(marker.length);
  return [marker + first, ...rest.map((line) => hang + line)];
}

function blockLines(block: SerialisableBlock, number: number): string[] {
  const content = block.content;
  if (content && !Array.isArray(content)) {
    // A line break inside a cell (⇧↩, or pasted paragraphs) becomes a space: a row is exactly one line.
    return content.rows.map((row) =>
      row.cells.map((cell) => inlineToText(cellInlines(cell)).replace(/\r?\n/g, " ")).join("\t"),
    );
  }
  const text = inlineToText(content);
  switch (block.type) {
    case "bulletListItem":
      return itemLines("- ", text);
    case "numberedListItem":
      return itemLines(`${number}. `, text);
    case "checkListItem":
      return itemLines(`${block.props?.checked ? "[x]" : "[ ]"} `, text);
    case "divider":
      return ["---"];
    default:
      return text.split("\n");
  }
}

function serialiseLevel(blocks: readonly SerialisableBlock[], depth: number, lines: string[]): void {
  const indent = "  ".repeat(depth);
  let number = 0;
  for (const block of blocks) {
    if (block.type === "numberedListItem") {
      const start = block.props?.start;
      number = number === 0 && typeof start === "number" ? start : number + 1;
    } else {
      number = 0;
    }
    for (const line of blockLines(block, number)) lines.push(indent + line);
    if (block.children?.length) serialiseLevel(block.children, depth + 1, lines);
  }
}

export function toPlainText(blocks: readonly SerialisableBlock[]): string {
  const lines: string[] = [];
  serialiseLevel(blocks, 0, lines);
  return lines.join("\n");
}
