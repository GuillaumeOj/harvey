# Export all data, JSON and CSV, with iCloud warning (#67)

Spec refs: FR-129, NFR-09, NFR-02, §6.4 (layering), §6.10 (no path from the webview), §10 `export_all(format)`.
Depends on #34 (`harvey-core` skeleton) and #42 (settings window), both merged. The integration branch starts at
`08e3e21`. Companion files: [`api-contract.md`](api-contract.md) (commands, event, errors, file formats) and
[`ux-brief.md`](ux-brief.md).

## Goal

In **Réglages › Sauvegarde**, the user exports every table of the database to one JSON file, or to a folder with one
CSV file per table. The destination is picked in a native macOS panel. Exports are **not encrypted**, so Harvey asks
for an explicit confirmation when the destination is in iCloud Drive or in a synced Desktop / Documents folder.

## Design first

`ux` writes `design/export-ux.md` from `ux-brief.md`, then hands off to `ui`. `ui` builds the frames in the shared
**Harvey.figcraft** on Google Drive (never a repo `.figcraft`) and exports PNGs under `design/`. I check the design,
**you validate it**, and only then does the front task start. The two back tasks do not wait for the design.

## Decisions

### Core: `harvey_core::backup::export`

1. **`ExportService` lives in `crates/harvey-core/src/backup/export/`**, a submodule, so that #62 (running now) can fill
   the rest of `backup/` without conflicts. It accepts the `App` actor only (`PermissionDenied { resource: "export" }`
   for MCP and the widget).
2. **Core never touches the filesystem** (§6.4). It writes through a small `ExportTarget` trait (open a named file, write
   chunks, commit, abort). `harvey-app` implements it on disk; core tests use an in-memory one.
3. **One read transaction** on the reader pool gives the consistent view, not `VACUUM INTO`: no plaintext copy of the
   database in the container, and in WAL mode a reader never blocks writers. The cost: the WAL cannot be fully
   checkpointed while the export runs, which is fine for an operation that lasts seconds.
4. **Every user table, found at run time** with `PRAGMA table_list` (schema `main`, type `table`). It reports virtual and
   shadow tables as such, so FTS tables are excluded whatever their name, which is safer than matching `search_fts*`
   in `sqlite_master`. Names starting with `sqlite_` and the `maintenance` table are excluded too. `change_log` **is**
   exported: it is user data (the history), and hard-deleted entities are already redacted in it.
5. **Raw values**: cents, seconds, basis points, UTC instants, local dates, as stored. Rows are ordered by primary key,
   so two exports of the same data are identical apart from their date.
6. **Streaming**: rows are read and written one by one with bounded memory. Disk writes run off the async workers.
   This does not fit `ctx.read`: `harvey_db::tx` forbids filesystem I/O and channel awaits in the closure, and re-runs it
   on a busy database. The export gets its own **streaming read** in `harvey-db`: one reader connection, one deferred
   transaction, a retry on busy only until the snapshot is taken (before the first byte is written), never after. Any later
   error, a failed disk write included, aborts the export. `read` and `write` keep their rules unchanged.
7. **BLOBs**: `file_link.bookmark` is omitted (a constant list of `(table, column)`; the table arrives with a later
   issue). Any other BLOB is base64. Both are declared in the export's own metadata.
8. **`*_json` columns**: in the JSON export, each is embedded as a JSON value, byte for byte, so nothing is reformatted.
   This covers rich text (`<field>_json` next to `<field>_text`) and also `settings.value_json` and
   `change_log.before_json` / `after_json`. In CSV they stay text. Since one bad value would break the whole file, a test
   on the migrated schema requires a `JSON_VALID` check on every `*_json` column, present and future.
9. **CSV dialect**: comma, CRLF, UTF-8 with BOM, RFC 4180 quoting. `NULL` is an empty field and an empty string is `""`,
   so the two stay distinct. Values are never altered, not even those starting with `=`, `+`, `-` or `@`, which a
   spreadsheet may read as formulas: the export must be lossless, and `docs/export-format.md` says so.
10. **No new crate in `Cargo.lock`.** CSV and the JSON envelope are written by hand over `serde_json`. `base64`
    (0.22.1, already in core through sqlx), `futures-util` and `objc2-app-kit` become direct dependencies at a version
    already locked.

### App: `crates/harvey-app/src/export/`

11. **Native panels in Rust** with `objc2-app-kit`: a save panel for JSON (default name `Harvey-export-YYYYMMDD-HHMMSS.json`,
    local time), a folder panel for CSV (Harvey creates `Harvey-export-YYYYMMDD-HHMMSS/` in the picked folder). Both open
    as sheets of the settings window. No `tauri-plugin-dialog`: `architecture.md` bans Tauri plugins. The `unsafe` code
    stays in one macOS module, behind a `DestinationPicker` trait.
12. **Destination check**, pure logic over a probe trait (home folder, "is this item ubiquitous"), on the resolved path
    (symlinks followed), in this order:
    1. at or under `~/Library/Mobile Documents` → `icloud`;
    2. at or under `~/Desktop` or `~/Documents` when that folder is itself ubiquitous → `synced_folder`;
    3. the picked folder is ubiquitous (`NSURLIsUbiquitousItemKey`) → `icloud`;
    4. otherwise no warning. A probe that fails to answer for a folder at or under Desktop or Documents counts as synced:
       when in doubt, Harvey warns.
13. **Two-step command.** `export_all(format, confirm)`. With `confirm: false` it opens the panel, then either exports or
    returns `needs_confirmation`. The picked destination stays in Rust memory. `confirm: true` exports to that destination
    without a new panel. No path crosses IPC in either direction.
14. **Partial files.** Output goes to `<name>.partial` next to the final name (mode 0600, folder 0700), then is renamed. On
    an error the partial is deleted, and so it is when the user quits during an export. After a crash it stays, with a visible name,
    and is never mistaken for a full export. A file is replaced only if the panel asked about it; one that appeared since
    is kept, and the export takes `-2`, `-3`….
15. **One export at a time.** A second call answers `conflict { export.in_progress }`. An export is refused while the
    database is in maintenance.
16. **« Afficher dans le Finder »** is a second command, `export_reveal`, which selects the last export of this session.
17. **Progress**: an `export_progress` event (rows done / total), sent to the settings window only. Its first occurrence
    also tells the UI that the panel is closed and the export has started.
18. **Capability**: `export_all` and `export_reveal` are granted in `capabilities/settings.json` only.
19. **Fakes** for Linux and `fake-platform`: picker and probe driven by environment variables, like the FileVault fake.
20. **Logs**: table and row counts, durations, error kinds. Never a path, a file name or a value.

### UI

21. `ui/src/settings/sections/Backup.tsx` replaces the placeholder of the `backup` section and stays a shell.
    The export block lives in `ui/src/settings/backup/`, so #66 can add its content around it.
22. The block: format choice (JSON by default, kept while the window is open, not persisted), the "not encrypted"
    explanation, « Exporter… », then progress, done and error states in place. The confirmation has three
    buttons, so it is built on the kit's `alert-dialog` primitive. Exact layout and copy: `design/export-ux.md`.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | ux | Export UX spec (`design/export-ux.md`) | — |
| 2 | ui | Hi-fi frames in Harvey.figcraft, exports, token map and contrast table | 1 |
| 3 | back | Core `ExportService`: tables, JSON, CSV, manifest, `docs/export-format.md` (plan first) | — |
| 4 | back | App: panels, destination check, disk target, commands, event, bindings | 3 |
| 5 | front | Sauvegarde section, export block, confirmation flow, catalog | 2, 4 (design validated by you first) |

Ownership: `back` owns `crates/**`, `docs/**`, `Cargo.*` and the generated `ui/src/bindings.ts`; `front` owns the rest of
`ui/**`; `ux` and `ui` write only under this folder's `design/`. One exception: `ui` registers the new design page in
`docs/design-file.md` and `scripts/check-design-file{,.test}.ts`.

Running in parallel: #62 (`harvey-backup`, `core/backup/`) and #47 (commands list, `settings.json`, settings UI). I bring
`main` in before the PR and have the result re-tested.

## Acceptance criteria

- The design is produced in Harvey.figcraft and validated before task 5 starts.
- `export_all` exports every user table, in both formats, as described in `api-contract.md` and `docs/export-format.md`.
- The destination is always picked natively. iCloud Drive and synced Desktop / Documents need « Exporter quand même ».
- Bookmarks omitted, other BLOBs base64, rich text as JSON and text.
- Commands typed and granted in exactly one capability; no data, path or file name in logs, errors or IPC.
- A failed export leaves no file behind, and an existing file is replaced only once the new one is complete.

## Tests

- **Core** (seeded temp DB, in-memory target): JSON and CSV parse back to the same row counts and values; a table added
  by a test migration appears by itself; FTS, `sqlite_*` and `maintenance` do not; quoting (newlines, quotes, `;`, `,`,
  accents, `NULL` against empty); BLOB and bookmark rules; a writer that commits in the middle of an export does not
  change it and is not blocked; a busy database is retried before the first write only, and a failed write aborts without a
  re-run; every `*_json` column has its `JSON_VALID` check; non-app actors refused.
- **App**: destination check with a fake probe (each rule, Desktop itself, symlink, probe failure); confirm flow with fakes (cancelled,
  needs confirmation, confirm without a pending destination, export in progress, maintenance); disk target (rename,
  cleanup on error, permissions, name collision); capability test on the real files; logs carry no path.
- **UI** (Vitest, IPC mocked): both formats, cancelled panel, both warnings, confirm and cancel, progress, done and
  reveal, every error key, maintenance.
- Coverage: core and UI ≥ 90 %, `harvey-app` ≥ 70 %. CI green.
- **By hand on a Mac** (the panels and the iCloud probe cannot run in CI): both panels, iCloud Drive, Desktop with sync
  on and off, a USB disk, reveal in Finder, the macOS folder-access prompt. The list goes in the PR.

## Out of scope

- Per-person GDPR export, import, encryption of the export, cancelling a running export.
- Backup status, schedule, folder and restore UI (#66).
- **Other cloud folders** (Dropbox, OneDrive, Google Drive): FR-129 names only iCloud Drive and synced Desktop /
  Documents. Warning for `~/Library/CloudStorage` too would be one more rule in decision 12. Not planned unless you ask
  for it at approval.
