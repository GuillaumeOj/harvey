import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { commands } from "@/bindings";
import type { RichTextEditorHandle } from "../RichTextEditor";
import type { EditorDocument } from "../schema";
import { acquireSession, attachSession } from "./registry";
import {
  type AutosaveNoticeState,
  type AutosaveStatus,
  DEFAULT_DEBOUNCE_MS,
  type Latest,
  MAX_DEBOUNCE_MS,
  type RebaseCommand,
  type SaveResult,
  type SessionOptions,
  type ToMarkdownCommand,
} from "./session";

export type { AutosaveStatus, Latest, SaveResult };
export type AutosaveNotice = AutosaveNoticeState;

export type AutosaveOptions = {
  /**
   * Record identity: a change resets the hook (after flushing the previous record). Give the editor the same `key`
   * (`<RichTextEditor key={recordKey} …>`): see the contract below.
   */
  recordKey: string;
  /** Server snapshot, used at mount and when `recordKey` changes. */
  value: EditorDocument | null;
  baseUpdatedAt: string;
  /** The entity's update command, rich-text field only. Must send `expectedUpdatedAt` as `expected_updated_at`. */
  save: (document: EditorDocument | null, expectedUpdatedAt: string) => Promise<SaveResult>;
  /** The entity's get command, returning the stored field and `updated_at`. */
  fetchLatest: () => Promise<Latest>;
  /** Injectable for tests; default the `rich_text_rebase` binding. */
  rebase?: typeof commands.richTextRebase;
  /** Injectable for tests; default the `rich_text_to_markdown` binding. */
  toMarkdown?: typeof commands.richTextToMarkdown;
  /** Default 800, clamped to 0–1000 (NFR-08). */
  debounceMs?: number;
};

export type Autosave = {
  /** Spread on `RichTextEditor`. */
  editorProps: {
    ref: (handle: RichTextEditorHandle | null) => void;
    value: EditorDocument | null;
    onChange: (document: EditorDocument | null) => void;
    onBlur: () => void;
    readOnly: boolean;
  };
  status: AutosaveStatus;
  notice: AutosaveNotice;
  /** Every recoverable version, newest first, `---`-separated, as Markdown to the clipboard; true when copied. */
  copyLocalVersion: () => Promise<boolean>;
  /**
   * Closes the notice, forgets the recoverable versions, puts the focus back in the editor (not with `focus: false`:
   * the `rebased` notice going by itself).
   */
  dismissNotice: (options?: { focus?: boolean }) => void;
  /** Resolves when nothing is pending or in flight (or the save waits: offline, failed). */
  flush: () => Promise<void>;
};

/**
 * Autosave of one rich-text field with optimistic concurrency (#52). **The UI side of the integration contract**:
 * entity pages (#58, #77, …) wire their field through this hook and nothing else.
 *
 * ```tsx
 * // `noteUpdate` / `noteGet` stand for the entity's own commands.
 * const autosave = useRichTextAutosave({
 *   recordKey: `note:${note.id}`,
 *   value: note.body,
 *   baseUpdatedAt: note.updated_at,
 *   save: (body, expected) => unwrap(commands.noteUpdate({ id, body, expected_updated_at: expected }))
 *     .then((n) => ({ updatedAt: n.updated_at })),
 *   fetchLatest: () => unwrap(commands.noteGet(id)).then((n) => ({ document: n.body, updatedAt: n.updated_at })),
 * });
 * <RichTextEditor key={`note:${note.id}`} {...autosave.editorProps} variant="document" ariaLabel="Note"
 *   status={<SaveStatus status={autosave.status} />}
 *   autosaveNotice={<AutosaveNotice notice={autosave.notice} onCopy={autosave.copyLocalVersion}
 *     onDismiss={autosave.dismissNotice} />} />
 * ```
 *
 * The contract:
 * - **The hook owns the working document.** `value` / `baseUpdatedAt` are read at mount and when `recordKey` changes,
 *   never after: a refetch of the page's query does not reset the editor. Rebase and reload replace the working
 *   document through the hook; the page never reconciles. A snapshot older than what this window last saved for the
 *   record (the query cache from before the saves) is ignored at mount: the editor starts from the saved version.
 * - **`save`** rejects with an `IpcError` (`unwrap`): `conflict` → conflict path; `not_found` → deleted (read-only,
 *   notice); `storage` / `maintenance` → status `offline`, retried after 1, 2, 4, 8, 16 s then every 30 s (at once on a
 *   new edit or a flush); anything else → `failed`, retried on the next edit or flush. It resolves with the record's
 *   new `updated_at`. Every save sends the last `updated_at` the server returned: there is no force path.
 * - **`fetchLatest`** returns the stored field and `updated_at`; it is only called after a `conflict`.
 * - **Conflicts**: `rich_text_rebase(base, unconfirmed, local, latest)` decides. `same` → adopt the version;
 *   `rebased` → the appended blocks are inserted without moving the caret and the result is saved (notice `rebased` and
 *   status « Conflit résolu » when blocks were appended; at most 3 rebases in a row, then reload); `reload` → the
 *   stored version is shown, the local one stays copyable (`copyLocalVersion`) until the notice is dismissed.
 * - **Timing**: debounce 800 ms; flushed on editor blur, unmount and `recordKey` change (with the previous record's
 *   own `save` / `fetchLatest`), `visibilitychange → hidden`, `pagehide` and `QuitRequested` (the window's listener,
 *   `installFlushListeners`, installed once at app start). A pending save outlives the component: the window's
 *   registry keeps retrying it until it lands. A notice that arrives after the editor unmounted is shown at the next
 *   mount of the same `recordKey`.
 * - **One editor per record**: the page keys `RichTextEditor` by `recordKey`. An editor kept across a record change
 *   would hand the next record the text of a composition (IME, dead key) still settling from the previous one: its
 *   `onChange` would then save the previous record's document into the new one. A keyed editor emits that text to
 *   the previous record's session as it unmounts.
 * - **Privacy**: nothing is logged and nothing is stored outside memory (NFR-02).
 */
export function useRichTextAutosave(options: AutosaveOptions): Autosave {
  const { recordKey } = options;
  const sessionOptions: SessionOptions = {
    save: options.save,
    fetchLatest: options.fetchLatest,
    rebase: (options.rebase ?? commands.richTextRebase) as RebaseCommand,
    toMarkdown: (options.toMarkdown ?? commands.richTextToMarkdown) as ToMarkdownCommand,
    debounceMs: Math.max(0, Math.min(options.debounceMs ?? DEFAULT_DEBOUNCE_MS, MAX_DEBOUNCE_MS)),
  };

  // One session per record; the snapshot is only read when the record changes (contract above).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the snapshot and closures are read at record change only.
  const session = useMemo(
    () => acquireSession(recordKey, options.value, options.baseUpdatedAt, sessionOptions),
    [recordKey],
  );

  // The latest closures of this record (a record change gets a new session, which keeps the old ones for its flush).
  useEffect(() => {
    session.options = sessionOptions;
  });

  useEffect(() => attachSession(session), [session]);

  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);

  const ref = useCallback((handle: RichTextEditorHandle | null) => session.setEditor(handle), [session]);
  const onChange = useCallback((document: EditorDocument | null) => session.edit(document), [session]);
  const flush = useCallback(() => session.flush(), [session]);
  const onBlur = useCallback(() => void session.flush(), [session]);
  const copyLocalVersion = useCallback(() => session.copyLocalVersion(), [session]);
  const dismissNotice = useCallback((options?: { focus?: boolean }) => session.dismissNotice(options), [session]);

  return {
    editorProps: { ref, value: snapshot.working, onChange, onBlur, readOnly: snapshot.readOnly },
    status: snapshot.status,
    notice: snapshot.notice,
    copyLocalVersion,
    dismissNotice,
    flush,
  };
}
