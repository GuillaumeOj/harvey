/**
 * The options every Harvey editor is created with: the schema, the French dictionary, the link policy, the paste
 * sanitiser and its guards. `RichTextEditor` and the tests build their editors from here, so both run the same editor.
 */
import { SyntaxHighlightingExtension } from "@blocknote/core/extensions";
import { createLinkGuard, isValidLinkValue } from "./links";
import { blockNoteFr } from "./locale/fr";
import { createChipGuard } from "./mentions/guard";
import { createPasteGuard, createPasteHandler, type OnSanitised } from "./paste/handler";
import { createPropGuard } from "./prop-guard";
import { harveySchema } from "./schema";

export type EditorOptionsHandlers = {
  /** After every sanitised paste or HTML drop, with what was removed (for the paste notice). */
  onSanitised?: OnSanitised;
  /** When the transaction guard removed refused links, with their number. */
  onLinkRejected?: (count: number) => void;
  /** A click on a link: `href` is the anchor's. Default navigation is always cancelled, `window.open` never used. */
  onLinkClick?: (event: MouseEvent, href: string | null) => void;
};

export function createEditorOptions(handlers: EditorOptionsHandlers = {}) {
  return {
    schema: harveySchema,
    dictionary: blockNoteFr,
    // ⌘K, the toolbar, autolink and parse rules refuse any other scheme (bare `www.…` / `nom@…` autolink as https / mailto).
    links: {
      isValidLink: isValidLinkValue,
      // BlockNote's default click handler calls `window.open`, which the webview must never do (spec §3.10: links open
      // through `openLink` only). Cancel the anchor's navigation and let ProseMirror place the caret; the component's
      // `onLinkClick` decides whether the click opens the link.
      onClick: (event: MouseEvent) => {
        event.preventDefault();
        const anchor = event.target instanceof Element ? event.target.closest("a") : null;
        handlers.onLinkClick?.(event, anchor?.getAttribute("href") ?? null);
        return false;
      },
    },
    tables: { headers: true },
    pasteHandler: createPasteHandler(handlers.onSanitised),
    extensions: [
      createPasteGuard(handlers.onSanitised),
      createLinkGuard(handlers.onLinkRejected),
      // Props outside their values (a forged `data-variant`, `data-level`) go back to their default.
      createPropGuard(harveySchema.blockSchema),
      // A mention or date with props Rust refuses (a forged internal paste) becomes `@label` or goes.
      createChipGuard(),
      // Shiki with the css-variables theme; BlockNote calls this the first time it meets a code block.
      SyntaxHighlightingExtension({
        createHighlighter: () => import("./code-highlighter").then((module) => module.createHarveyHighlighter()),
      }),
    ],
  };
}
