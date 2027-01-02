# Architecture (Rust workspace)

See `SPEC.md` §6.3, §6.4, §12.1 and §12.2 for the rationale.

## Crates

| Crate | Kind | Responsibility |
| --- | --- | --- |
| `harvey-db` | lib | Connection factory, migrations, SQL repositories, ids and clock primitives (`Id`, `Clock`). |
| `harvey-core` | lib | Domain model, services, business rules. No Tauri, no EventKit, no direct filesystem. Owns `FileResolver` and the `Repository` unit-of-work trait. |
| `harvey-calendar` | lib | `CalendarProvider` trait, EventKit actor (macOS) and a fake. |
| `harvey-backup` | lib | Snapshot, encryption, retention, restore. Owns `KeyStore` (Keychain on macOS, and a fake). |
| `harvey-ffi` | lib + staticlib | UniFFI surface for the widget (timer only). |
| `harvey-swift-bridge` | lib | swift-rs bridge for the app (SMAppService; WidgetCenter later). Swift package in `swift/`. Only `harvey-app` may depend on it. |
| `harvey-mcp` | bin | MCP server over stdio. `main` writes nothing but protocol messages to stdout. |
| `harvey-bench` | bin | Dataset seeder and performance harness. |
| `harvey-app` | bin + lib | Tauri 2 shell: windows, typed commands, capabilities, §6.10 hardening. Thin adapters over `harvey-core`. |

The database (location, connection factory, write rule) is described in [`database.md`](database.md).

## Dependency direction

```text
harvey-app ─┬─> harvey-core ─┬─> harvey-calendar ─> harvey-db
harvey-mcp ─┤                ├─> harvey-backup   ─> harvey-db
harvey-ffi ─┤                └─> harvey-db
harvey-bench┘
harvey-app ───> harvey-swift-bridge   (no workspace deps; used by harvey-app only)
```

`harvey-core` reaches `harvey-backup` through its feature `backup` only, which only `harvey-app` enables: the graphs of
`harvey-mcp`, `harvey-ffi` and `harvey-bench` contain neither the encryption nor the Keychain code
(`crates/harvey-core/tests/dependency_guard.rs`). The features `migrate` and `restore`
(harvey-db) follow the same rule, and `rusqlite` comes with `restore` alone.

Dependencies are declared once in `[workspace.dependencies]` and used with `{ workspace = true }`.
Traits live in the crate that owns the capability (`CalendarProvider` in calendar, `KeyStore` in backup,
`FileResolver` and `Repository` in core). Third-party dependencies are pinned exactly (`=x.y.z`).

## `fake-platform` convention

Every crate declares a `fake-platform` feature, so `cargo … --workspace --features fake-platform` works
everywhere. Crates with macOS-only code (`harvey-app`, `harvey-calendar`, `harvey-backup`, `harvey-swift-bridge`) use:

```rust
#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
mod eventkit; // real implementation
#[cfg(any(not(target_os = "macos"), feature = "fake-platform"))]
mod fake; // fake implementation
```

macOS code is gated by `target_os`, never by the feature alone, so `--all-features` on Linux pulls
none of it. Other crates forward the feature to their workspace dependencies.
`harvey-backup` also has `test-util` (dev-dependencies only), which adds the fake next to the real implementation. Linux CI builds with the fakes.

`harvey-swift-bridge/build.rs` follows the same condition: only the real macOS build runs `swift build` (through
`swift-rs`) and links the package under `swift/`. Linux and `fake-platform` builds never invoke Swift. The C ABI
(`@_cdecl`) carries integers and one function pointer, so the package has no dependency; it targets `swift-tools-version: 6.0` because CI
builds it on `macos-15` (Swift 6.1).

`unsafe_code` is `deny` workspace-wide; FFI crates opt out with a crate-level `#![allow(unsafe_code)]` and a reason,
`harvey-backup` only in its Keychain module, whose real calls are checked by hand ([`keychain-check.md`](keychain-check.md)),
and call by call where it asks the file system or Foundation something (`sys.rs`, `destination/macos`). The tests of
`destination/macos` that coordinate files need the system's `filecoordinationd`, which an agent sandbox hides.

## Commands

Always pass `--locked`.

```sh
cargo build  --workspace --locked [--features fake-platform]
cargo test   --workspace --locked [--features fake-platform]
cargo clippy --workspace --all-targets [--all-features] --locked -- -D warnings
scripts/fmt.sh [--check] [files…]   # rustfmt from the nightly pinned in rustfmt-nightly.toolchain
```

The stable toolchain is pinned in `rust-toolchain.toml`; the nightly is used only by rustfmt.

## `harvey-core`

Spec refs: §6.4, §7.1, §10, §11, FR-08, FR-43, FR-165, NFR-02. Every service lives here; `harvey-app`, `harvey-mcp`
and `harvey-ffi` are thin adapters over it.

### Module map

| Module | Holds | Owner |
| --- | --- | --- |
| `actor` | `Source` (`app`, `mcp`, `widget`), `Actor` (source + user) | #34 |
| `ctx` | `Ctx`: database, clock, actor | #34 |
| `repo` | `Repository`, `WriteTx`, `Change`, `Action`, `touch`, `ensure_version`, `redact_change_log` | #34 |
| `error` | `CoreError`, `From<DbError>`, `From<sqlx::Error>` | #34 |
| `units` | `Cents`, `Seconds`, `RateCents`, `Milli`, `BasisPoints`, `round_half_up` | #34 |
| `privacy`, `telemetry` | `Redacted<T>`, `redacted_debug!`, `telemetry::init`, `install_panic_hook` | #34 |
| `fold` | `fold` (search and name-sort text), `phone_key`, `phone_query` | #54 |
| `identifiers` | SIREN, SIRET and VAT number rules, shared by the firm profile and companies | #55 |
| `linked_data` | `LINKED_DATA`: the foreign keys that refuse a person's, company's or client's hard delete | #54 |
| `contacts`, `reference`, `matters`, `numbering`, `richtext`, `notes`, `files`, `time` | domain services | SPEC §3.1–§3.8 |
| `backup` (feature `backup`) | `BackupService`: this Mac's backup key, recovery key, encrypted backups; `BackupRunner`: backups to the chosen folder, when they are due, their status and list, the deletion of the old ones, the local copies; `PreMigrationCopy`: the copy before a migration | #62, #63, #64 |
| `backup::restore` (feature `backup`) | `RestoreService`, `RestoreHook`, `RestoreImpactProvider` | #65 |
| `billing`, `calendar`, `dashboard`, `search`, `settings`, `mcp_policy` | domain services | SPEC §3.10–§3.15, §4 |

A domain module is empty until its feature issue. `time` is time tracking; the clock is `harvey_db::time`,
re-exported at the crate root with `Id`, `EntityId`, `UserId`, `SEEDED_USER_ID`, `UtcInstant`, `LocalDate`, `Clock`,
`SystemClock`, `FakeClock` (feature `test-util`) and `Db`.

Per-entity SQL goes in `harvey_db::repos::<entity>`: functions taking `&mut SqliteConnection`, added by the feature
issue that introduces the table. Services call them inside `ctx.read` / `ctx.write`.

### Restore hooks

A feature takes part in a [restore](database.md#restore) by adding its line to `registry()` in
`crates/harvey-app/src/restore.rs`, which builds the `RestoreRegistry` at startup. There are three hooks:

- `SeedLists`: its `after_restore` seeds the reference lists that an older backup does not have, as a start does;
- `KeepRetention` (#64, in `harvey-core`): its `before_copy` gives the prepared copy the live rows of the three
  [retention settings](database.md#settings);
- `NumberingCounters` (#69, in `harvey-core`): keeps the [numbering counters](database.md#high-water-marks) going up.
  Its `before_copy` copies the schemes that the backup lacks.

```rust
fn registry() -> RestoreRegistry {
    let mut registry = RestoreRegistry::default();
    registry.register_hook(Arc::new(SeedLists));
    registry.register_hook(Arc::new(KeepRetention));
    registry.register_hook(Arc::new(NumberingCounters));       // a RestoreHook
    registry.register_impact(Arc::new(InvoicesAfterBackup));   // a RestoreImpactProvider
    registry
}
```

| Issue | Registers | To |
| --- | --- | --- |
| #99 | a hook: `before_copy`; an impact provider (`NumberingCounters` already covers the invoice counters) | keep the invoices to enter again, and list them in the preview |
| #108 | a hook: `after_restore`; an impact provider | reconcile the calendar, and list its items in the preview |

Hooks run in registration order. The e2e test build registers one more, last: `E2eCounter`, a fake counter in the
`settings` row `e2e.counter`, so that [the end-to-end restore](testing-e2e.md) has a number to protect. Never in a
release.

- `RestoreHook`: `before_copy`, `live_counters` and `raise_counters` run under the maintenance lock, on a read-only live
  connection and inside one transaction of the prepared copy. Local work only, seconds at most; an error stops the
  restore. `raise_counters` sets each counter to `max(mark, restored value)`, never to the mark blindly. A retry runs
  them again on the same prepared copy, which keeps what an earlier try committed if only the final copy failed: what
  they write there must stand a second run (no plain `INSERT` of rows that may already be there).
  `after_restore` runs once the user has the answer, for 5 minutes at most, and may never run (a quit).
- `RestoreImpactProvider`: compares the live database with the prepared copy (both read-only) and returns the typed
  warnings of the preview.
- `RestoreHost` is the app's own part of a commit, not a feature's: see [Restore](#restore).

A new numbering counter needs a hook: a mark key (`[a-z0-9_.:/-]+`, ids and periods), its live value, and how to raise it.

### `Ctx`, `Repository`, `WriteTx`

A service holds a `Ctx` (`Arc<Db>`, `Arc<dyn Clock>`, `Actor`; cheap to clone; `ctx.with_actor(actor)` for another
source) and runs every statement inside `ctx.read` or `ctx.write`:

```rust
pub async fn rename(ctx: &Ctx, id: MatterId, title: &str, expected: UtcInstant) -> Result<Matter, CoreError> {
    ctx.write(|tx| Box::pin(async move {
        let before = repos::matter::get(tx.conn(), id).await?.ok_or(CoreError::NotFound { entity: "matter" })?;
        ensure_version(before.updated_at, expected)?;
        let updated_at = tx.touch(before.updated_at);
        repos::matter::set_title(tx.conn(), id, title, updated_at, tx.actor().user_id).await?;
        let after = repos::matter::get(tx.conn(), id).await?.ok_or(CoreError::Internal)?;
        tx.record(Change::update("matter", id, before.to_json(), after.to_json()).rich_text(&["summary"]))
            .await?;
        Ok(after)
    }))
    .await
}
```

The closure returns `Box::pin(async move { … })` (a `TxFuture`). It may borrow the caller's data (`title` above),
and the futures of `ctx.read` / `ctx.write` are `Send`: a service call runs in a Tauri command, an rmcp handler or
`tokio::spawn`. Because the closure can run more than once, `async move` must not move out of what it captures:
capture references (`let key = &key;`) or `Copy` values, and clone inside the block.

`ctx.write` runs the closure inside `harvey_db::write`: `BEGIN IMMEDIATE`, commit, and the bounded retry on a busy
database. `WriteTx` gives `conn()`, `now()` (read from the clock once per attempt), `actor()`, `touch(prev)` and
`record(change)`. `CoreError` converts from `sqlx::Error` and `DbError`, so `?` works on queries, and implements
`harvey_db::TxError`, so `harvey_db` retries on `Storage` and returns any other error unchanged. Look rows up
with `fetch_optional` and `ok_or(CoreError::NotFound { entity })`: a bare `fetch_one` miss is `NotFound { entity: "row" }`.

Each attempt first reads `maintenance.state` inside its transaction: unless it is `idle`, the closure does not run and
the call answers `Maintenance`. This covers a caller that checked before a migration or a restore started (see
[`database.md`](database.md#client-manageddb-no-feature-gate)). Never write domain data through `harvey_db::write`,
which has no such check.

### Mutation rules

- **One `write` = the data change + its `change_log` rows.** `record` inserts the row in the same transaction, with
  `source` and `user_id` from the actor and `at = tx.now()`. Both commit or neither does.
- A closure that returns `Ok` without calling `record` is a bug: it panics in debug builds and tests, and is logged
  (without entity data) in release, where the transaction still commits.
- **No external I/O inside the closure** (EventKit, files, network, channels, user prompts). It may run more than
  once: on `BUSY` at `BEGIN`, at `COMMIT`, or a `CoreError::Storage` returned from inside, the whole closure re-runs
  with a fresh `WriteTx`. Any other `CoreError` rolls back and comes back unchanged.
- **`updated_at` comes from `tx.touch(prev)`** = `max(tx.now(), prev + 1 ms)`: strictly increasing even when two
  updates land in the same millisecond. `change_log.at` stays `tx.now()`.
- **Optimistic concurrency (FR-43)**: an update takes the `updated_at` the caller read and calls
  `ensure_version(current, expected)` before writing; a mismatch is `Conflict { key: "conflict.stale" }`.
- `entity_id` is an `EntityKey`: an `Id` or `EntityId<T>` (`Change::update("matter", id, …)`), or a text key
  `[a-z0-9_.]+` for rows without an id, such as a setting (`EntityKey::text("invoice.default_rate")?`).
- `entity` and `action` are `[a-z_]+` (`Action::CREATE`, `UPDATE`, `ARCHIVE`, `RESTORE`, `DELETE`, or
  `Action::custom("convert")`); `before` / `after` are JSON objects or nothing. `record` refuses anything else.

### Before/after policy

| Change | `before` | `after` |
| --- | --- | --- |
| `Change::create` | `null` | every column |
| `Change::update` | changed columns + `id` | changed columns + `id` |
| `Change::delete` (soft) | every column | `null` |
| `Change::hard_delete` (FR-08) | `null` | `null` |

`Change::update` takes the whole rows and computes the diff. `with_action` reuses a shape for `archive`, `restore` or
a custom action.

Rich text (`<field>_json` + derived `<field>_text`): the change declares its stems with `.rich_text(&["note"])`, since
other `*_json` columns (`value_json`, `snapshot_json`) are not rich text. `record` then applies the source policy:

- `source = mcp`: both columns logged in full (FR-165 undo needs the document);
- `source = app | widget`: `"<field>_json": {"changed": true}` (or `null` when there is no document) and no
  `<field>_text`. The row is always written; only the body is left out. No coalescing of consecutive updates.

**Known risk**: the policy only applies to the stems a change declares. Services must call `.rich_text(..)` for every
`<field>_json`; app/widget otherwise log full documents. Review every entity task for it.

Hard delete (FR-08): delete the row, `redact_change_log(tx, entity, id)` (nulls `before_json` / `after_json` of that
`(entity, id)` only, keeps who, what and when, returns the row count), then `record(Change::hard_delete(entity, id))`.

### Error model

`CoreError` (`#[non_exhaustive]`) carries entity names, field names and message keys only: `NotFound { entity }`,
`Validation { field, key }`, `Conflict { key }`, `PermissionDenied { resource }`, `CalendarUnavailable`,
`Maintenance`, `SchemaMismatch`, `Storage`, `Internal`. From `DbError`:

| `DbError` | `CoreError` |
| --- | --- |
| `Busy`, `Io`, SQLite `BUSY` / `LOCKED` | `Storage` |
| `Maintenance` | `Maintenance` |
| `SchemaMismatch`, `NotInitialised` | `SchemaMismatch` |
| UNIQUE / PRIMARY KEY on `t.c` | `Conflict { key: "conflict.unique.t.c" }` |
| NOT NULL on `t.c` | `Validation { field: "t.c", key: "validation.required" }` |
| CHECK named `n` | `Validation { field: "n", key: "validation.check" }` |
| FOREIGN KEY | `Validation { field: "foreign_key", key: "validation.reference_missing" }` |
| `RowNotFound` (a `fetch_one` miss) | `NotFound { entity: "row" }`, a fallback: prefer `fetch_optional` |
| anything else | `Internal`, logged by kind and code |

A constraint without a usable name gives the generic key (`conflict.unique`, field `unknown`). The values that
violated a constraint never reach the error. `CoreError → AppError` lives in `harvey-app` (#36).

### Units

Amounts and durations are integers: `Cents`, `Seconds`, `RateCents` (per hour), `Milli`, `BasisPoints`. They are
transparent in serde, sqlx and TypeScript (`number`), with `checked_add` / `checked_sub` returning
`Validation { field: "amount", key: "amount.overflow" }`. No money formatting in Rust: the UI does it.
`round_half_up(numerator, denominator)` rounds half away from zero; it is the only division for money
(`round_half_up(rounded_s × rate_cents, 3600)`, FR-73).

### Privacy and logging (NFR-02)

- A domain struct holding personal data never derives `Debug`: it uses `redacted_debug!(Type, id)` (prints
  `Type { id: … }`) or wraps fields in `Redacted<T>` (prints `[redacted]`, stores the value unchanged).
- Logs carry entity names, ids, counts and error kinds or keys only: never field values, rich text, search queries,
  file names or paths.
- `telemetry::init(target)` logs to stderr only (stdout is the MCP channel), level from `HARVEY_LOG` (default
  `info`) for Harvey's crates, `warn` at most for the others (rmcp logs whole requests at `debug`), no file sink. `telemetry::install_panic_hook()` logs where a panic happened and the thread name, never the
  payload. Both are the first lines of `main` in `harvey-mcp` and `harvey-bench`.

### Hard delete and mentions

A mention chip stores a label snapshot (`@label` in the plain text, FTS and MCP). Chips show the entity's current
label, resolved at display time through `mention_resolve` (`richtext::MentionRegistry`, one `MentionSource` per
entity type). When an entity is **hard-deleted** (FR-08) its label must not survive in other documents:

- **The hook**: `RichText::redact_mention(MentionTarget) -> bool` replaces the `label` of every mention of that
  target with `DELETED_MENTION_LABEL` (« élément supprimé »), derives the plain text again and returns whether
  anything changed.
- **Who calls it**: the hard-delete implementation of each entity (persons since #54, companies since #55; matters have none), on every
  rich-text column that mentions the entity. `richtext::redact_mentions(tx, target)` does it: it scans every column of
  `richtext::RICH_TEXT_COLUMNS`, rewrites the documents that mention the target, moves their `updated_at` and logs an
  `update` on each.
- **New columns**: a migration that adds a rich-text field appends it to `RICH_TEXT_COLUMNS`; one that adds a foreign
  key to `person`, `company` or `client` appends it to `linked_data::LINKED_DATA`. `tests/schema_registries.rs` fails
  otherwise.
- **When**: in the delete transaction, with the column rewritten (`to_columns`) in the same `WriteTx`, so a failed
  delete leaves every snapshot as it was and FTS (#81) never indexes the deleted label.
- **Registering a source**: implement `MentionSource` next to the entity's service (`contacts::PersonMentionSource`,
  label « Prénom Nom »; `contacts::CompanyMentionSource`, the name), then add one line in `harvey-app`
  `startup::mention_registry()`. A second source for the same entity panics at startup. An entity without a source
  resolves to `unknown` and the UI shows the snapshot. Matters have `matters::MatterMentionSource`, label
  « reference · title ».
- **Size**: the label grows by at most about 16 bytes per mention. `from_column` reads back up to twice
  `MAX_JSON_BYTES`, so a hard delete never fails on size.
- Nothing in this path logs a label or an id.

### Contacts (`contacts`, #54, #55, #56, #57)

`contacts::ContactService` holds persons, companies, their contact points, their affiliations and the client records;
the `person_*`, `company_*`, `affiliation_*`, `client_*`, `prospect_convert` and `contact_find_duplicates` commands
are its adapters. A record and its points are one: one version (`updated_at` of the person or company), and
`person_update` / `company_update` take the whole wanted list of points. The point rules (`contacts::points`) are
written on an owner, `Person` or `Company`.

**Duplicate check** (#60). `find_duplicates` takes what is typed in a creation form and returns at most 5 records of
the same kind, archived ones included: a person with the same name and a shared email or phone; a company with a shared
SIREN, or the same name and a shared email or phone. It only reads (no event, no `change_log` row) and logs nothing. A
half-typed draft gives an empty list, never a `validation` error. The name rules are in `contacts::duplicate`, the
indexes in [schema.md](schema.md). `contact_find_duplicates` is main window only, and the warning is advice: no create
command depends on it.

A company's registered address is an ordinary `address` contact point labelled « Siège social »: any case or accent
variant of that label on a company's address is stored as written here. Its SIREN, SIRET and VAT number follow
`identifiers`, checked on the merged record (stored + patch).

`person_delete` and `company_delete` are app-only and, in one transaction: refuse a referenced record
(`Conflict { key: "person.has_linked_data" }` or `"company.has_linked_data"`), redact its mentions, delete the points
and the record, null the `change_log` diffs of both (points removed earlier included), of every affiliation and of every
[party](#parties-of-a-matter-71) the record ever was, and record the `hard_delete` rows.

**Affiliations** (`person_company`, [schema.md](schema.md)) link a person to a company with a role and optional dates.

- **Own version.** A link is not part of either record: writing one never moves the `updated_at` of the person or of
  the company, so an open form on them does not become stale. It emits `entity_changed` for `person_company` only.
  `person_get` and `company_get` return the links, the same `Affiliation` from both sides.
- **Primary contact.** At most one per company. Setting it clears the previous one in the same transaction, which gets
  a new version and its own `change_log` row.
- **Overlap.** Two links with the same person, company and role cannot share a day (`affiliation.duplicate` with the
  same `start_date`, else `affiliation.overlap`). The service alone checks it, inside the write transaction.
- **Delete and history.** `affiliation_delete` is a hard delete, app-only: the row goes, and its `change_log` keeps
  what the link was. The hard delete of a person or a company is refused while a link exists, and then nulls the diffs
  of every link the record ever had.

Issues plug into these registries. `LINKED_DATA` only makes the delete refuse a referenced record: an issue whose
rows can be removed, and whose diffs can name a person, also redacts them in both hard deletes, as
`redact_affiliations` and `redact_matter_parties` do. When the owner of a row can change, its lookup reads the `update`
rows of `change_log` too.

| Issue | Adds | Registers |
| --- | --- | --- |
| #56 affiliations (done) | keys to `person` and `company`, a role | `LINKED_DATA`, `reference::REF_USAGES` |
| #57 clients (done) | keys to `person` and `company`, four list values (no rich-text field) | `LINKED_DATA`, `reference::REF_USAGES` |
| #70 matters (done) | a key to `client`, two list values, the `summary` rich-text field | `LINKED_DATA`, `reference::REF_USAGES`, `RICH_TEXT_COLUMNS` |
| #71 matter parties (done) | keys to `person` and `company`, a role, the `notes` rich-text field | `LINKED_DATA`, `reference::REF_USAGES`, `RICH_TEXT_COLUMNS` |
| #77 notes (done) | a key to `client`, a type, the `body` rich-text field | `LINKED_DATA`, `reference::REF_USAGES`, `RICH_TEXT_COLUMNS`, `LAST_ACTIVITY_SOURCES` |

A key that is missing from `LINKED_DATA` still refuses the `DELETE` (`ON DELETE RESTRICT`) with the same error.

#### Clients and prospects (#57)

A `client` record is a person or a company at a **stage**, `prospect` or `client`; a contact has at most one, and it
has its own version. It has no rich-text field. The rules read the semantic of a status, never its label.

- **Stages**: `client_update` never changes the stage, and a client cannot become a prospect again. `lost_reason`
  exists only with a `lost` status. A deactivated list value stays on a record that has it and cannot be newly assigned
  (`reference::in_tx::ensure_assignable`, for other records with list values too).
- **Creation with a new contact** (#59): `client_create` takes a stored contact, or `new_person` / `new_company`, the
  inputs of `person_create` / `company_create`. Both paths share `create_person` / `create_company`, on the open
  `WriteTx`: a refusal of either record writes nothing. The errors of the contact have `new_person.` or `new_company.`
  before their field.
- **Conversion**: `prospect_convert` keeps the id, takes the given `converted` prospect status (without one, the list
  default if it is `converted`, else the first active one) and the default client status, clears `lost_reason`, sets
  `converted_at` and logs a `convert` action with both sides. With an `expected_updated_at`, a prospect that changed
  since is refused (`conflict.stale`).
- **Billing resolution**: an empty billing column follows the contact. `contacts::billing_profile(conn, client_id)`
  gives what an invoice uses, for #93 and #94: name = own, else the full name or the company name; SIREN and VAT
  number = own, else the company's (none for a person); address = own as a whole, else the contact's primary address,
  else a company's registered address, else the first by position. A professional client billed in France must have a
  SIREN and a VAT number. That is checked at the creation, at the conversion and when an update touches the billing
  profile, so a change to the company never blocks another edit.
- **Last activity**: `contacts::LAST_ACTIVITY_SOURCES` is a registry of SQL scalar subqueries on `cl.id`, each giving a
  UTC instant or a local date; the greatest wins and is returned as a local date. It has the notes that name the client
  and those of its matters, archived or not (#77). Time entries (#84), calendar items (#103) and invoices (#93) append
  theirs.
- **Archive**: `client_archive` and `client_restore` go through one function on the open `WriteTx`, `set_archived` in
  `contacts/client_service.rs`. In the same transaction, `client_archive` with `archive_open_matters` also
  [archives the open matters](#matters-matters-70) and returns their ids, and `client_restore` restores the matters
  whose ids it is given.
- **Hard delete**: app-only, refused by a registered link or a foreign key (`client.has_linked_data`); it deletes the
  client record, not its contact.

### Numbering (`numbering`, #69)

Matter references and, from #94, invoice numbers (SPEC §3.4, Appendix B). The tables are in
[`schema.md`](schema.md#numbering_scheme-numbering_counter).

- **Engine** (no I/O): `Pattern` parses and prints a pattern, `validate` gives every error of a pattern with its reset,
  scope and target, `render` makes the reference of one sequence value, `missing_codes` says which codes it lacks,
  `period_key` and `scope_key` name its counter. `PRESETS` are the ready-made schemes, and `presets(today)` gives each
  with an `id` and an example of today, made with sample sequence values and the code `FAM`: it reads no counter. An
  error carries a field and a message key, never a pattern or a reference.
- **Families and the next value**: the schemes of one target with the same reset and scope, active or not, count
  together. The next value of a period and scope key is the highest counter of the family, or 1, and a write goes to the
  row of the active scheme. So a new pattern keeps the count, and another reset or scope starts at 1 or finds its
  earlier count. A counter never goes down; [a restore](#restore-hooks) keeps it so.
- **Service** (`NumberingService`): `get`, `update` (the old row stays, inactive), `preview` (read only, for a scheme
  that is not saved) and `set_next`. The four `numbering_*` commands are thin adapters, granted to the settings window.
  The write of `update` is a function on the open `WriteTx`, which the onboarding's `numbering` step calls too.
- **Preview from a value**: with `start_at`, `preview` gives the reference that `set_next` with this value would lead to.
  It refuses a value with the checks and keys of `set_next`, under the field `value`, and then still gives `next_value`.
  With a per-area scope and no area, the counter is unknown: only the bounds are checked.
- **References already in use**: `REFERENCE_COLUMNS` lists the columns that hold references. A number that one of them
  already has is skipped.

**How a feature numbers its records** (matters do, #94 for invoices): call `allocate` on the `WriteTx` that
inserts the record. It moves the counter in that transaction, so a refused record loses no number. It writes no
`change_log` row: the caller's `create` row holds the reference.

```rust
let input = AllocateCtx {
    local_date: creation_date(tx, clock),   // the date of `tx.now()`, not a `today()` read before the transaction
    practice_area_id,
    client_short_code,
};
let reference = allocate(tx, NumberingTarget::Matter, &input).await?;
```

Each of them also:

- appends its column to `REFERENCE_COLUMNS` (`matter.reference` is there), and adds a test that the column is there;
- indexes that column, which is searched for each candidate number (a `UNIQUE` constraint does);
- #94 also adds the invoice scheme and its own rules, before `update` and `set_next` are used for invoices.

### Matters (`matters`, #70)

`matters::MatterService` holds the matters (dossiers) of clients and their [parties](#parties-of-a-matter-71); the
`matter_*` commands are its adapters, main window only. The table is in [schema.md](schema.md#matter). A matter has no
hard delete, so a client with a matter cannot be hard-deleted (`linked_data::LINKED_DATA`).

- **Reference**: generated by `numbering::allocate` in the create transaction, from the date, the practice area and the
  client's short code read there; a refused creation loses no number. One given by hand, at creation or later, is
  trimmed, compared exactly (case counts) and unique over all matters, archived ones included
  (`matter.reference_taken`). It never moves the counter, and the generator skips it. Nothing else changes a reference.
  `matter_reference_preview` only reads.
- **Status and `closed_at`**: the rules read `MatterSemantic`, never a label. A new matter is open (the list default if
  it is `open`, else the first active `open` value) unless a `closed` status is given. Moving from `open` to `closed`
  sets `closed_at`, moving to `open` clears it, and a move within one semantic leaves it.
- **Creation**: `service::create_matter` works on an open `WriteTx`; `MatterService::create` and `duplicate` call it.
  The client must exist and not be archived, whatever its stage. It never changes afterwards
  (`matter.client_immutable`).
- **Duplicate** (#75): one write transaction reads the source, which may be archived or closed and is never written,
  then makes a new matter as `create` does, from the title, client and practice area of the input: new reference, default
  open status, opened today, no summary. It copies the parties if asked, then runs the hooks. Any failure rolls all of
  it back, so no number is lost.
- **Archive**: one function archives a matter on an open `WriteTx`: the row, its `archive` row in `change_log`, then
  the hooks. `matter_archive` and the client cascade both call it. An archived matter is left as it is and no hook
  runs. It can still be edited, and restored while its client is archived. One function restores it too, for
  `matter_restore` and the client restore; a restore calls no hook.
- **Hooks**: `MATTER_ARCHIVED_HOOKS` is a const registry that `MatterService` and `ContactService` both read, so no
  process forgets one. It is empty: to unpin (#74) or stop a timer (#84), implement `MatterArchivedHook` and append it.
  A hook runs in the archiving transaction, so its error rolls everything back, and it may run again on a retry:
  database work only. Tests inject theirs with `with_archive_hooks` on both services.
- **Duplication hooks**: `MATTER_DUPLICATED_HOOKS` is a const registry, empty until the fee agreement is copied (#91):
  implement `MatterDuplicatedHook` and append it. It runs on every duplication, after the matter and its parties, with
  both ids and `DuplicateOptions`, so it must read `copy_fee_agreement`. The same rules as an archive hook apply. Tests
  inject theirs with `with_duplicated_hooks`.
- **Client cascade**: `client_archive` with `archive_open_matters` archives, in the client's transaction, each of its
  live matters whose status is `open`, oldest first, each with its own `change_log` row and hooks. Closed matters stay. A client
  already archived still has its remaining open matters archived; without the flag it is left as it is. It returns the
  ids it archived.
- **Client restore**: `client_restore` restores the client, then the matters of `matter_ids`, all or nothing. A live
  record is left as it is, and an id given twice counts once. An unknown matter, or one of another client, is
  `not_found` and nothing is written. With no id, it restores no matter.
- **List**: one query. References sort as text (`2026-10000` before `2026-9999`). The sort by client puts the client's
  id before the title, so two clients of one name are not mixed.
- `mcp_excluded` is written only by a duplication, in the new row: the source's flag, or that of the source's client
  when the new matter is for another client (FR-166). Nothing changes it afterwards until #112 and #114.

#### Parties of a matter (#71)

A party (`matter_party`, [schema.md](schema.md#matter_party)) is a person, a company or a free name with a role, and its
court, chamber, case number, other references and notes. The service part is in `matters/party_service.rs`, the rules in
`matters/party.rs`.

- **Own version.** Writing a party never moves the `updated_at` of the matter, the person or the company. It emits
  `entity_changed` for `matter_party` only. `matter_get` does not return the parties: `matter_party_list` does.
- **Owner.** A new party has exactly one of `person_id`, `company_id` and `free_name`. An update gives none (it stays) or
  one, which replaces the stored one, whatever its kind. Archived matters, persons and companies are accepted, and the
  list flags the contacts.
- **Duplicate.** A person or a company has a role once on a matter (`party.duplicate`). Two equal free names are two
  parties.
- **Order.** A new party goes last. Nothing renumbers the others, so a removal leaves a gap in the positions.
- **Creation**: `party_service::add_party` works on an open `WriteTx`; `party_add` calls it. Its last step,
  `insert_party` (the row and its `change_log` row), is shared with a duplication.
- **Copy** (#75): a duplication copies the parties by position, then id, with their positions, gaps included. Only the
  id, the matter and the audit columns are new. It is no new choice, so it does not go through `add_party`: a
  deactivated role and an archived person or company are kept.
- **Roles of a contact**: `party_roles_for` fills `matter_roles` of every `Person` and `Company` that a method returns, one
  line per party: live matters first, then the latest opened. A matter where they are only the client is not in it.
- **Delete and history.** `party_remove` is a hard delete, app-only, and its `change_log` keeps what the party was. The
  hard delete of a person or a company is refused while they are a party. Afterwards, `redact_matter_parties` nulls the
  diffs of every party they ever were, one that has another owner today included.

### Notes (`notes`, #77)

`notes::NoteService` holds the dated notes of a client, a matter or both; the `note_*` commands are its adapters, main
window only. The table is in [schema.md](schema.md#note). Writing a note never moves the version of its client or its
matter.

- **Owners**: at least one, and a matter given with a client is one of that client. The rules run on the merged note, so
  one patch can change both; `""` detaches one. A newly attached owner must not be archived. Only what the note itself
  names counts: a live matter of an archived client takes notes, and a note whose owner was archived since can be edited.
- **Defaults**: the default type of the list, the instant of the transaction, no title, no duration, no body. A duration
  of 0 is stored as `NULL`. A date in the future is accepted.
- **`append_body(id, blocks, base_updated_at)`** reads the body, appends and writes in one transaction, with the version
  check of an update. It has no command: it is for MCP's `append_to_note` (#113), which reads the note again and retries
  on `conflict.stale`.
- **List**: a page follows a cursor, the `occurred_at` and the id of the last note, not an offset, and there is no total:
  a note added between two pages neither repeats nor hides another. The dates of a range are local days, both included,
  turned into instants by `start_of_day` and `end_of_day` of `harvey_db::time`, so a day of 23 or 25 hours is right (NFR-05). With a client,
  `include_matter_notes` adds the notes of its matters; without it, every note that has a matter is left out.
- **Delete**: a hard delete, app-only. Nothing refers to a note, so nothing prevents it. Its `change_log` diffs become
  `NULL`.

## Pages other features add to (`ui/`)

A matter's page (`ui/src/features/matters/detail/`) imports none of its tabs. A feature registers, when it is imported,
with `registry.tsx`: `registerMatterTab` (address, label, order, component, its own `⌘N`), `registerMatterHeaderSlot`
(`timer`, `pin`) and `registerMatterAction` (an entry of the « … » menu). Their doc comments are the contract. Only what
is registered shows. A client's page fills its « Dossiers » tab the same way, with `registerClientTab`.

The « Archiver » of a client or a prospect, that of a refused deletion included, goes through `useClientArchive`
(`ui/src/features/clients/dialogs/`): it counts the open matters first, and « Annuler » restores the ids that
`client_archive` returned.

## IPC (`harvey-app`)

Spec refs: §6.10, §10, NFR-02. The source of truth for the shapes is the generated `ui/src/bindings.ts`.

### Typed commands

- Commands live in `crates/harvey-app/src/commands/`, carry `#[tauri::command]` and `#[specta::specta]`, and are
  registered once in `specta_builder()` (`collect_commands![…]`, `collect_events![…]`). `run()` takes the invoke
  handler and the events from that builder.
- Naming: `snake_case` `<domain>_<verb>` (`app_info`, `invoice_create`). TS accessors are camel-cased by tauri-specta
  (`commands.appInfo()`).
- Every command returns `Result<T, AppError>`. The bindings resolve to
  `{ status: "ok"; data: T } | { status: "error"; error: AppError }` (`ErrorHandlingMode::Result`). A framework
  failure (an ACL denial, a bad argument) is a string, not an `AppError`; `ui/src/lib/ipc.ts` handles that case.
- Commands are thin adapters (§6.4): parse input, call a `harvey-core` service, map the output. They take entity ids
  or opaque tokens, **never filesystem paths** from the webview (file pickers are Rust-side and return tokens).
- `src/commands/names.rs` holds `COMMANDS`, the single list of command names. `build.rs` includes it and declares it
  in the Tauri app manifest, so a command no capability grants is rejected at runtime. A test fails if `COMMANDS`
  and `collect_commands!` differ.
- Bindings: `cargo test -p harvey-app export_bindings` writes `ui/src/bindings.ts` (deterministic, never written at
  app start-up). Commit it. CI fails when it is stale:
  `cargo test -p harvey-app export_bindings && git diff --exit-code ui/src/bindings.ts`.

Adding a command: write it, add it to `collect_commands!` and `COMMANDS`, grant `allow-<kebab-name>` in exactly one
capability file, regenerate the bindings.

### `AppError`

`src/error.rs`, one enum for every command, tagged on `kind` (snake_case): `not_found`, `validation { field, key }`,
`conflict { key }`, `permission_denied { resource }`, `calendar_unavailable`, `maintenance`, `schema_mismatch`,
`migration_failed`, `storage`, `login_item_failed`, `internal`.

- `field`, `key` and `resource` are identifiers (`"siren"`, `"validation.siren.invalid"`, `"calendar"`), never user
  values, personal-data ids, paths or SQL (NFR-02). The payload fields are an `Ident` newtype with a private field, so only the `&'static str` constructors can build one.
- `message_key()` returns `error.<kind>`; `ui/src/lib/errors.ts` maps the same keys to French copy.
- `Display` and `Debug` print the kind and the identifiers only. `Internal` details are logged Rust-side through
  the redacting logger (#34), never sent to the UI.

### Startup

`src/startup.rs`, called from `run()` (#36):

1. `install_panic_hook()`, then `telemetry::init("harvey-app")`.
2. `DataDir::resolve()`. A failure is stored as the startup result (`storage`) and the window shows it.
3. The non-blocking exclusive `flock` on `harvey-app.lock` (`take_app_lock`). If another Harvey.app holds it, the
   process logs `another instance holds the app lock` and exits with code 0 before any window exists. The lock is
   held by the managed `Startup` for the life of the process, even when startup fails.
4. `setup` manages `Startup`, spawns `boot` on the Tauri async runtime and creates the main window at once.
5. `boot`: build the settings service and the `BackupService` over it (`startup::Platform`: the login keychain under
   `com.harvey[.dev].backup-key`, the in-memory store with `fake-platform`; building it reads nothing, so an ordinary
   launch shows no prompt), empty `<data dir>/tmp/` (what a crash left of a backup; a failure is logged by kind and does not
   stop startup), then, in this order:
   1. `Db::open` in the App role, and `migrate::run` under `MaintenanceHooks`, whose snapshot is `PreMigrationCopy`
      ([The copy before a migration](database.md#the-copy-before-a-migration)). When the schema is older, that copy is the
      only access to the Keychain during the startup;
   2. `recover`: if a migration or a restore crashed, the `maintenance` row goes back to `idle` with generation + 1.
      That `Db` is then closed;
   3. `ManagedDb::open`. `AppDb` (`src/app_db.rs`) wraps it with the clock: the only database handle of `AppState`;
   4. the seed of the reference lists, then the change feed;
   5. the `BackupRunner`, which reads `backup-log.json` and starts nothing;
   6. the `RestoreService`, over these (the runner finds the listed backups) and a `RestoreShell` (the exporter, iCloud, the
      window events).

   The result is stored in `Startup`: `AppState` (the `AppDb`, the feed, the services), or an `AppError` logged by kind
   only (`AppError::from_startup`: a newer `user_version` is
   `schema_mismatch`, a failed run or snapshot `migration_failed`, an unusable directory `storage`). A panic is stored
   as `internal`.

Commands reach the services through `Startup::services().await?`, which waits for the result: no command reads a
half-initialised state. `AppState::ctx().await?` then gives the `Ctx` of one call, as `Actor::app()`: it runs
`ManagedDb::check()`, so a command that needs the database answers `maintenance` during a migration or a restore, and
the next one after it reconnects. Never keep a `Ctx` from one command to the next, nor while
waiting for the user (a file panel): ask for a new one afterwards. `app_ready` returns the same result to
the UI, which shows a loading state until then.

After a successful boot, the same task registers the on-quit hooks of the restore and of the backup, starts the backup loop
([Backups](#backups-to-the-users-folder)), and registers Harvey as a login item, once per Mac (below). Nothing waits for
them.

### Login item

`src/login_item.rs` (#47). The managed `LoginItems` holds an `Arc<dyn LoginItem>` (`BridgeLoginItem` over
`harvey-swift-bridge`, a scriptable fake in the tests) and runs every call on `spawn_blocking`: SMAppService is never
called on the main thread. Three commands, settings window only: `login_item_status`, `login_item_set(enabled)`,
`login_item_open_settings`.

- **Availability**: only the production build (`BuildChannel::Release`) whose bundle is in `/Applications`. Otherwise
  the status is `unavailable`, `login_item_set` does nothing and the first-launch default is left for later.
- `requires_approval` is a status, never an error. After an SMAppService error the status decides: already as wanted
  is a success, anything else is `login_item_failed`. Only the numeric `NSError` code is logged.
- **First launch**: the device-local internal setting `startup.login_item_defaulted` is set, then the app registers.
  The flag is written first: if it cannot be saved nothing is registered, so turning it off is not undone. Known
  limit: a corrupt `local.json` reads as empty, so the flag is lost and the next launch registers again.
- Tests never register a real login item: on macOS they only read the status.

### Keep running and quit

Harvey runs until the user quits it (FR-151), so queued work and backups happen with no window on screen (#47).

- **Closing `main` hides it** (`src/main_window.rs`), after leaving full screen if needed. Its webview stays alive:
  `backgroundThrottling` is `disabled`, so it can still save its editors on quit. When startup failed, closing `main` quits.
  If startup fails while `main` is hidden, it is shown with the error.
- **`show_main_window`** brings it back: Dock click, menu bar icon, and any app menu item that acts on the page.
- **Menu bar icon** (`src/tray/`): a native menu made of `menu.rs` entries, run by the one menu handler. #86 extends it.
- Having no window left never quits (`quit::keeps_running`).

**Quit sequence** (`src/quit.rs`; `QuitHold` is the pure state machine): `quit_requested` asks every window to flush its
editors (2 s at most), then the on-quit hooks run, then the process ends. The end is reached once only.

| Path | How it enters | How it ends |
| --- | --- | --- |
| ⌘Q, « Quitter Harvey » | Rust menu items, `request_quit` | `app.exit(0)` |
| Dock › Quitter, logout, shutdown | AppKit's `applicationShouldTerminate:`, added to tao's app delegate by `harvey-swift-bridge`; it answers « later » | reply to AppKit, which ends the process |
| Startup-error screen (`app_quit`, or closing `main`) | `quit_now` | at once, without flush or hooks |

- A second ⌘Q ends at once. A Dock quit or a logout during a ⌘Q joins the sequence instead: a logout must not cut a
  backup short. Harvey never cancels a logout.
- **On-quit hooks** (`src/on_quit.rs`): `app.state::<OnQuitHooks>().register(name, timeout, hook)`. They run in
  registration order, 10 s for all of them together; a timeout or a panic is logged by name and the next one runs. The
  module doc has the rules for a hook, above all: leave nothing half-written if the process ends. Two are registered,
  in this order (`register_quit_hooks`):
  1. `restore` stops a running prepare, deletes its plaintext and the prepared copy, then waits for a running commit. From
     then on a pick or a prepare is `conflict { backup.restore_in_progress }`: its plaintext would stay. If the process
     ends without the hooks (a second ⌘Q), `RunEvent::Exit` still deletes the prepared copy;
  2. `backup` gets the time that is left, 8 s at most, and saves the restored database. When a commit took the 10 s, it is
     skipped.
- What needs a real Mac is in the [manual checklist](manual-checklist.md).

### Recovery key commands

`src/commands/backup.rs` (#62), in the settings window, and in the main one through [wrappers](#the-ws3-convention) (#66): `backup_recovery_key_export(display | file)` and
`backup_recovery_key_confirm_saved`, thin adapters over `BackupService`. In `file` mode, `src/save_panel.rs` shows an
`NSSavePanel` sheet from Rust (behind the `SavePanel` trait, faked in tests), one native panel at a time, then writes
the file 0600 through a temp file of the chosen folder and a rename. The path never reaches the webview or a log.

`backup_key_replace` (#66, settings window only) makes a new active key when this Mac's is gone from the Keychain. A key that
can be read is `conflict { backup.key_present }`, and a Keychain that refuses or is locked is an error: only « not found »,
or an item that is no key, counts as gone. No key is deleted. It is refused during an attempt, and no backup
runs beside it.

`window_print` (#66, `src/commands/window.rs`, both windows) asks for the print panel through Tauri's
`WebviewWindow::print`, so no `core:*` permission is needed.

### Backups to the user's folder

What a backup is, when one is due and what is skipped is `BackupRunner`'s (`harvey-core::backup`, #63); the destination
folder is `harvey-backup::destination`'s. `harvey-app` only connects them:

- **Commands** (`src/commands/backup_folder.rs`, settings window): `backup_status`, `backup_now`, `backup_list`,
  `backup_pick_folder(location)`. The main window has wrappers for all but `backup_list` (#66). An attempt that failed is a result of `backup_now`; an error means that nothing was attempted.
- **Folder panel** (`src/folder_panel.rs`): an `NSOpenPanel` sheet behind the `FolderPanel` trait, faked in tests. It
  opens in the current folder if it answers and is on the asked side (`icloud` or `other`), else in iCloud Drive or in the
  home folder. It shares its slot (`src/native_panel.rs`) with the save
  panel and the restore's open panel: a second one is `conflict { backup.save_panel_open }`. The path goes from the panel
  to the runner, never to the webview or a log.
- **Loop** (`src/backup_schedule.rs`): 30 s after a successful boot, then every 60 s, it asks `run_due`. Short steps,
  because a timer does not count the time that the Mac sleeps. Each check, and the quit, asks `AppDb` for a new `Ctx`: a
  restore closes the connections of the one before. A database that no longer answers is still backed up, through the last
  `Ctx`; a maintenance is not, and the launch backup is then still to come. An interval that cannot be read (a
  damaged database, an invalid value) counts as the default 4 h, with a warning. Errors, a maintenance
  included, are logged by kind, a panic stays in its task, and the loop goes on.
- **On quit**: the hook waits for the running attempt, then backs up what changed since, within its 8 s. Past them the
  process ends under the write. That leaves a hidden `.Harvey-<uuid>.partial`, which the next backup deletes, or, during
  the final read-back, a complete file that the log does not know: it is never `verified`, so the pruning never deletes it.
- **Alert** (`harvey-core::backup::alert`, #66): the most serious problem of `backup_status`, a pure function of the facts.
  In order: `integrity_failed`, `folder_not_set`, `folder_unreachable`, `stale` (nothing covered the data for more than
  48 h). `stale` waits 5 minutes after a start or a wake, so that a scheduled backup can run first. A wake is a gap of more
  than 3 minutes between two checks of the loop.
- **Events**, to every window: `backup-finished` (`BackupFinished { outcome }`) after every attempt, skipped ones included;
  `backup-changed` (#66, no payload) when an attempt starts, a folder is chosen, or a key is confirmed, imported or replaced.
- **Pruning** (`harvey-core::backup::runner::prune`, #64): the last step of an attempt that ended `ok`, once its entry is
  in the log and before the event, so `in_progress` is still true. `harvey-backup::plan_prune` decides,
  `Destination::delete` deletes. A backup whose log entry says `live_db: failed` never takes a sound one's place: each
  day and month keeps its newest of each. Nothing is deleted when the live database is damaged, when one of the three retention
  settings cannot be read, when the folder does not answer, when a new listing does not show the new backup, verified, or
  while a restore prepares a backup, which may be one of the old ones.
  Whatever happens, the outcome stays `ok`: a pruning that did not run is a warning in the logs, and the next backup tries
  again.
- **Local copies** (`harvey-core::backup::runner::local`, #64): each attempt, and each check of the loop or quit without a
  folder, also keeps an encrypted copy in `<data dir>/snapshots/` when the data changed since the last one. What is kept
  there, and until when: [Local copies](database.md#local-copies).
- **Log**: trigger, outcome and duration, then how many old backups were deleted. No path, folder name or file name.

**Known limit: a write has no timeout**, nor has a deletion. Coordination gives up after 60 s and a status after 5 s, but
a network volume that stops answering in the middle of a write blocks that attempt until macOS gives up on the volume or Harvey ends. Until then
`backup_now` is `conflict { backup.in_progress }`, no scheduled backup runs, and `folder_state` is `unreachable`. A second
writer beside a blocked one would be worse. Quitting does not wait for it: `app.exit(0)` ends
in `process::exit` and AppKit ends the process itself, and neither shuts the Tokio runtime down.

**Beside a restore.** A commit and an attempt exclude each other only while the attempt reads the live database
(`BackupService`, one read-write lock in memory):

- the attempt holds it, shared, while it reads the generation, then while it copies the database: not during a Keychain
  prompt, the encryption, or anything in the user's folder, whose write may never end;
- a commit takes it before the maintenance lock and waits 10 s at most, then answers `conflict { backup.in_progress }` with
  nothing changed;
- during a commit, `backup_now` and the loop answer `maintenance` and nothing is logged. An attempt that had already
  started waits, then saves the restored content. It logs the generation from before, so the next attempt makes a backup
  too.

`backup_recovery_key_import(text)` (#65, `src/commands/restore.rs`) stores a typed key. The text is in a zeroising wrapper
as soon as it is deserialized. The key becomes this Mac's own when there is none to keep: none is
active, the active one is missing, or the user never confirmed that it is saved.

### Restore

The app side of the [restore](database.md#restore) (#65), settings window only. `src/commands/restore.rs` has the commands,
thin adapters over `RestoreService`: `backup_restore_pick_file`, `backup_restore_prepare(source)`,
`backup_restore_commit(prepared_id)`, `backup_restore_cancel`.

- **No path crosses IPC.** `src/open_panel.rs` shows an `NSOpenPanel` sheet from Rust; the webview gets a token, valid until
  the next pick, and the file name to show. While another panel of the backups is open, it answers
  `backup.restore_in_progress`.
- **A listed backup** is found by `BackupRunner` (the `BackupLocator`), in the folder and within 5 s, as `backup_list` does.
  Only an id that the list would show is accepted. An unknown one or a file that is gone is `not_found`; a folder that does
  not answer is `validation { folder, backup.folder_unreachable }`.
- **iCloud** (`src/icloud.rs`): a file that iCloud evicted is downloaded by the prepare, not by the panel. The file is looked
  at every 500 ms, without a time limit. macOS gives no percentage for it, so `pct` is `null`. A cancel stops the waiting;
  iCloud may finish by itself.
- **Commit** (`src/restore.rs`, the `RestoreHost`): takes `Exporter::hold` (an open panel or a running export answers
  `export.in_progress`; the destination waiting for a confirmation is forgotten), pauses the change feed, then closes the
  pools of `AppDb`. The next command reopens them: no restart, but never keep a `Ctx`.
- **Events**: `backup_restore_progress` to the settings window during a prepare. During a commit, to every window:
  `maintenance_changed { active: true }`, `backup_restored`, `maintenance_changed { active: false }`, then the feed's wildcard
  `entity_changed`, always in this order. A commit that fails under the lock sends the same without `backup_restored`.
  When the maintenance cannot be ended, the windows get `maintenance_changed { active: true, restart_required: true }`
  instead of `backup_restored` and `{ active: false }`, whether the content was replaced or not (the wildcard may still
  follow), and `maintenance_status` answers the same until Harvey quits.
- **The settings window closes** (#66): a running prepare stops and the prepared copy, which is not encrypted, is deleted.
- An operation of several steps that a commit cuts between two of them gets `maintenance`, like any later one.
- A commit runs to its end when the window closes, and a quit waits for it within the on-quit budget. Past that, it is a
  crash, which the next start recovers from.

With `fake-platform` or off macOS, `HARVEY_FAKE_RESTORE_FILE` is the file that the panel answers (unset: cancelled), and every
file counts as local.

### Onboarding numbering step

The `numbering` step (#72) offers the three presets. The main window has no `numbering_*` permission: it reads
`OnboardingState::numbering` (the presets, the one in force, the pattern) and writes through
`onboarding_complete_step`, whose transaction holds the new scheme and the step's state.

- The preset in force, and `preset: null` (a custom scheme), write no scheme and still record the step **completed**:
  the step has no `StepDef::completes_when`, the check that records a completion as a skip when it fails.
- A skipped step stops needing attention once the active matter scheme is not the seeded one, or a matter counter
  exists.
- The new scheme reaches an open settings window through `entity_changed` (`numbering_scheme`), like any other change.

### Closing the settings window

A page that listens to the window's close event holds the close: Tauri calls `prevent_close` for it. The page then
closes the window with `settings_window_close`, which destroys `settings` and no other window. No core permission is
granted for it: `core:window:allow-destroy` takes any window label, so the settings page could destroy `main`. So the
page's `onCloseRequested` handler always calls `preventDefault()`: else the JS API calls `destroy()`, which is refused.
The Rust handlers of `settings_window.rs` still run: the frame is saved at the request, even one that the user then
cancels, and a pending restore is cancelled when the window is destroyed.

### Onboarding and dashboard backup facts

Where the backup is set up is kept on the device, so neither the onboarding (#46) nor the dashboard (#45) can read it from
the database (#66):

- **Onboarding**: the app passes `DeviceFacts` (FileVault, and `BackupRunner::setup`: a folder is chosen, the key is
  confirmed) to every `OnboardingService` call. The `backup` step is done with both; the reminder lists it only once a folder
  is chosen (`StepDef::remind_when`), since the banner covers the rest, and a dismissal before that does not hide it.
- **Dashboard**: `dashboard_get` passes `BackupRunner::dashboard_section` to `DashboardService::get`, which isolates its
  failure like a query's. It reads the log and the settings, never the folder, which may take seconds.

### Change detection

`src/change_feed.rs` (no Tauri) polls `change_log` every second (`PERIOD`) on its own read-only pool of one
connection (`harvey_db::read_only_pool`, same options as the `Db` pools), so it never takes a reader from the
services. It emits the `entity-changed` event (wire name; `events.entityChanged` in the bindings;
`EntityChanged { entity, ids, source }`, `src/events.rs`) for every change, whatever its source (app, MCP, widget).

- Each poll probes `(MAX(change_log.id), maintenance.generation)`, then reads up to 1000 rows after the last id seen
  (`BURST`). The pure `step` function turns them into one event per `(entity, source)` group, with unique ids in
  first-seen order.
- It starts at the current `MAX(id)`: history is never replayed.
- Wildcard (`entity: "*"`, `ids: []`, "refetch everything"): on a burst of 1000 rows (source of the last row; the
  next poll starts after the probe's `MAX(id)`), and on a reset, when the generation changed or `MAX(id)` went below
  the last id seen (a restore or a migration; source `app`, the cursor moves to the probe).
- A failed poll is logged by kind (once per failure streak) and retried on the next tick.
- `ChangeFeed::pause()` waits for a poll in progress and returns a guard; polls are skipped until it is dropped or
  `resume()`d (#65). Dropping the feed stops it.
- Payloads carry ids only (NFR-02). Listening is granted by `core:event:allow-listen` in `capabilities/main.json`
  and `capabilities/settings.json` only; Tauri has no per-event scope.

### Full export

`src/export/` (#67) is the app side of `harvey_core::backup::export` ([export-format.md](export-format.md)). `Exporter`,
a managed state, runs the flow: native panel, iCloud check, confirmation, write.

- **No path crosses IPC.** The panels are opened in Rust, as sheets of the settings window. A destination that needs a
  confirmation stays in Rust memory, is used once, and is forgotten by the next panel. `export_reveal` takes no argument.
- **iCloud check** (`destination.rs`): on the folder with its symlinks followed, which is also the one written to. It
  warns when in doubt.
- **Files** (`target.rs`): `<name>.partial` (0600, folders 0700) next to the final name, then a rename. A name too long
  for the suffix is shortened, in the partial and in a numbered name only. Folders are synced too, best effort. An error
  deletes the partial, and so does a quit (`RunEvent::Exit`). One left by a crash is never reused: the next partial gets
  `-2`, `-3`, …, as does a CSV folder whose name is taken. A JSON file that the user agreed to replace is replaced by the
  rename; one that appeared after the panel is kept, and the export gets a number.
- One export at a time, panel included; none during maintenance.
- Maintenance is checked before the panel and just before the write, not during it: a [restore](#restore) takes the same
  one-at-a-time lock for its whole length (`Exporter::hold`).
- `macos.rs` builds the panels and shows them with `native_panel`. Logs carry counts, durations and error kinds only
  (`tests/export_logs.rs`).

Without the real platform code (`fake-platform`, Linux), these variables drive the export. They are read at startup:

| Variable | Value | Unset |
| --- | --- | --- |
| `HARVEY_FAKE_EXPORT_FOLDER` | The folder every panel answers | Every panel is cancelled |
| `HARVEY_FAKE_EXPORT_HOME` | The home folder of the iCloud check | The real one |
| `HARVEY_FAKE_EXPORT_UBIQUITOUS` | What the system says of every folder: `yes`, `no`, `unknown` | `no` |

### Capabilities

One file per window in `crates/harvey-app/capabilities/` (`main.json` and `settings.json` today;
`tray-popover.json` with #86). The test `capabilities_are_exclusive` runs `check_capabilities`
(`src/capabilities.rs`) on the real files and `COMMANDS`:

1. Each file has exactly one window label, no glob, and no `remote` or `webviews` key. No two files share a label.
   Capability files are top-level `.json` files only (Tauri also loads `toml` and subfolders; the test refuses them).
2. Permissions are `allow-<command>` or one of `ALLOWED_CORE_PERMISSIONS` (today `core:event:allow-listen`,
   `core:event:allow-unlisten`, `core:window:allow-start-dragging` and `core:window:allow-internal-toggle-maximize`). Any other `core:*`, plugin permissions, `deny-*` and unknown identifiers fail.
   Widening the list is a reviewed change. There are no `tauri-plugin-*` crates.
3. Every command is granted in exactly one file, and every `allow-*` names a command in `COMMANDS`.
4. A `<window>__<base>` wrapper is granted only in the file of window `<window>`, and `<base>` exists.

### The WS3 convention

Every command name is granted in exactly one capability file (§10). When another window needs the same operation
(`calendar_access_status` from main and settings, `mcp_approval_decide` from main and the tray popover), that window
gets its own wrapper command `<window>__<base>` (double underscore): `settings__calendar_access_status`,
`tray_popover__mcp_approval_decide`.

- The base command belongs to the window that owns the feature (usually `main`). The wrapper is granted only in the
  other window's capability (`allow-settings--calendar-access-status`).
- Window labels use `-`, prefixes `_`: label `tray-popover` ↔ `tray_popover__…`.
- Wrappers have no logic. `window_alias!` (`src/commands/alias.rs`) generates one that calls the base function:

  ```rust
  window_alias!(settings, calendar_access_status(app: AppHandle) -> Result<Status, AppError>);
  window_alias!(settings, async firm_profile_get(state: State<'_, Core>) -> Result<FirmProfile, AppError>);
  ```

  The signature is written once in the call; it is passed through to the base, so a mismatch does not compile. Add
  the wrapper to `collect_commands!` and `COMMANDS`; the bindings expose both names with the same types
  (`commands.calendarAccessStatus`, `commands.settingsCalendarAccessStatus`).
- Frontend: `forWindow(base)` in `ui/src/lib/ipc.ts` picks the wrapper from the current window label, so components
  call one function. Onboarding runs in `main` and uses base commands.

### Links and `harvey://` (#48)

The webview never opens a link itself. There are two ways in, and one `Navigator` (`src/navigator.rs`) behind them:

- **From macOS**: `RunEvent::Opened { urls }` → `navigator::open_urls`. No plugin and no capability. If several URLs
  arrive, the last valid one wins.
- **From the app**: `link_open(url)` checks the scheme with `harvey_core::links::check_href`. `harvey` goes to the
  `Navigator`; `https`, `mailto` and `tel` go to the `LinkOpener` (`src/link_opener.rs`): `NSWorkspace.openURL` on
  macOS, a fake elsewhere and with `fake-platform`, so the e2e app opens nothing. It is a sync command, so it runs on
  the main thread.

| Refusal | Error | Log |
| --- | --- | --- |
| Scheme missing or not allowed | `validation { url, link.scheme_not_allowed }` | `link_open.rejected` |
| Allowed scheme, malformed link (also when `NSURL` cannot read it) | `validation { url, link.invalid }` | `link_open.rejected` |
| `openURL` returned false | `internal` | `link_open.failed` |
| URL from macOS outside the grammar, or another channel's scheme | none | `harvey_url.rejected` |

The two `rejected` lines carry a `reason` field. No line holds any part of the URL, at any level.

The `Navigator` holds one pending target: the last one wins and it is taken once. A valid URL is stored, the main window
is shown (or built again if it is gone) and `navigation_requested` is emitted to it. The event has no payload: the UI
answers with `navigation_take`, and also calls it when its listener mounts, so nothing is lost while the window loads or
onboarding runs. During maintenance `navigation_take` returns `null` and the target stays; `notify_maintenance` emits the
event again when maintenance ends. Closing `main` only hides it, so its UI still answers; `show_main_window` also cancels a
hide that waits for the end of full screen. A pending quit of the app goes on.

**Cold start.** macOS can deliver the URL before Tauri's `setup` ran. So `Navigator` is managed on the `Builder`, and until
`setup` has built the main window a URL is only stored: showing the window earlier would build a second `main` and make
`setup` panic. State that run events read is managed on the `Builder` too, never in `setup`.

**`harvey-dev`.** A dev bundle registers `harvey-dev` instead of `harvey` (`scripts/release/lib.sh`), so it never takes
production links. Each channel accepts only its own scheme from macOS: a dev build turns the exact prefix `harvey-dev://`
into `harvey://` before parsing. Links inside the app and in documents are always `harvey://`, in dev too. `bun run dev`
has no bundle, so macOS cannot send it links: see
[dev-setup.md](dev-setup.md#check-harvey-links-by-hand).

### Webview hardening (§6.10)

- Capabilities are never declared inline: a test fails if `app.security.capabilities` in `tauri.conf.json` or the dev
  overlay holds a capability object, so every grant goes through the checker. A test also keeps the dev overlay's
  `windows` equal to the base entries (it replaces the whole array), apart from the titles.
- `tauri.conf.json`: the §6.10 CSP exactly, `devCsp` adding only the Vite dev server (`ws://localhost:1420`,
  `http://localhost:1420`; on desktop Tauri loads `devUrl` directly, so the dev page runs without a CSP and only
  bundled builds enforce `csp`), `withGlobalTauri: false`, `freezePrototype: true`.
- Window `main` is `incognito` (non-persistent `WKWebsiteDataStore`: no cache, cookies or localStorage on disk) and
  `create: false`: `run()` builds it from its config entry to attach the navigation handlers.
- Navigation lock-down (`src/navigation.rs`): `on_navigation` allows only the app origin (`tauri://localhost`,
  `http(s)://tauri.localhost`) and, in dev builds only (`tauri::is_dev()`), the exact `devUrl` origin. `on_new_window` denies every
  `window.open`. Both windows are built by `guarded_window`, which sets these handlers; tests fail on any other window
  builder (`tests/window_guard.rs`) and on a config window without `create: false` (`tests/window_config.rs`). Links go
  through `link_open` (above).
- No `devtools` feature. Debug and dev builds (`debug_assertions` or `tauri::is_dev()`) refuse to start unless the identifier ends in `.dev` (`com.harvey.dev`), so
  development never touches production data (`bun run dev` applies `tauri.dev.conf.json`).
