/**
 * The code block's syntax highlighter (ui-notes « Code syntax »): Shiki's `css-variables` theme, so every token colour
 * is a `--shiki-*` variable that `theme.css` maps to the list palette, in both themes. `@blocknote/code-block`'s own
 * highlighter is not used: it ships GitHub's light and dark colours.
 *
 * Only imported by `loadCodeHighlighting` (a dynamic import): Shiki and its grammars stay out of the main chunk, and
 * each grammar loads the first time a block uses its language.
 */
import { SyntaxHighlightingExtension } from "@blocknote/core/extensions";
import { createBundledHighlighter, createCssVariablesTheme } from "@shikijs/core";
import { createJavaScriptRegexEngine } from "@shikijs/engine-javascript";

/** One grammar per key of `CODE_LANGUAGES` (`text` has none); a test keeps both lists in step. */
export const GRAMMARS = {
  c: () => import("@shikijs/langs-precompiled/c"),
  cpp: () => import("@shikijs/langs-precompiled/cpp"),
  csharp: () => import("@shikijs/langs-precompiled/csharp"),
  css: () => import("@shikijs/langs-precompiled/css"),
  glsl: () => import("@shikijs/langs-precompiled/glsl"),
  graphql: () => import("@shikijs/langs-precompiled/graphql"),
  haml: () => import("@shikijs/langs-precompiled/haml"),
  haskell: () => import("@shikijs/langs-precompiled/haskell"),
  html: () => import("@shikijs/langs-precompiled/html"),
  java: () => import("@shikijs/langs-precompiled/java"),
  javascript: () => import("@shikijs/langs-precompiled/javascript"),
  json: () => import("@shikijs/langs-precompiled/json"),
  jsonc: () => import("@shikijs/langs-precompiled/jsonc"),
  jsonl: () => import("@shikijs/langs-precompiled/jsonl"),
  jsx: () => import("@shikijs/langs-precompiled/jsx"),
  julia: () => import("@shikijs/langs-precompiled/julia"),
  kotlin: () => import("@shikijs/langs-precompiled/kotlin"),
  latex: () => import("@shikijs/langs-precompiled/latex"),
  less: () => import("@shikijs/langs-precompiled/less"),
  lua: () => import("@shikijs/langs-precompiled/lua"),
  markdown: () => import("@shikijs/langs-precompiled/markdown"),
  mdx: () => import("@shikijs/langs-precompiled/mdx"),
  mermaid: () => import("@shikijs/langs-precompiled/mermaid"),
  "objective-c": () => import("@shikijs/langs-precompiled/objective-c"),
  php: () => import("@shikijs/langs-precompiled/php"),
  postcss: () => import("@shikijs/langs-precompiled/postcss"),
  pug: () => import("@shikijs/langs-precompiled/pug"),
  python: () => import("@shikijs/langs-precompiled/python"),
  r: () => import("@shikijs/langs-precompiled/r"),
  regexp: () => import("@shikijs/langs-precompiled/regexp"),
  ruby: () => import("@shikijs/langs-precompiled/ruby"),
  rust: () => import("@shikijs/langs-precompiled/rust"),
  sass: () => import("@shikijs/langs-precompiled/sass"),
  scala: () => import("@shikijs/langs-precompiled/scala"),
  scss: () => import("@shikijs/langs-precompiled/scss"),
  shellscript: () => import("@shikijs/langs-precompiled/shellscript"),
  sql: () => import("@shikijs/langs-precompiled/sql"),
  svelte: () => import("@shikijs/langs-precompiled/svelte"),
  swift: () => import("@shikijs/langs-precompiled/swift"),
  tsx: () => import("@shikijs/langs-precompiled/tsx"),
  typescript: () => import("@shikijs/langs-precompiled/typescript"),
  vue: () => import("@shikijs/langs-precompiled/vue"),
  "vue-html": () => import("@shikijs/langs-precompiled/vue-html"),
  wasm: () => import("@shikijs/langs-precompiled/wasm"),
  wgsl: () => import("@shikijs/langs-precompiled/wgsl"),
  xml: () => import("@shikijs/langs-precompiled/xml"),
  yaml: () => import("@shikijs/langs-precompiled/yaml"),
};

/** The only theme loaded: BlockNote then passes it to Shiki as is (no light / dark pair to pick from). */
export const CODE_THEME = "harvey-css-variables";

const createHighlighter = createBundledHighlighter({
  langs: GRAMMARS,
  themes: { [CODE_THEME]: async () => createCssVariablesTheme({ name: CODE_THEME }) },
  engine: () => createJavaScriptRegexEngine(),
});

/** A highlighter with the `css-variables` theme only; grammars load on demand. */
export const createHarveyHighlighter = () => createHighlighter({ themes: [CODE_THEME], langs: [] });

export const harveySyntaxHighlighter = SyntaxHighlightingExtension({ createHighlighter: createHarveyHighlighter });
