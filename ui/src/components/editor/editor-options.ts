/**
 * The options every Harvey editor is created with: the schema, the French dictionary, the link policy, the paste
 * sanitiser and its guards. `RichTextEditor` and the tests build their editors from here, so both run the same editor.
 */
import { createLinkGuard, isValidLinkValue } from "./links";
import { blockNoteFr } from "./locale/fr";
import { createPasteGuard, createPasteHandler, type OnSanitised } from "./paste/handler";
import { createPropGuard } from "./prop-guard";
import { CODE_LANGUAGE_KEYS, harveySchema } from "./schema";

export type EditorOptionsHandlers = {
  /** After every sanitised paste or HTML drop, with what was removed (for the paste notice). */
  onSanitised?: OnSanitised;
  /** When the transaction guard removed refused links, with their number. */
  onLinkRejected?: (count: number) => void;
};

export function createEditorOptions(handlers: EditorOptionsHandlers = {}) {
  return {
    schema: harveySchema,
    dictionary: blockNoteFr,
    // ⌘K, the toolbar, autolink and parse rules refuse any other scheme (bare `www.…` / `nom@…` autolink as https / mailto).
    links: {
      isValidLink: isValidLinkValue,
      // BlockNote's default click handler calls `window.open`, which the webview must never do (spec §3.10: links open
      // through `openLink` only). Cancel the anchor's navigation and let ProseMirror place the caret; the component
      // overrides this to open links through `openLink`.
      onClick: (event: MouseEvent) => {
        event.preventDefault();
        return false;
      },
    },
    tables: { headers: true },
    pasteHandler: createPasteHandler(handlers.onSanitised),
    extensions: [
      createPasteGuard(handlers.onSanitised),
      createLinkGuard(handlers.onLinkRejected),
      // Props outside their values (a forged `data-variant`, `data-level`) go back to their default.
      // An unknown code language (forged `data-language`, "```pirate ", the API) would make the node view throw.
      createPropGuard(harveySchema.blockSchema, { codeBlock: { language: CODE_LANGUAGE_KEYS } }),
    ],
  };
}
