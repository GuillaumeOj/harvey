// The text of the 50-page fixture as headings and paragraphs, to paste it in an editor and to compare it after.

import { readFileSync } from "node:fs";

const FIXTURE = new URL("../../ui/tests/fixtures/long-note-50p.json", import.meta.url);

interface Inline {
  readonly type: string;
  readonly text?: string;
  readonly content?: readonly Inline[];
  readonly props?: { readonly label?: string; readonly date?: string };
}

interface Table {
  readonly rows: readonly { readonly cells: readonly { readonly content: readonly Inline[] }[] }[];
}

/** What is read of a block of the editor's JSON. */
export interface Block {
  readonly type: string;
  readonly props?: { readonly level?: number };
  readonly content?: readonly Inline[] | Table;
  readonly children?: readonly Block[];
}

export interface Note {
  readonly html: string;
  /** All of it, in document order, as `uniform` makes it. */
  readonly text: string;
  /** The end of `text`: stored in one piece, and last. */
  readonly lastParagraph: string;
}

/** Any white space, a line break or a no-break space, as one space: an editor and its HTML do not keep the same. */
export const uniform = (text: string): string => text.replace(/\s+/g, " ").trim();

/** What is shown of each text on both sides of a difference. */
const AROUND = 40;

/** Where `actual` stops being `expected`, with the words around: `null` when they are the same. For a long text. */
export function firstDifference(actual: string, expected: string): string | null {
  if (actual === expected) return null;
  let at = 0;
  while (at < actual.length && actual[at] === expected[at]) at += 1;
  const around = (text: string) => JSON.stringify(text.slice(Math.max(0, at - AROUND), at + AROUND));
  return `at character ${at} (${actual.length} instead of ${expected.length} in all): ${around(actual)} instead of ${around(expected)}`;
}

const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function textOf(inline: Inline): string {
  const text =
    inline.type === "link"
      ? inline.content?.map(textOf).join("")
      : (inline.text ?? inline.props?.label ?? inline.props?.date);
  // A kind of content added to the fixture must not go missing without a word.
  if (text === undefined) throw new Error(`no text in an inline content of type ${inline.type}`);
  return text;
}

const joined = (content: readonly Inline[]) => content.map(textOf).join("");

/** The pieces of a block: one, or one for each row of a table. */
function piecesOf({ content }: Block): string[] {
  if (content === undefined) return [];
  if ("rows" in content) return content.rows.map(({ cells }) => cells.map((cell) => joined(cell.content)).join(" "));
  return [joined(content)];
}

/** Each block with a text as a heading or a paragraph of plain text, its children after it. */
export function noteOf(blocks: readonly Block[]): Note {
  const pieces: { tag: string; text: string }[] = [];
  const walk = (block: Block) => {
    const tag = block.type === "heading" ? `h${block.props?.level ?? 1}` : "p";
    for (const piece of piecesOf(block)) {
      const text = uniform(piece);
      if (text !== "") pieces.push({ tag, text });
    }
    block.children?.forEach(walk);
  };
  blocks.forEach(walk);
  return {
    html: pieces.map(({ tag, text }) => `<${tag}>${escaped(text)}</${tag}>`).join(""),
    text: pieces.map(({ text }) => text).join(" "),
    lastParagraph: pieces.at(-1)?.text ?? "",
  };
}

/** The whole fixture of the Rust tests and of the editor latency spec. */
export const longNote = (): Note => noteOf(JSON.parse(readFileSync(FIXTURE, "utf8")) as Block[]);
