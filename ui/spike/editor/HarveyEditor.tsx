import { SuggestionMenuController, useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import { memo, useEffect, useRef } from "react";
import type { ClipboardCapture } from "./guards";
import { mentionMenuItems, slashMenuItems } from "./menus";
import { editorOptions } from "./options";
import type { HarveyEditor as Editor, HarveyPartialBlock } from "./schema";

type Props = {
  theme: "light" | "dark";
  initialContent: HarveyPartialBlock[];
  /** Called once the editor is mounted; may return a cleanup. */
  onReady: (editor: Editor) => (() => void) | undefined;
  onChange: () => void;
  onClipboard: (capture: ClipboardCapture) => void;
  onLinkRejected: (href: string) => void;
};

/** Memoised: the diagnostic panel re-renders the screen while the user types, the editor must not follow. */
export const HarveyEditor = memo(function HarveyEditor({
  theme,
  initialContent,
  onReady,
  onChange,
  onClipboard,
  onLinkRejected,
}: Props) {
  // The editor is created once: its paste and link callbacks read the latest props through a ref.
  const handlers = useRef({ onClipboard, onLinkRejected });
  useEffect(() => {
    handlers.current = { onClipboard, onLinkRejected };
  }, [onClipboard, onLinkRejected]);
  const editor = useCreateBlockNote(
    {
      ...editorOptions({
        onClipboard: (capture) => handlers.current.onClipboard(capture),
        onLinkRejected: (href) => handlers.current.onLinkRejected(href),
      }),
      initialContent,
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
});
