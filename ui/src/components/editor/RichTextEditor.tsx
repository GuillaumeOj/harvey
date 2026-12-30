/**
 * The one rich-text editor every Harvey screen embeds (spec §3, api-contract §1): BlockNote 0.57 with the Harvey
 * schema, French dictionary, paste sanitiser and link policy. `value` / `onChange` follow spec §3.15 and the IME rules
 * of §3.14 (`composition.ts`); the component never derives plain text.
 */
import type { DefaultSuggestionItem } from "@blocknote/core/extensions";
import {
  type DefaultReactSuggestionItem,
  FormattingToolbarController,
  getDefaultReactSlashMenuItems,
  SideMenuController,
  SuggestionMenuController,
  useCreateBlockNote,
} from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import {
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { openLink } from "@/lib/open-link";
import { blockPosition, isMoveBlockKey } from "./block-position";
import { ANNOUNCE_EVENT } from "./blocks/callout";
import { createCompositionGate } from "./composition";
import { EditorBoundary } from "./EditorBoundary";
import { createEditorOptions } from "./editor-options";
import { focusToolbar, HarveyFormattingToolbar } from "./FormattingToolbar";
import { LinkPopover } from "./LinkPopover";
import { useLiveRegion } from "./live-region";
import { sanitizeLoadedDocument } from "./load";
import { blockNoteFr, harveyFr, pasteNoticeText } from "./locale/fr";
import { ChipKeyboard } from "./mentions/ChipKeyboard";
import { DatePickerProvider } from "./mentions/DatePicker";
import { MENTION_MENU_PLACEHOLDER, MentionSuggestionMenu } from "./mentions/MentionMenu";
import { canOpenMentionMenu } from "./mentions/menu-open";
import { PasteNotice } from "./PasteNotice";
import { HarveySideMenu } from "./SideMenu";
import { SlashMenu, type SlashMenuItem, withCalloutIcon } from "./SlashMenu";
import type { EditorDocument, HarveyBlock, HarveyEditor, HarveyPartialBlock } from "./schema";
import { editorScopeProps, isKey, markEditorPortal } from "./shortcut-scope";
import { filterSlashMenuItems, getSlashMenuItems } from "./slash-menu";

/**
 * What a `ref` on the editor exposes: `focus` for react-hook-form's `shouldFocusError` (`field.ref`), the two
 * methods the autosave hook (#52) applies a conflict resolution with, and `announce` for focus mode (#53).
 */
export type RichTextEditorHandle = {
  focus: () => void;
  /** Resolves at once, or when the current composition has ended and its `onChange` was emitted. */
  whenSettled: () => Promise<void>;
  /**
   * Inserts `blocks` after the last block; the selection and caret are kept, no undo step is added. Their ids are
   * dropped (the editor gives new ones, so they never collide with the document's). The change is emitted through
   * `onChange` like any other.
   */
  appendBlocks: (blocks: EditorDocument) => void;
  /** Says `message` through the editor's polite live region (focus mode, #53). UI messages only, never content. */
  announce: (message: string) => void;
};

export type RichTextEditorProps = {
  /**
   * BlockNote document JSON; `null` = empty. Never mutate a document passed here or received from `onChange`: the
   * editor keeps the reference to compare the next `value` with.
   */
  value: EditorDocument | null;
  /**
   * `null` when the document has no content: an editor with no text is empty for the form, whatever the block props of
   * its one empty paragraph (alignment, background). Never called mid-composition.
   */
  onChange?: (json: EditorDocument | null) => void;
  variant: "compact" | "document";
  /** Empty-state text. Read at mount only: remount the editor (change its `key`) to change it. */
  placeholder?: string;
  readOnly?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  ariaLabel: string;
  /** Id of the editable region (a form label points at it). */
  id?: string;
  /** Wins over `ariaLabel` when set. */
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
  ariaInvalid?: boolean;
  onBlur?: () => void;
  /**
   * The autosave status (#52, `SaveStatus`): compact, right-aligned in the row under the frame, next to the paste
   * notice; document, right-aligned in a reserved row above the first block.
   */
  status?: ReactNode;
  /** The autosave notice (#52, `AutosaveNotice`): compact, under the status row; document, sticky above the column. */
  autosaveNotice?: ReactNode;
  /** React 19 ref-as-prop: `focus()` puts the caret in the editable region. */
  ref?: Ref<RichTextEditorHandle>;
};

type BlockChange = { type: string; block: HarveyBlock; prevBlock?: HarveyBlock };

const EMPTY_PARAGRAPH: HarveyPartialBlock[] = [{ type: "paragraph" }];

/** True for the empty document: one empty paragraph, no children, nothing but default props. */
export function isEmptyDocument(doc: readonly HarveyBlock[]): boolean {
  if (doc.length === 0) return true;
  const [only] = doc;
  if (doc.length > 1 || !only || only.type !== "paragraph") return false;
  const content = only.content as unknown[];
  return content.length === 0 && only.children.length === 0;
}

/** The JSON a document is compared by: `null` for the empty document. */
function documentKey(doc: readonly HarveyBlock[] | null): string {
  return doc === null || isEmptyDocument(doc) ? "null" : JSON.stringify(doc);
}

/** What the editor shows for a `value`: sanitised blocks, one empty paragraph for none. */
function blocksFor(value: EditorDocument | null): HarveyPartialBlock[] {
  const blocks = sanitizeLoadedDocument(value ?? []) as HarveyPartialBlock[];
  return blocks.length > 0 ? blocks : EMPTY_PARAGRAPH;
}

/** A block without its `id` (nor its children's), so that the editor gives it a fresh one. */
function withoutIds(block: HarveyPartialBlock): HarveyPartialBlock {
  const { id: _id, children, ...rest } = block as HarveyPartialBlock & { id?: string };
  return { ...rest, ...(children ? { children: children.map(withoutIds) } : {}) } as HarveyPartialBlock;
}

/** Label announced when `block` takes its type (spec §3.18), `null` for a block that is not announced. */
export function blockTypeLabel(block: HarveyBlock): string | null {
  const types = harveyFr.blockTypes;
  if (block.type === "heading") {
    const level = (block.props as { level?: number }).level;
    return level === 2 ? types.heading2 : level === 3 ? types.heading3 : types.heading1;
  }
  return Object.hasOwn(types, block.type) ? types[block.type as keyof typeof types] : null;
}

function RichTextEditorInner(props: RichTextEditorProps) {
  const { value, variant, readOnly = false, disabled = false, autoFocus = false, ref } = props;
  const editable = !readOnly && !disabled;

  // The editor is created once: its callbacks read the latest props through this ref.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  const rootRef = useRef<HTMLDivElement>(null);
  const { ref: regionRef, announce } = useLiveRegion<HTMLDivElement>();
  const applying = useRef(false);
  // The last document emitted or applied, itself rather than its JSON: ADR-006 rules out serialising on each key.
  // Nobody mutates an emitted or applied document, so comparing it later is the same as comparing a copy taken now.
  const lastDocument = useRef(value);
  const [notice, setNotice] = useState<{ text: string } | null>(null);

  const dictionary = useMemo(
    () => ({
      ...blockNoteFr,
      placeholders: {
        ...blockNoteFr.placeholders,
        ...(props.placeholder ? { default: props.placeholder, emptyDocument: props.placeholder } : {}),
      },
    }),
    [props.placeholder],
  );

  const editor = useCreateBlockNote(
    {
      ...createEditorOptions({
        onSanitised: (removed) => {
          const text = pasteNoticeText(removed);
          // After the transaction that inserts the paste or drop: a drop's HTML is sanitised before ProseMirror
          // dispatches it, and that change's `onChange` clears the notice.
          queueMicrotask(() => {
            setNotice(text ? { text } : null);
            if (text) announce(text);
          });
        },
        onLinkRejected: () => announce(harveyFr.link.notAllowed),
        onLinkClick: (event, href) => {
          // Edit mode (BlockNote only calls this when editable): a plain click places the caret, ⌘-click opens.
          if (href && (event.metaKey || event.ctrlKey)) void openLink(href);
        },
      }),
      dictionary,
      initialContent: blocksFor(value),
    },
    [],
  ) as unknown as HarveyEditor;

  // IME gate: no `onChange` mid-composition, `value` deferred until the composition settles.
  const gate = useMemo(
    () =>
      createCompositionGate<EditorDocument | null, unknown>({
        apply: (next) => {
          applying.current = true;
          try {
            editor.transact((tr) => {
              tr.setMeta("addToHistory", false);
              editor.replaceBlocks(editor.document, blocksFor(next));
            });
          } finally {
            applying.current = false;
          }
        },
        emit: () => {
          const doc = editor.document;
          const out = isEmptyDocument(doc) ? null : doc;
          lastDocument.current = out;
          latest.current.onChange?.(out);
        },
        snapshot: () => editor.prosemirrorState.doc,
        same: (a, b) => (a as { eq: (o: unknown) => boolean }).eq(b),
      }),
    [editor],
  );

  // `value` changes: a no-op when it equals the last document emitted or applied, applied (or deferred) otherwise.
  useEffect(() => {
    const last = lastDocument.current;
    // The host handing back the emitted object itself (`useState`): nothing to serialise. A host that clones it
    // (react-hook-form, so `RichTextField`) still pays for the comparison below on each key.
    if (value === last) return;
    lastDocument.current = value;
    if (documentKey(value) === documentKey(last)) return;
    gate.applyOrDefer(value);
  }, [value, gate]);

  // Composition listeners and attributes of the editable region, once the editor is mounted.
  useEffect(() => {
    let detach: (() => void) | undefined;
    const ready = () => {
      const dom = editor.prosemirrorView?.dom;
      if (dom) detach = gate.attach(dom);
    };
    const unsubscribe = editor.prosemirrorView?.dom ? undefined : editor.onMount(ready);
    if (editor.prosemirrorView?.dom) ready();
    return () => {
      unsubscribe?.();
      detach?.();
      gate.dispose();
    };
  }, [editor, gate]);

  useEffect(() => {
    const dom = editor.prosemirrorView?.dom;
    if (!dom) return;
    const set = (name: string, attr: string | undefined) => {
      if (attr === undefined) dom.removeAttribute(name);
      else dom.setAttribute(name, attr);
    };
    dom.setAttribute("role", "textbox");
    dom.setAttribute("aria-multiline", "true");
    set("id", props.id);
    set("aria-label", props.ariaLabelledBy ? undefined : props.ariaLabel);
    set("aria-labelledby", props.ariaLabelledBy);
    set("aria-describedby", props.ariaDescribedBy);
    set("aria-invalid", props.ariaInvalid ? "true" : undefined);
    set("aria-readonly", readOnly ? "true" : undefined);
    set("aria-disabled", disabled ? "true" : undefined);
    // A read-only region is not contenteditable, so it would leave the tab order: keep it reachable (links).
    set("tabindex", readOnly ? "0" : undefined);
  });

  useImperativeHandle(
    ref,
    () => ({
      focus: () => editor.focus(),
      whenSettled: () => gate.whenSettled(),
      appendBlocks: (blocks) => {
        if (blocks.length === 0) return;
        const clean = (sanitizeLoadedDocument(blocks) as HarveyPartialBlock[]).map(withoutIds);
        const last = editor.document[editor.document.length - 1];
        if (!last) return;
        editor.transact((tr) => {
          tr.setMeta("addToHistory", false);
          editor.insertBlocks(clean, last, "after");
        });
      },
      announce,
    }),
    [editor, gate, announce],
  );

  useEffect(() => {
    if (autoFocus && editable) editor.focus();
  }, [autoFocus, editable, editor]);

  const handleChange = useCallback(
    (_editor: unknown, context: { getChanges: () => readonly unknown[] }) => {
      if (applying.current) return;
      setNotice(null);
      // Announce a block that took another type (slash menu, Markdown shortcut, toolbar), never the typing itself.
      for (const change of context.getChanges() as BlockChange[]) {
        if (change.type !== "update" || !change.prevBlock || change.prevBlock.type === change.block.type) continue;
        const label = blockTypeLabel(change.block);
        if (label) announce(label);
      }
      gate.notifyChange();
    },
    [gate, announce],
  );

  // Read-only: BlockNote's own link handler is off, so a plain click (or ↩ on a focused link) opens the link here.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !readOnly) return;
    const onClick = (event: MouseEvent) => {
      const href = event.target instanceof Element ? event.target.closest("a")?.getAttribute("href") : null;
      if (!href) return;
      event.preventDefault();
      void openLink(href);
    };
    root.addEventListener("click", onClick);
    return () => root.removeEventListener("click", onClick);
  }, [readOnly]);

  // `focusout` bubbles from the editable region and the toolbar; moving into the editor's own portals is not leaving.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    // This editor's: inside its root, or in one of its own portals (BlockNote registers them per editor), never another
    // editor's UI.
    const isOwn = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return false;
      const element = target instanceof Element ? target : target.parentElement;
      // The date picker is a Radix portal, not one of BlockNote's.
      return (
        root.contains(target) ||
        (element !== null && (editor.isWithinEditor(element) || element.closest(".harvey-picker") !== null))
      );
    };
    const onFocusOut = (event: FocusEvent) => {
      if (isOwn(event.relatedTarget)) return;
      latest.current.onBlur?.();
    };
    // Blocks (the callout) announce through a bubbling event, since they know nothing of the live region.
    const onAnnounce = (event: Event) => {
      const message = (event as CustomEvent<{ message?: string }>).detail?.message;
      if (message) announce(message);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      // ⌥F10: into the formatting toolbar when it is open (WAI-ARIA toolbar pattern).
      if (event.key === "F10" && event.altKey && focusToolbar(root)) event.preventDefault();
      // ⌘K in the editor is the link shortcut (handled by the editor before this): the global search must not see it (#40).
      if (isKey(event, "k") && (event.metaKey || event.ctrlKey)) event.stopPropagation();
    };
    // The move itself is BlockNote's binding, already done when the event reaches the root: say where the block is now.
    const onMoveKey = (event: KeyboardEvent) => {
      if (!isMoveBlockKey(event) || !event.defaultPrevented) return;
      const where = blockPosition(editor);
      if (where) announce(harveyFr.announcements.blockMoved(where.position, where.total));
    };
    // `data-dragging` while a drag that started in the editor is going on: the source block is dimmed only then.
    const doc = root.ownerDocument;
    const onDragStart = (event: DragEvent) => {
      if (isOwn(event.target)) root.setAttribute("data-dragging", "");
    };
    const onDragEnd = () => root.removeAttribute("data-dragging");
    doc.addEventListener("dragstart", onDragStart);
    doc.addEventListener("dragend", onDragEnd);
    doc.addEventListener("drop", onDragEnd);
    root.addEventListener("keydown", onMoveKey);
    root.addEventListener("keydown", onKeyDown);
    root.addEventListener("focusout", onFocusOut);
    root.addEventListener(ANNOUNCE_EVENT, onAnnounce);
    return () => {
      doc.removeEventListener("dragstart", onDragStart);
      doc.removeEventListener("dragend", onDragEnd);
      doc.removeEventListener("drop", onDragEnd);
      root.removeEventListener("keydown", onMoveKey);
      root.removeEventListener("keydown", onKeyDown);
      root.removeEventListener("focusout", onFocusOut);
      root.removeEventListener(ANNOUNCE_EVENT, onAnnounce);
    };
  }, [editor, announce]);

  const { status, autosaveNotice } = props;
  const pasteNotice = <PasteNotice notice={notice} onDone={() => setNotice(null)} />;
  const noticeSlot = autosaveNotice !== undefined && (
    <div className="harvey-autosave-notice-slot">{autosaveNotice}</div>
  );

  return (
    <div
      ref={rootRef}
      className="harvey-editor"
      data-variant={variant}
      data-readonly={readOnly || undefined}
      data-disabled={disabled || undefined}
      data-invalid={props.ariaInvalid || undefined}
      aria-disabled={disabled || undefined}
      inert={disabled || undefined}
      {...editorScopeProps}
    >
      {variant === "document" && noticeSlot}
      {variant === "document" && status !== undefined && <div className="harvey-editor-status-row">{status}</div>}
      <DatePickerProvider>
        <BlockNoteView
          editor={editor}
          editable={editable}
          slashMenu={false}
          applyThemedRoot={markEditorPortal}
          sideMenu={false}
          formattingToolbar={false}
          linkToolbar={false}
          tableHandles={editable}
          emojiPicker={false}
          filePanel={false}
          onChange={handleChange}
        >
          {editable && variant === "document" && <SideMenuController sideMenu={HarveySideMenu} />}
          <ChipKeyboard />
          {editable && <LinkPopover />}
          {editable && <FormattingToolbarController formattingToolbar={HarveyFormattingToolbar} />}
          {editable && (
            <SuggestionMenuController
              triggerCharacter="/"
              // Not in a code block (a `/` there is code), and not in a table cell (BlockNote's own rule, which this prop
              // replaces: the menu inserts blocks, and a cell holds inline content only).
              shouldOpen={(state) => {
                const parent = state.selection.$from.parent.type;
                return parent.name !== "codeBlock" && !parent.isInGroup("tableContent");
              }}
              getItems={async (query): Promise<DefaultReactSuggestionItem[]> =>
                withCalloutIcon(
                  filterSlashMenuItems(
                    getSlashMenuItems(editor, getDefaultReactSlashMenuItems(editor) as DefaultSuggestionItem[]),
                    query,
                  ),
                ) as unknown as DefaultReactSuggestionItem[]
              }
              suggestionMenuComponent={SlashMenu}
              onItemClick={(item) => (item as unknown as SlashMenuItem).onItemClick()}
            />
          )}
          {editable && (
            <SuggestionMenuController
              triggerCharacter="@"
              // Not in a code block, not in the middle of a word (`a@b.fr`). The menu's real rows live in the component.
              shouldOpen={(state) => {
                const { $from } = state.selection;
                if ($from.parent.type.name === "codeBlock") return false;
                const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
                return canOpenMentionMenu(before);
              }}
              getItems={async () => [MENTION_MENU_PLACEHOLDER]}
              suggestionMenuComponent={MentionSuggestionMenu as never}
              onItemClick={() => {}}
            />
          )}
        </BlockNoteView>
      </DatePickerProvider>
      {variant === "compact" && status !== undefined ? (
        <div className="harvey-editor-footer">
          {pasteNotice}
          {status}
        </div>
      ) : (
        pasteNotice
      )}
      {variant === "compact" && noticeSlot}
      <div ref={regionRef} className="harvey-announcer" role="status" aria-live="polite" aria-atomic="true" />
    </div>
  );
}

export function RichTextEditor(props: RichTextEditorProps) {
  return (
    <EditorBoundary value={props.value} ariaLabel={props.ariaLabel}>
      <RichTextEditorInner {...props} />
    </EditorBoundary>
  );
}
