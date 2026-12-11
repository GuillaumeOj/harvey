# ADR-006 evidence: the BlockNote JSON sample

`json-sample.json` is `editor.document` for the spike's sample document (`ui/spike/fixtures/sample.ts`): every block
type of the spike schema plus `link`, `mention` and `date` inline content, with every style. It is the shape #49 mirrors.
BlockNote 0.57.0, schema in `ui/spike/editor/schema.ts`.

`ui/spike/fixtures/json-sample.test.ts` keeps it honest: it rebuilds the JSON from the sample with a headless editor
and compares, ids aside. Regenerate with `UPDATE_JSON_SAMPLE=1 bun run --cwd ui test spike/fixtures/json-sample.test.ts`.

## Shape

- A document is an array of blocks: `{ id, type, props, content, children }`. `children` is always present (`[]`
  when empty), and nesting (list items, toggle content) lives there, not in `content`.
- `content` is one of three shapes:
  - inline content array for text blocks (paragraph, heading, list items, quote, callout, code);
  - `{ type: "tableContent", columnWidths, rows: [{ cells: [{ type: "tableCell", props, content }] }] }` for `table`;
  - absent (`undefined`, so missing from the JSON) for `divider`.
- Inline content:
  - `{ type: "text", text, styles }`, where `styles` holds only the marks that are set: `bold`, `italic`,
    `underline`, `strike`, `code` (booleans), `textColor` and `backgroundColor` (palette names such as `"blue"`);
  - `{ type: "link", href, content: [text…] }`;
  - custom `{ type: "mention", props: { entity, id, label } }` and `{ type: "date", props: { date } }`. They have no
    `content` key, because they are declared `content: "none"`.
- `codeBlock` keeps its text as a single `text` item with `\n` inside. `props.language` is a Shiki language id.

## Unstable or noisy fields

| Field | Stable? | Note for #49 |
| --- | --- | --- |
| `id` (every block) | **No**: a random UUID v4 per block, regenerated whenever a block is created from partial content (paste, `replaceBlocks`, `initialContent`) | Keep ids as the block identity once stored. Never compare documents by id across imports. |
| `props` defaults | Stable, but **always written in full** (`backgroundColor: "default"`, `textColor: "default"`, `textAlignment: "left"`; headings also `isToggleable: false`) | Store them as is, or strip defaults on write and restore them on read. Stripping them saves 22 % of the compact JSON of this sample. |
| `props` per type | They differ: `quote` has no `textAlignment`, `table` only `textColor`, `codeBlock` only `language`, `divider` `{}`, `callout` only `variant` (custom) | #49's schema must be per block type, not one shared props object. |
| `numberedListItem.props.start` | Present only when set | Optional field. |
| `tableContent.columnWidths` | `null` per column until a column is resized | Nullable numbers. |
| `tableCell.props` | Always written in full (`colspan`, `rowspan`, colours, alignment) | Same choice as block `props`. |
| Key order | **Deterministic**: `id, type, props, content, children`; props in schema order; inline `type, text, styles` / `type, href, content` / `type, props` | The test checks that two serialisations are identical. Key order may still change between BlockNote versions: hash a canonical form, never the raw string. |
| Text splitting | Adjacent text runs with the same styles are merged; runs with different styles are separate items | Two equal documents have the same runs; compare documents after this normalisation. |
| `styles` | Empty object `{}` for plain text, never absent | — |

## Plain text

The plain text of the same document (`toPlainText`, rules in `ui/spike/editor/serialise.ts`) is what #49's search
and export use: one line per block, children indented by 2 spaces, prefixes `-`, `1.`, `[ ]` and `[x]` (each followed by a space), tab-separated
table cells, `@label` for mentions, `jj/mm/aaaa` for dates, `---` for the divider.
