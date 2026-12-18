/**
 * Harvey's BlockNote schema (spec §3.3, ADR-006 Block set): paragraph, heading 1–3 (no toggleable headings), bulleted,
 * numbered, check and toggle lists, quote, callout, code block, table, divider. No image, video, audio, file or page
 * break: no menu, paste or drop can create one. Inline: styled text and link; `mention` / `date` come with #51
 * through `createHarveySchema({ inlineContentSpecs })`.
 *
 * The code block's syntax highlighting (Shiki, `code-highlighter.ts`) is not imported here: `loadCodeHighlighting`
 * registers it on an editor on demand, so it stays out of the main chunk (ADR-006 Performance).
 */
import {
  BlockNoteSchema,
  type BlockSpec,
  camelToDataKebab,
  createCodeBlockSpec,
  createHeadingBlockSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
  type InlineContentConfig,
  type InlineContentSpec,
  type StyleSpec,
} from "@blocknote/core";
import { createCalloutBlock } from "./blocks/callout";
import { registerInternalAttributes } from "./paste/sanitise";

/**
 * Languages of the code block, keyed as `@blocknote/code-block`'s `codeBlockOptions.supportedLanguages` (a test keeps
 * both in step): the stored `language` prop is one of these keys, `text` by default.
 */
export const CODE_LANGUAGES: Record<string, { name: string; aliases: string[] }> = {
  text: { name: "Texte brut", aliases: ["text", "txt", "plain"] },
  c: { name: "C", aliases: ["c"] },
  cpp: { name: "C++", aliases: ["cpp", "c++"] },
  csharp: { name: "C#", aliases: ["c#", "csharp", "cs"] },
  css: { name: "CSS", aliases: ["css"] },
  glsl: { name: "GLSL", aliases: ["glsl"] },
  graphql: { name: "GraphQL", aliases: ["graphql", "gql"] },
  haml: { name: "Ruby Haml", aliases: ["haml"] },
  haskell: { name: "Haskell", aliases: ["haskell", "hs"] },
  html: { name: "HTML", aliases: ["html"] },
  java: { name: "Java", aliases: ["java"] },
  javascript: { name: "JavaScript", aliases: ["javascript", "js"] },
  json: { name: "JSON", aliases: ["json"] },
  jsonc: { name: "JSON with Comments", aliases: ["jsonc"] },
  jsonl: { name: "JSON Lines", aliases: ["jsonl"] },
  jsx: { name: "JSX", aliases: ["jsx"] },
  julia: { name: "Julia", aliases: ["julia", "jl"] },
  kotlin: { name: "Kotlin", aliases: ["kotlin", "kt", "kts"] },
  latex: { name: "LaTeX", aliases: ["latex"] },
  less: { name: "Less", aliases: ["less"] },
  lua: { name: "Lua", aliases: ["lua"] },
  markdown: { name: "Markdown", aliases: ["markdown", "md"] },
  mdx: { name: "MDX", aliases: ["mdx"] },
  mermaid: { name: "Mermaid", aliases: ["mermaid", "mmd"] },
  "objective-c": { name: "Objective C", aliases: ["objective-c", "objc"] },
  php: { name: "PHP", aliases: ["php"] },
  postcss: { name: "PostCSS", aliases: ["postcss"] },
  pug: { name: "Pug", aliases: ["pug", "jade"] },
  python: { name: "Python", aliases: ["python", "py"] },
  r: { name: "R", aliases: ["r"] },
  regexp: { name: "RegExp", aliases: ["regexp", "regex"] },
  ruby: { name: "Ruby", aliases: ["ruby", "rb"] },
  rust: { name: "Rust", aliases: ["rust", "rs"] },
  sass: { name: "Sass", aliases: ["sass"] },
  scala: { name: "Scala", aliases: ["scala"] },
  scss: { name: "SCSS", aliases: ["scss"] },
  shellscript: { name: "Shell", aliases: ["shellscript", "bash", "sh", "shell", "zsh"] },
  sql: { name: "SQL", aliases: ["sql"] },
  svelte: { name: "Svelte", aliases: ["svelte"] },
  swift: { name: "Swift", aliases: ["swift"] },
  tsx: { name: "TSX", aliases: ["tsx", "typescriptreact"] },
  typescript: { name: "TypeScript", aliases: ["typescript", "ts"] },
  vue: { name: "Vue", aliases: ["vue"] },
  "vue-html": { name: "Vue HTML", aliases: ["vue-html"] },
  wasm: { name: "WebAssembly", aliases: ["wasm"] },
  wgsl: { name: "WGSL", aliases: ["wgsl"] },
  xml: { name: "XML", aliases: ["xml"] },
  yaml: { name: "YAML", aliases: ["yaml", "yml"] },
};

/** Keys of `CODE_LANGUAGES`: the only values a code block's `language` may take. */
export const CODE_LANGUAGE_KEYS: readonly string[] = Object.keys(CODE_LANGUAGES);

const { paragraph, bulletListItem, numberedListItem, checkListItem, toggleListItem, quote, table, divider } =
  defaultBlockSpecs;

/*
 * BlockNote 0.57's types are not compatible with `exactOptionalPropertyTypes` (ADR-006): the heading spec declares an
 * optional `isToggleable` prop as `… | undefined`, and the default style specs an `extensions: … | undefined`, which
 * the schema's constraints refuse. The two casts below restate those types without the `undefined`; the values are
 * unchanged (`allowToggleHeadings: false` means a heading has no `isToggleable` prop at all, a test checks it).
 */
type HeadingSpec = ReturnType<typeof createHeadingBlockSpec>;
type HeadingProps = Omit<HeadingSpec["config"]["propSchema"], "isToggleable">;
const headingSpec = createHeadingBlockSpec({ levels: [1, 2, 3], allowToggleHeadings: false }) as unknown as BlockSpec<
  "heading",
  HeadingProps,
  "inline"
>;

type DefaultStyleSpecs = typeof defaultStyleSpecs;
const styleSpecs = defaultStyleSpecs as unknown as {
  [K in keyof DefaultStyleSpecs]: StyleSpec<DefaultStyleSpecs[K]["config"]>;
};

const codeBlockSpec = createCodeBlockSpec({ defaultLanguage: "text", supportedLanguages: CODE_LANGUAGES });

/**
 * The code block with its allowed languages in its `propSchema`: BlockNote's node view throws on an unknown one, and
 * the prop guard and the load-time sanitiser read `values` like for every other enum prop.
 */
const codeBlock = {
  ...codeBlockSpec,
  config: { ...codeBlockSpec.config, propSchema: { language: { default: "text", values: CODE_LANGUAGE_KEYS } } },
} as unknown as typeof codeBlockSpec;

/** The block specs of the schema, in the order of spec §3.3; built once and shared by every schema. */
const BLOCK_SPECS = {
  paragraph,
  heading: headingSpec,
  bulletListItem,
  numberedListItem,
  checkListItem,
  toggleListItem,
  quote,
  callout: createCalloutBlock(),
  codeBlock,
  table,
  divider,
};

/** The block types of the schema; anything else (media, page break) cannot exist in a Harvey document. */
export const HARVEY_BLOCK_TYPES = Object.keys(BLOCK_SPECS) as (keyof typeof BLOCK_SPECS)[];

type PropSchemaHolder = { config: { propSchema: Record<string, unknown> } };

/** `data-*` attributes BlockNote writes for the props of these specs (`textColor` → `data-text-color`). */
function propAttributes(specs: Record<string, unknown>): string[] {
  return Object.values(specs).flatMap((spec) =>
    Object.keys((spec as PropSchemaHolder).config?.propSchema ?? {}).map((prop) => camelToDataKebab(prop)),
  );
}

type ExtraInlineContentSpecs = Record<string, InlineContentSpec<InlineContentConfig>>;

export type HarveySchemaOptions<I extends ExtraInlineContentSpecs> = {
  /** Extra inline content (#51: `mention`, `date`), added to text and link. */
  inlineContentSpecs?: I;
  /**
   * Extra `data-*` attributes the `blocknote/html` paste variant must keep. The props of every block and inline
   * content spec of the schema are registered already; this is for attributes a spec writes beyond its props.
   */
  internalAttributes?: readonly string[];
};

/** Builds the schema; registers the `data-*` attributes its specs need with the internal paste variant. */
export function createHarveySchema<I extends ExtraInlineContentSpecs = Record<never, never>>(
  options: HarveySchemaOptions<I> = {},
) {
  const blockSpecs = BLOCK_SPECS;
  const inlineContentSpecs = { ...defaultInlineContentSpecs, ...(options.inlineContentSpecs ?? ({} as I)) };
  registerInternalAttributes([
    ...propAttributes(blockSpecs),
    ...propAttributes(inlineContentSpecs),
    ...(options.internalAttributes ?? []),
  ]);
  return BlockNoteSchema.create({ blockSpecs, inlineContentSpecs, styleSpecs });
}

/** The schema of this feature: no extra inline content. */
export const harveySchema = createHarveySchema();

export type HarveySchema = typeof harveySchema;
export type HarveyEditor = typeof harveySchema.BlockNoteEditor;
export type HarveyBlock = typeof harveySchema.Block;
export type HarveyPartialBlock = typeof harveySchema.PartialBlock;
/** The document JSON `RichTextEditor` takes and emits (api-contract §1). */
export type EditorDocument = HarveyBlock[];

/**
 * Registers Harvey's syntax highlighter (`code-highlighter.ts`) on `editor`, loading Shiki on first use (its grammars
 * load per language after that). Resolves once registered; safe to call more than once.
 */
export async function loadCodeHighlighting(editor: Pick<HarveyEditor, "registerExtension">): Promise<void> {
  const { harveySyntaxHighlighter } = await import("./code-highlighter");
  if (highlighted.has(editor)) return;
  highlighted.add(editor);
  editor.registerExtension(harveySyntaxHighlighter);
}

/** True when `blocks` (or any of their children) hold a code block: the editor then needs the highlighter. */
export function hasCodeBlock(blocks: readonly { type: string; children?: readonly unknown[] }[]): boolean {
  return blocks.some(
    (block) =>
      block.type === "codeBlock" ||
      hasCodeBlock((block.children ?? []) as readonly { type: string; children?: readonly unknown[] }[]),
  );
}

const highlighted = new WeakSet<object>();
