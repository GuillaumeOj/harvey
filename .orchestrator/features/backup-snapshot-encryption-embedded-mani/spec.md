# Backup snapshot, encryption, embedded manifest, Keychain KeyStore and recovery key (#62)

Spec refs: FR-131, FR-132, FR-135, FR-136 (open side only), FR-139 (live integrity status), FR-142, §6.4, §6.5, §6.8,
§6.9.3, §6.10, NFR-02, §10. Cryptography, file layout, manifest, Keychain item and recovery key follow **ADR-007**
(`docs/adr/007-backup-encryption.md`). The issue text predates it: where they differ, this spec says which one wins.

## Goal

Harvey.app can turn the live database into one encrypted, self-describing file, and open and verify such a file. The
key is in the macOS Keychain and the user can save it as a recovery key. #63 (destination, schedule), #64 (local
safety copies), #65 (restore) and #66 (screens) build on this API.

**No screen in this issue**, so no design work and no task for `ux`, `ui` or `front`. The recovery-key screens are
#66, which is `needs-design`. The only change under `ui/` is the generated `bindings.ts`.

## Where the issue and the code disagree

| Issue text | Decision |
| --- | --- |
| Keychain service `com.fusily.harvey.backup` (ADR-007: `com.fusily.harvey.backup-key`) | **`com.harvey.backup-key`**, dev **`com.harvey.dev.backup-key`**: the app identifier is now `com.harvey[.dev]`. Built from `Channel::suffix()`. ADR-007 is corrected. This name cannot change after the first release without moving keys. |
| `KeyStore` trait in `harvey-core` | In **`harvey-backup`**, re-exported by `harvey_core::backup`. `harvey-core` depends on `harvey-backup`, so the reverse would be a cycle; `docs/architecture.md` already says so. |
| `get/put/has_backup_key` | ADR-007's `load(key_id)`, `store(key)`, `list()`, `delete(key_id)`: one item per key id, so rotation stays possible. |
| "accessible after first unlock, this device only" | Login keychain, `kSecAttrSynchronizable = false`. That accessibility class exists only in the data-protection keychain, which needs a provisioning profile (ADR-007). |
| manifest `sha256` | ADR-007's `db_sha256`, the hash of the plaintext snapshot. FR-132 in `docs/SPEC.md` is already corrected. |
| manifest `last_change_log_id` (absent from ADR-007) | Added as an optional field; no `format_version` bump (ADR-007 allows new fields). ADR schema updated. |
| `open_backup(bytes, key)` | Takes a reader: memory stays flat whatever the size. |

## Decisions

### Who links this code

1. `harvey-core` gets a feature **`backup`** and `harvey-backup` becomes an optional dependency behind it. Only
   `harvey-app` enables it (same pattern as `migrate`). `harvey-mcp`, `harvey-ffi` and `harvey-bench` then contain
   neither `age` (62 crates) nor the Keychain code. A `cargo tree` test checks that their graphs contain none of
   `harvey-backup`, `age`, `objc2-security`, and that `harvey-app`'s does.
2. The ADR-007 spike example is deleted with its unused dependencies (`aes-gcm`, …), its coverage exclusion in
   `ci.yml` and its mentions in `docs/ci.md`. `age`, `age-core`, `tar`, `sha2`, `zeroize` become normal dependencies,
   same exact pins. ADR-007's evidence files stay.

### Snapshot (`harvey-backup::snapshot`)

3. Temp directory: **`<data dir>/tmp/`** (`DataDir::tmp_dir()`, `0700`), always inside the local container. Files are
   created empty with `0600` before SQLite or Harvey writes to them (`VACUUM INTO` accepts an existing empty file).
   SQLite's own temporary storage is kept in memory on that connection, so no plaintext lands in `$TMPDIR`.
4. Steps, on a dedicated connection that never holds the writer: `integrity_check` on the live database →
   `VACUUM INTO` → `integrity_check` on the copy → record counts, `user_version` and `max(change_log.id)`, all read
   from the copy.
   - A bad **copy**, or a `VACUUM` that hits corruption → `IntegrityFailed`, no backup.
   - A bad **live** database with a good copy → the backup is still made and carries `live_db: Failed`. That copy may
     be the best one left; the banner and the pruning freeze (FR-139) are #63/#64/#66.
5. Record counts: tables of `PRAGMA table_list` with type `table`, without `sqlite_*`. Virtual and shadow (FTS)
   tables are left out.
6. A snapshot above the ustar limit (8 GiB − 1) → `TooLarge`.
7. **Cleanup**: every temp file is owned by a guard that deletes it when dropped (success, error, cancellation). At
   startup, after the app lock and before migrations, Harvey.app empties `tmp/` (crash leftovers). A cleanup failure
   is logged by kind and does not stop startup.

### Archive and encryption (`archive`, `crypto`)

8. Exactly ADR-007: ustar with `manifest.json` then `harvey.sqlite`; age v1 with the X25519 and `harvey-v1` stanzas;
   the snapshot is hashed again while archived, and a different digest fails the backup.
9. Opening: refuse a `format_version` above 1 (stanza, then manifest), check the entries and their order, stream the
   database to a `0600` temp file while hashing, **read the stream to its end**, compare `db_sha256`. Only then does
   the caller get a `VerifiedSnapshot`. Any failure deletes the temp file.
10. Which key opens a file: the key the caller gives (a recovery key), else the stored key named in the stanza, else
    every stored key.
11. `BackupError` carries fixed kinds only, never a path, a value or a library message:

    | Kind | When | `CoreError` |
    | --- | --- | --- |
    | `IntegrityFailed` | decision 4 | `Validation { backup, backup.integrity_failed }` |
    | `TooLarge` | decision 6 | `Validation { backup, backup.too_large }` |
    | `DecryptFailed(NoMatchingKey)` | wrong key, or damaged key stanza (age cannot tell them apart) | `Validation { backup, backup.wrong_key_or_damaged }` |
    | `DecryptFailed(Damaged)` | tampered header or payload, truncation, wrong archive layout | `Validation { backup, backup.damaged }` |
    | `ChecksumMismatch` | `db_sha256` differs | `Validation { backup, backup.damaged }` |
    | `UnsupportedFormat` | newer `format_version` | `SchemaMismatch` |
    | `RecoveryKeyInvalid` | typed key: prefix, length, alphabet or checksum | `Validation { recovery_key, backup.recovery_key_invalid }` |
    | `KeyMissing`, `KeyAccessDenied` | decision 13 | `PermissionDenied { backup_key }` (what #65 expects) |
    | `Io`, `Database` | disk, SQLite | `Storage`, or the existing `DbError` mapping |

    No new `AppError` variant, so §10 is unchanged there. The French messages come with their screens (#65, #66).

### Key and recovery key

12. **`BackupKey`** is the age X25519 identity: redacting `Debug`, no `Display`, no serde, zeroised on drop. Its key
    id is ADR-007's 16 hex characters.
13. **`ensure_key()`**, single-flight. It never replaces a key silently:
    - an active key id is set and its item exists → that key;
    - no active id, exactly one stored item (`local.json` was lost) → adopt it;
    - no active id, no item → generate, store, set active;
    - an active id whose item is missing, or several items and no active id → `KeyMissing`: the user must enter the
      recovery key. The "start over with a new key" action belongs to #66;
    - Keychain prompt denied, or keychain locked → `KeyAccessDenied`, **never** treated as missing.
14. Settings, both `Device` and `Internal` (`local.json`; never in the database, never writable by the webview):
    `backup.key_ref` (active key id) and `backup.recovery_key_saved_at`. The second is per Mac because the key is: a
    restored database must not claim that this Mac's key was saved. Changing the active key clears it, before the new
    id is written.
15. **Recovery key** = the identity, with ADR-007's display grouping, re-entry rules and age identity file.
    `parse_recovery_key(text)` gives a key usable to open a file **without** storing it. `import_recovery_key(text)`
    also stores it, makes it active and marks it saved (the user has just proved they hold it). Older keys stay in
    the Keychain, for older files.
16. **Shown on screen once** (ADR-007), enforced in Rust: after the user confirmed, `display` is refused and only the
    file export remains.

### Commands (`capabilities/settings.json`; details in `api-contract.md`)

17. `backup_recovery_key_export(mode)`, `mode` = `display` | `file`. `file` opens a native save panel from Rust
    (`NSSavePanel`, no Tauri plugin), default name `Harvey-cle-de-recuperation.txt`, and writes the file `0600`
    through a temp file and a rename. The path is neither returned nor logged. Both modes call `ensure_key()`.
18. `backup_recovery_key_confirm_saved()`: a **new command**, added to §10. The issue wants the date recorded "when
    the user confirms", which comes after the export and is a separate call.
19. The displayed key does cross IPC to the settings webview, where Rust cannot zeroise it. This is inherent to
    showing it. It is never in an event, a log, an error or a setting.
20. The onboarding step (main window) needs the `main__…` wrappers: #66 adds them with its screen.

### `BackupService` (`harvey_core::backup`)

21. It takes the `Db` per call and never holds one, so it works before migrations. API: `ensure_key`,
    `recovery_key_text`, `recovery_key_file`, `recovery_key_saved_at`, `confirm_recovery_key_saved`,
    `parse_recovery_key`, `import_recovery_key`, `snapshot_encrypted(&Db) -> EncryptedBackup`,
    `open_backup(reader, key?) -> VerifiedSnapshot`, `clean_temp_files`.
    - `EncryptedBackup`: a `0600` temp file in the container, deleted on drop, with its size, SHA-256, key id,
      manifest and `live_db` status. #63 copies it to the destination and logs the SHA-256.
    - `VerifiedSnapshot`: a plaintext `0600` temp file, deleted on drop, with its manifest. `integrity_check` and the
      schema rules on it are #65.
    - Blocking work (Keychain, encryption) runs off the async runtime.
22. **Pre-migration hook (#32)**: `snapshot_encrypted` works on a database at any older version, and a test runs it
    from a real `MigrationHooks` inside the runner. **It is not wired into startup here**: #64 owns where these copies
    go, their retention, and whether a refused Keychain blocks an update. Startup keeps `NoopHooks`.
23. Only `Source::App` may call the service; any other actor gets `PermissionDenied`.

## Tests

- **Linux and macOS, fake store**: round trip (row counts and content hashes identical); ADR-007's committed vectors
  (`tests/fixtures/backup-v1/`) with all its tamper, truncation and wrong-key variants; corrupted plaintext caught by
  `db_sha256`; a corrupted page in the copy and in the live file; FTS tables left out; recovery-key typos, spacing,
  case, pasted file; every branch of decision 13, including two simultaneous calls; no temp file left after success,
  error, cancellation, simulated crash; modes `0600`/`0700`; a writer that is not blocked during a snapshot.
- **No leak**: key text, recovery key, row contents and paths appear in no `Debug`, `Display`, error or captured log.
- **Keychain** (macOS, `#[ignore]`, throwaway service name): store, load, list, delete, duplicate, missing. The agent
  sandbox blocks the keychain, so **you run it once**.
- Capability, bindings and dependency guards updated. Coverage: `harvey-backup` and `harvey-core` ≥ 90 %,
  `harvey-app` ≥ 70 %.

## Tasks (all `back`, in this order)

| # | Task | Depends on | Model |
| --- | --- | --- | --- |
| 1 | `harvey-backup` core: temp files, snapshot, archive, crypto, key and recovery key, `KeyStore` trait and fake, test vectors; spike deleted | — | opus |
| 2 | macOS Keychain store, its ignored test and the runbook | 1 | opus |
| 3 | `harvey-core`: feature `backup`, settings, `BackupService`, error mapping, hook test, `cargo tree` guards | 1 | opus |
| 4 | `harvey-app`: commands, save panel, startup cleanup and wiring, capability, bindings; SPEC §10, ADR-007 and docs | 2, 3 | default |

They run in sequence because each uses the previous one's API; there is no parallel work to gain.

## What you will have to do

1. **Keychain check** (ADR-007 "TO VERIFY" 1–3), before the PR: one test command and two `security` commands in your
   terminal, about the prompt shown to another program. Check 4 (an update signed with the same identity) waits for
   #117.
2. **Advisory ignores**: RUSTSEC-2026-0620 and RUSTSEC-2026-0173 say "tracked in #62" and expire 2027-02-28. This PR
   closes #62, so they need another issue number. `deny.toml` and `osv-scanner.toml` are yours to edit; the PR will
   say so.
3. Optional: decrypt the test vector with `age` or `rage` (the command will be in the fixtures' README).

## Out of scope

Destination, file coordination, scheduler, backup log, `backup_status` (#63); retention, local safety copies and
wiring the hook (#64); restore (#65); every screen and French message, the `main__` wrappers, a "new key" action
(#66); key rotation.
