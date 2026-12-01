import { syntaxHighlighter } from "@blocknote/code-block";
import { fr } from "@blocknote/core/locales";
import { SuggestionMenuController, useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import { useEffect, useRef } from "react";
import { type ClipboardCapture, createLinkGuard, createPasteHandler, pasteGuard } from "./guards";
import { mentionMenuItems, slashMenuItems } from "./menus";
import { isAllowedHref } from "./paste-filter";
import { type HarveyEditor as Editor, schema } from "./schema";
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

type Props = {
  theme: "light" | "dark";
  /** Typed structurally (fixtures are plain data); BlockNote validates it against the schema. */
  initialContent: SerialisableBlock[];
  /** Called once the editor is mounted; may return a cleanup. */
  onReady: (editor: Editor) => (() => void) | undefined;
  onChange: () => void;
  onClipboard: (capture: ClipboardCapture) => void;
  onLinkRejected: (href: string) => void;
};

export function HarveyEditor({ theme, initialContent, onReady, onChange, onClipboard, onLinkRejected }: Props) {
  // The editor is created once: its paste and link callbacks read the latest props through a ref.
  const handlers = useRef({ onClipboard, onLinkRejected });
  useEffect(() => {
    handlers.current = { onClipboard, onLinkRejected };
  }, [onClipboard, onLinkRejected]);
  const editor = useCreateBlockNote(
    {
      schema,
      dictionary,
      initialContent: initialContent as Parameters<Editor["replaceBlocks"]>[1],
      links: { isValidLink: isAllowedHref },
      tables: { headers: true },
      pasteHandler: createPasteHandler((capture) => handlers.current.onClipboard(capture)),
      extensions: [syntaxHighlighter, pasteGuard, createLinkGuard((href) => handlers.current.onLinkRejected(href))],
    },
    [],
  );

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    const ready = () => {
      cleanup = onReady(editor);
    };
    // `prosemirrorView` is never null: before mount Tiptap returns a proxy whose `dom` throws.
    let mounted = false;
    try {
      mounted = Boolean(editor.prosemirrorView?.dom);
    } catch {
      mounted = false;
    }
    if (mounted) ready();
    const unsubscribe = mounted ? undefined : editor.onMount(ready);
    return () => {
      unsubscribe?.();
      cleanup?.();
    };
  }, [editor, onReady]);

  return (
    <BlockNoteView
      editor={editor}
      theme={theme}
      slashMenu={false}
      onChange={onChange}
      className="harvey-editor"
      data-testid="spike-editor"
    >
      <SuggestionMenuController triggerCharacter="/" getItems={async (query) => slashMenuItems(editor, query)} />
      <SuggestionMenuController triggerCharacter="@" getItems={async (query) => mentionMenuItems(editor, query)} />
    </BlockNoteView>
  );
}
