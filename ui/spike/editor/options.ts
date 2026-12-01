import { syntaxHighlighter } from "@blocknote/code-block";
import { fr } from "@blocknote/core/locales";
import { type ClipboardCapture, createLinkGuard, createPasteHandler, pasteGuard } from "./guards";
import { isAllowedHref } from "./paste-filter";
import { type HarveyPartialBlock, schema } from "./schema";
import type { SerialisableBlock } from "./serialise";

/** BlockNote's French dictionary, with the gaps of 0.57 filled for the spike (listed in ADR-006 for #50). */
const dictionary = {
  ...fr,
  placeholders: {
    ...fr.placeholders,
    emptyDocument: "Commencez à écrire, ou tapez « / » pour insérer un bloc",
    toggleListItem: "Élément repliable",
  },
};

export type EditorHandlers = {
  onClipboard: (capture: ClipboardCapture) => void;
  onLinkRejected: (href: string) => void;
};

/** Editor options shared by the spike screen and the tests, so both run the same editor. */
export function editorOptions(handlers: EditorHandlers) {
  return {
    schema,
    dictionary,
    links: { isValidLink: isAllowedHref },
    tables: { headers: true },
    pasteHandler: createPasteHandler((capture) => handlers.onClipboard(capture)),
    extensions: [syntaxHighlighter, pasteGuard, createLinkGuard((href) => handlers.onLinkRejected(href))],
  };
}

/** Generated fixtures are plain data typed for the serialiser; BlockNote validates them against the schema. */
export function toEditorBlocks(blocks: readonly SerialisableBlock[]): HarveyPartialBlock[] {
  return blocks as HarveyPartialBlock[];
}
