# Spec — Editor autosave and optimistic concurrency (#52)

Issue: GuillaumeOj/harvey#52 (epic #7). Spec refs: FR-43, FR-165, NFR-08, NFR-02, §10 (`AppError::Conflict { key }`).
Depends on #49 (rich-text model, closed) and #50 (editor component, merged). Contracts between nodes:
`api-contract.md`. Design brief: `ux-brief.md`.

## 1. Goal

Typed content is never lost and never silently overwritten. Core gets one reusable optimistic-concurrency update
helper; the UI gets `useRichTextAutosave`, which saves the editor debounced (≤ 1 s), flushes on blur, navigation,
window hide/close and app quit, retries when storage is busy, and on a stale save either **rebases** a pure remote
append (the MCP `append_to_note` case) or **reloads** the remote version with a way to copy the local one.

No entity uses it yet (notes #77, persons/companies #58… wire it in their own issues). This feature ships the
building blocks, their tests, and the integration contract those issues follow.

## 2. Where things stand

| Piece | State | What this feature does |
| --- | --- | --- |
| `repo::ensure_version` / `repo::touch` | exist (#34) | Kept. `touch` already gives a strictly increasing ms `updated_at` (`max(now, prev + 1 ms)`), so two saves within the same ms differ. The new helper builds on both. |
| `CoreError::Conflict { key: "conflict.stale" }` | exists, used by `ref_value` and the pipeline tests | Reused as **the** stale-update key (see decision 1). |
| `RichText::is_append_of` / `append` | exist (#49) | The rebase decision calls them, in Rust, through a command: no TS re-implementation to drift. |
| `RichTextEditor` (`value`, `onChange`, `onBlur`, `PasteNotice`) | exists (#50) | The hook drives it; notices sit in the same inline notice area as the paste notice. |
| Toasts (#41) | not started | Notices are inline editor notices, not toasts. |
| App quit (`⌘Q`, menu Quitter) | native, exits at once | `ExitRequested` is held until the webviews have flushed (decision 6). |

## 3. Decisions

1. **Conflict key `conflict.stale`.** The issue text says `stale_update`; the codebase already returns
   `Conflict { key: "conflict.stale" }` from `ensure_version` (dotted-key convention of #34, used by `ref_value` and
   its tests). One concept, one key: the helper returns `conflict.stale`, and the module docs say so. A row that is gone
   is `NotFound { entity }`, never `Conflict`.
2. **Core helper** `harvey_core::versioned` (new module, re-exported at the crate root):
   `update_if_unmodified(tx, table, id, expected_updated_at, &patch) -> Result<UtcInstant, CoreError>`. It runs inside
   the caller's `Repository::write` (that is the `BEGIN IMMEDIATE`), executes
   `UPDATE <table> SET <patch cols> = ?, updated_at = ?, updated_by = ? WHERE id = ? AND updated_at = ?`, and returns
   the new `updated_at` (`touch(now, expected)`). 0 rows → one `SELECT 1 … WHERE id = ?` decides `NotFound` vs
   `Conflict { "conflict.stale" }`. `Patch` is a small builder of `&'static str` columns (checked `[a-z_]+`) and bound
   values, with `Patch::rich_text(stem, &RichText)` setting `<stem>_json` + `<stem>_text` from `to_columns()` (empty
   → both NULL). The helper does not record `change_log`; the service loads before/after and records, as today.
   `UpdateInput<T> { expected_updated_at, patch: T }` is not imposed: each entity's update input simply carries an
   `expected_updated_at: UtcInstant` field (contract §1).
3. **Precision.** `updated_at` is `UtcInstant` (ms, `YYYY-MM-DDTHH:MM:SS.sssZ`) from `Clock`, bumped by `touch`. Crossing
   IPC it is an opaque string the UI never parses or compares except for equality.
4. **Rebase decision in Rust.** New pure function `harvey_core::richtext::rebase(base, local, latest) -> Rebase` and a
   command `rich_text_rebase({ base, local, latest })`:
   - `same` — `latest` has the same content as `local` (ids and trailing empty paragraphs ignored, as in
     `api-contract.md` §2): our own save landed (e.g. the IPC answer was lost); adopt `latest.updated_at`, nothing to
     save, no notice.
   - `rebased { document, appended }` — `is_append_of(base, latest)` is `Some(blocks)`: `document = local.append(blocks)`,
     `appended` = number of top-level blocks added (0 when only another field of the record changed). With
     `appended == 0` the hook adopts `latest.updated_at` and saves `local` silently: no « rebased » notice, no
     « Conflit résolu » status (nothing was added elsewhere).
   - `reload` — anything else, or the append would exceed the size limits.
   Invalid JSON in any input → `Validation { field: "rich_text", key }` (never content).
5. **Copy of the local version** via a command `rich_text_to_markdown({ document })` (Rust `to_markdown`, so the export
   rules of #49 apply), written to the clipboard with `navigator.clipboard.writeText` from the button's click (user
   gesture). Plain text is Markdown here: the Markdown is readable as text. If the clipboard write fails, the notice
   says so and the local version stays in memory (still copyable).
6. **Flush on quit.** `harvey-app` prevents a user-initiated `ExitRequested` (code `None`, not the settings-window
   guard), emits `QuitRequested { token }` to every webview, and exits when each window called
   `app_quit_ready({ token })` or after **2 s**, whichever comes first. A second `⌘Q` during the wait exits at once.
   `app_quit` (startup error screen) keeps exiting immediately (it passes a code). Windows without editors (settings)
   answer at once. Closing the **main window** (red button, `⌘W`), where the app keeps running on macOS, gets the same
   hold: `CloseRequested` is prevented, `QuitRequested` is emitted to that window, and it is closed on
   `app_quit_ready` or after 2 s. `pagehide` alone is not enough: an async IPC started while the webview is being
   destroyed is not guaranteed to be delivered.
7. **Hook owns the working document.** `useRichTextAutosave` takes the server snapshot (`value`, `baseUpdatedAt`), the
   injected `save` and `fetchLatest` (entity commands), and returns the props to spread on `RichTextEditor`
   (`value`, `onChange`, `onBlur`) plus `status`, `notice`, `flush()`. Rebase and reload replace the working document
   through the hook; the page never has to reconcile. Contract §3.
8. **Save loop.**
   - Debounce **800 ms** after the last change (≤ 1 s, NFR-08). Flush now on: editor blur, unmount (route change or
     record change), `visibilitychange → hidden`, `pagehide`, and `QuitRequested`. A record change flushes the
     *previous* record with the `save` / `fetchLatest` / base it had (each record gets a session that captured them),
     never with the new render's closures. A pending save (dirty, in flight or retrying while `offline`) **outlives
     the component**: the process-wide registry keeps its loop going (same backoff) until it lands or the window
     closes, so navigating away while offline does not drop typed content.
   - At most one save in flight. Changes during a save mark the doc dirty; when the save resolves, a dirty doc is saved
     again at once with the returned `updated_at` (coalescing: one follow-up save, whatever the number of changes).
   - Every save sends the last `updated_at` the server returned (or the snapshot's). There is **no force/overwrite
     path**: no API takes "ignore the version".
   - `Storage` or `Maintenance` → status « Hors ligne — nouvel essai… », retry with the **same** document base and
     version, backoff 1 s, 2 s, 4 s, 8 s, 16 s, then every 30 s, while mounted; a new edit or a flush trigger retries at
     once (still one in flight). A retry that lands on `Conflict` goes through the conflict path like any other save.
   - `Conflict` → `fetchLatest()` → `rich_text_rebase(base, local, latest)`; `base` is the document last confirmed by
     the server. Two guards: (a) **lost answer** — the hook remembers the document of the save whose outcome it never
     learned (`unconfirmed`); on `Conflict` it first calls `rich_text_rebase(base, unconfirmed, latest)`, and on `same`
     our own save landed: `base := unconfirmed`, version := `latest.updated_at`, then the normal flow continues with
     the current working document. Without it, an append-shaped save whose answer was lost would be taken for a remote
     append and merged into a working document that already contains it (duplicated blocks). (b) **typing during the
     resolution** — `fetchLatest` / `rebase` are async: the working document is re-read when their result is applied;
     if it changed meanwhile, the rebase is run again on the fresh `local` (it counts towards the 3-rebase limit) and
     `reload` keeps the *fresh* working document for « Copier ma version ». Keystrokes typed during the awaits are
     never overwritten. `same` → adopt; `rebased` → set the working doc, save it with `latest.updated_at` (counts as a new
     save; at most **3** consecutive rebases, then reload); `reload` → set working doc and version to `latest`, keep the
     local doc for « Copier ma version ».
   - `NotFound` (on save or fetch) → editor read-only, notice « Ce contenu a été supprimé ailleurs. » with « Copier ma
     version ». No further saves.
   - `Validation`, `PermissionDenied`, `Internal` → status « Non enregistré » (no automatic retry; the next edit or flush
     tries again). The working doc is kept.
   - Status texts: « Enregistrement… », « Enregistré », « Hors ligne — nouvel essai… », « Conflit résolu », « Non
     enregistré ». Exact copy, placement and announcements: `ux-brief.md`, then the design.
9. **Never-overwrite invariant**, tested as a property: for every interleaving of local edits, remote appends, remote
   edits, storage failures and lost answers, no save is ever sent with an `expected_updated_at` other than the latest
   one the client observed from the server, and the final stored document always contains every remote change (pure
   appends merged, other changes kept as the reload).
10. **No browser storage**, no content in logs or errors (NFR-02): the hook and the commands log nothing but error kinds
    and keys.

## 4. Out of scope

Wiring into entity pages and their `*_update` commands (#58, #77, …); MCP `append_to_note` (#113); toasts (#41);
an offline queue across restarts (crash loss is bounded by the debounce).

## 5. Tasks (after approval)

| # | Node | Task | Depends on |
| --- | --- | --- | --- |
| 1 | back | Core: `versioned::update_if_unmodified` + `Patch`, `richtext::rebase` + `same_content`, module docs with the integration contract, tests on a temp DB with `FakeClock` (matching / stale / missing row, two writers, ms bump). | — |
| 2 | back | App: `rich_text_rebase`, `rich_text_to_markdown`, `QuitRequested` / `app_quit_ready` exit hold, `UtcInstant` serde/specta as string if missing, bindings regenerated. | 1 |
| 3 | ux | States, copy, placement and a11y of the save status and the conflict / deleted notices (compact and document variants). | — |
| 4 | ui | Hi-fi frames in Harvey.figcraft (light + dark), exported to `design/`. | 3 |
| 5 | front | `useRichTextAutosave`, `SaveStatus`, `AutosaveNotice`, quit/visibility flush wiring, vitest with fake timers + randomised never-overwrite test, ≥ 90 % coverage. | 2, 4 |

## 6. Acceptance (from the issue)

- `update_if_unmodified` and `Conflict { key: "conflict.stale" }` / `NotFound` behaviour in `harvey-core`, tested.
- The hook debounces ≤ 1 s, flushes on blur / navigation / hide / close / quit, coalesces, retries with backoff.
- Pure appends rebased automatically with « Du contenu a été ajouté ailleurs (par exemple par Claude) et a été
  intégré. »; anything else reloads with « Ce contenu a été modifié ailleurs. La dernière version a été chargée. » and
  « Copier ma version ».
- Status indicator in French; integration contract in the module docs (Rust `versioned` module and the hook's TSDoc).
- `test-rust`, `lint-rust`, `test-ui`, `lint-ui` green; coverage ≥ 90 % for `harvey-core` / `harvey-db` and the new UI
  files.
