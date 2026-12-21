# API contract — Editor autosave and optimistic concurrency (#52)

Between `back` (harvey-core, harvey-app) and `front` (ui). Entity issues (#58, #77, …) follow §1 and §3.

## 1. Entity integration contract (Rust, documented in `harvey_core::versioned`)

Every update that touches a rich-text field:

- input carries `expected_updated_at: UtcInstant` — the `updated_at` the caller read;
- the service, inside `Repository::write`, calls `update_if_unmodified(tx, "<table>", id, expected_updated_at, &patch)`;
  it loads `before` / `after` and records the `Change` as usual (rich-text stems listed in `.rich_text(..)`);
- the command `<entity>_update` returns the record (or at least its new `updated_at`);
- errors: `Conflict { key: "conflict.stale" }` when the row changed meanwhile, `NotFound` when it is gone.

```rust
pub struct Patch { /* private */ }
impl Patch {
    pub fn new() -> Self;
    pub fn set(self, column: &'static str, value: impl Into<PatchValue>) -> Self; // `[a-z_]+` and not `id` / `updated_at` / `updated_by` / `created_*`: checked by `update_if_unmodified`, else Validation
    pub fn rich_text(self, stem: &'static str, value: &RichText) -> Self;        // <stem>_json, <stem>_text
}
pub enum PatchValue { Null, Text(String), Integer(i64), Instant(UtcInstant), Bool(bool) }

pub async fn update_if_unmodified(
    tx: &mut WriteTx<'_>,
    table: &'static str,           // `[a-z_]+`
    id: Id,
    expected_updated_at: UtcInstant,
    patch: &Patch,
) -> Result<UtcInstant, CoreError>; // the new updated_at = touch(tx.now(), expected_updated_at)
```

The builder methods are infallible (they return `Self`): an invalid column or stem is remembered and reported as
`Validation` by `update_if_unmodified`, before any SQL runs. A column that the helper sets itself (`updated_at`,
`updated_by`) is rejected, it would produce a duplicate assignment. `Patch` with no column is allowed (a pure version
bump). The `NotFound` entity is the table name.

## 2. Commands (`harvey-app`, main capability, bindings regenerated)

`updated_at` and every `*_at` cross IPC as the string `YYYY-MM-DDTHH:MM:SS.sssZ` (opaque to the UI: equality only).
Documents are `EditorDocument` (`Block[]` from `ui/src/lib/richtext/document.ts`), or `null` for empty.

| Command | Input | Output | Errors |
| --- | --- | --- | --- |
| `rich_text_rebase` | `{ base: EditorDocument \| null, unconfirmed?: EditorDocument \| null, local: EditorDocument \| null, latest: EditorDocument \| null }` (`unconfirmed` absent or `null` = none — IPC cannot tell them apart; an unconfirmed save of the empty document is sent as `[]`; the TS binding is positional) | `{ kind: "same" } \| { kind: "rebased", document: EditorDocument, appended: number } \| { kind: "reload" }` | `Validation { field: "rich_text", key: "rich_text.*" }` |
| `rich_text_to_markdown` | `{ document: EditorDocument \| null }` | `string` | `Validation { field: "rich_text", key }` |
| `app_quit_ready` | `{ token: number }` | `null` | — (unknown token ignored) |

Event `QuitRequested { token: number }` — emitted to every webview when the user quits. Each window flushes, then calls
`app_quit_ready({ token })`. The app exits when every window answered or after 2 s.

Rebase semantics (Rust is the reference): the five ordered rules of spec decision 4 (`same` when `local` matches
`latest`; `unconfirmed` matching `latest` → `rebased` with 0; `unconfirmed` append-of `base` and `latest` append-of
`unconfirmed` → `rebased` with those blocks; `latest` append-of `base` → `rebased`, unless an append-shaped `unconfirmed` is present; else `reload`). "Same content"
ignores ids and trailing empty paragraphs. `appended` = number of top-level blocks added (0 → the hook saves silently,
no notice).

## 3. UI hook (`ui/src/components/editor/autosave/`)

```ts
type SaveResult = { updatedAt: string };
type Latest = { document: EditorDocument | null; updatedAt: string };

type AutosaveOptions = {
  /** Record identity: a change resets the hook (after flushing the previous record). */
  recordKey: string;
  /** Server snapshot, used at mount and when `recordKey` changes. */
  value: EditorDocument | null;
  baseUpdatedAt: string;
  /** The entity's update command, rich-text field only. Must send `expectedUpdatedAt` as `expected_updated_at`. */
  save: (document: EditorDocument | null, expectedUpdatedAt: string) => Promise<SaveResult>;
  /** The entity's get command, returning the stored field and `updated_at`. */
  fetchLatest: () => Promise<Latest>;
  /** Injectable for tests; default the `rich_text_rebase` / `rich_text_to_markdown` bindings. */
  rebase?: typeof commands.richTextRebase;
  toMarkdown?: typeof commands.richTextToMarkdown;
  debounceMs?: number; // default 800, clamped ≤ 1000
};

type AutosaveStatus = "idle" | "saving" | "saved" | "offline" | "conflict_resolved" | "failed";
type AutosaveNotice =
  | { kind: "rebased" }
  | { kind: "reloaded" }       // local version recoverable
  | { kind: "deleted" }        // local version recoverable, editor read-only
  | null;

type Autosave = {
  editorProps: { ref: Ref<RichTextEditorHandle>; value: EditorDocument | null;
                 onChange: (d: EditorDocument | null) => void; onBlur: () => void; readOnly: boolean };
  status: AutosaveStatus;
  notice: AutosaveNotice;
  copyLocalVersion: () => Promise<boolean>;  // every recoverable version, newest first, `---`-separated; true when copied
  dismissNotice: () => void;
  flush: () => Promise<void>;                // resolves when nothing is pending or in flight (or offline)
};

function useRichTextAutosave(options: AutosaveOptions): Autosave;
```

Save/fetch rejections are `IpcError` carrying an `AppError` (`ui/src/lib/ipc.ts`). `storage` and `maintenance` → retry;
`conflict` → conflict path; `not_found` → deleted; anything else → `failed`.

Components: `SaveStatus` (`status` → French text, per design; it owns the display timers of `design/ux-notes.md` §1:
300 ms before « Enregistrement… », ≥ 600 ms once shown, 3 s / 5 s fades, announcements on offline / failed transitions) and `AutosaveNotice` (`notice`, `onCopy`,
`onDismiss`), both in the same folder. A process-wide flush registry (`flushAll()`) is what the `QuitRequested` and
`pagehide` listeners call; the listener is installed once at app start in each window.

`RichTextEditorHandle` (#50) gains, in task 700:

```ts
type RichTextEditorHandle = {
  focus: () => void;
  /** Resolves at once, or when the current composition has ended and its onChange was emitted. */
  whenSettled: () => Promise<void>;
  /** Inserts blocks after the last block; selection and caret are kept. */
  appendBlocks: (blocks: EditorDocument) => void;
};
```
