# Persons and contact points backend (#54)

Spec refs: FR-01, FR-07, FR-08, §6.4, §7.1, §7.2 `person` / `company` / `contact_point`, §10 `person_*`, NFR-02. It
depends on #34 (mutation pipeline, `change_log`, redaction) and #49 (`RichText`), both merged. It also uses #37
(settings registry), #51 (mentions) and #52 (`update_if_unmodified`). The integration branch starts at `667f072`.

## Goal

Persons and their contact points are stored, validated, searched, archived and hard-deleted through one
`ContactService` in `harvey-core`, exposed by seven typed `person_*` commands. The `company` table is created here,
without a service. #55, #56, #57 and #71 plug into what this issue builds without changing it.

This is a backend-only feature: the screens are #58. `back` does all of it; `front`, `ui` and `ux` have no task.
The shapes and the validation table are in `api-contract.md`.

## Where this differs from the issue

1. **Mentions do not block a hard delete; they are redacted.** The issue lists "mention target" among the data that
   blocks. FR-08 says that mentions of a deleted entity render as « élément supprimé », and `docs/architecture.md`
   (« Hard delete and mentions », #51) gives #54 the job of redacting them in the delete transaction. If a mention
   blocked the delete, that text could never appear. So: a mention never blocks, and its label is redacted.
2. **The stale-version key is `conflict.stale`**, not `stale_update`: `ensure_version`, `update_if_unmodified`,
   `firm_profile_update` and the UI already use it (decided in #43).
3. **`contact_point.country` is `NULL` on emails, phones and others.** The service sets `FR` by default on addresses;
   there is no SQL default, which would put `FR` on an email.
4. **`.sqlx/` stays empty.** The repositories use runtime queries (`sqlx::query`), like `ref_value` and
   `firm_profile`, so `sqlx prepare --check` has nothing new to check.

## Decisions

### Schema (`0004_contacts.sql`)

1. **One migration** creates `person`, `company`, `contact_point`, all `STRICT`, following `docs/schema.md`: named
   `ck_` / `ix_` / `ux_` constraints, audit columns, `archived_at` on `person` and `company`. `CHECK`s mirror the
   service rules (lengths, enums, `birth_date` shape, `json_valid`) as defence in depth.
2. **`search_name TEXT NOT NULL`** on `person` and `company`, computed in Rust and never sent to the UI: the folded
   `last_name first_name` (person) or `name` (company). It serves both the name sort and the quick search. Merged
   migrations cannot be edited, so `company` gets it now for #55.
3. **`company`** has every §7.2 column. Its `CHECK`s follow #55: `siren` 9 digits, `siret` 14 digits, `vat_number` two
   letters then 2 to 12 of `[A-Z0-9]`, lengths. No checksum in SQL. No unique index (duplicates are #60).
4. **`contact_point`**:
   - exactly one owner: `ck_contact_point_owner CHECK ((person_id IS NULL) <> (company_id IS NULL))`; both foreign keys
     are `ON DELETE RESTRICT`, because the service deletes the points itself, with their `change_log` rows;
   - a shape `CHECK`: an `address` has a `country` and no `value`; any other kind has a `value` and no address field;
   - `value_key TEXT NULL`: the normalised form of an email or a phone, for search and #60; `NULL` for other kinds;
   - one primary per owner and kind: two partial unique indexes, on `(person_id, kind)` and on `(company_id, kind)`,
     each `WHERE is_primary = 1` and its owner is not null;
   - indexes on `(person_id, position)`, `(company_id, position)` and `(kind, value_key)`.
5. List indexes on `person`: `search_name`, `created_at`, `updated_at`; on `company`: `search_name`.

### Repositories (`harvey-db`)

6. `repos/person.rs` and `repos/contact_point.rs`: functions on `&mut SqliteConnection`, no rules, redacting `Debug` on
   the rows. `contact_point` functions take an owner enum (`Person(Id)` / `Company(Id)`), so #55 reuses them as is.
   User text only ever reaches SQL as a bound value; the sort column comes from an enum.

### Text folding

7. `harvey_core::fold`: `fold(text)` = NFD, combining marks removed, lowercase, `’ ‘ ʼ` → `'`, `œ` → `oe`, `æ` → `ae`,
   whitespace runs → one space. Same rules as `ui/.../mentions/normalise.ts`, plus the two ligatures (« Lecœur » is found
   by `lecoeur`). It needs `unicode-normalization` as a direct dependency, pinned `=0.1.26`, already in `Cargo.lock`
   through other crates. #55, #57, #60 and #81 reuse it.
8. **Phone key**: digits only, with the French prefix brought to its national form: `+33 6 12 34 56 78`,
   `0033 6…`, `+33 (0)6…` and `06 12 34 56 78` all give `0612345678`. Other countries keep their digits
   (`+32 2 …` → `322…`). `value` keeps what the user typed, trimmed.

### Service (`harvey_core::contacts`)

9. `ContactService` with `person_list`, `person_get`, `person_create`, `person_update`, `person_archive`,
   `person_restore`, `person_delete`. The contact-point logic is written on an owner, not on a person, so #55 calls it.
10. **Quick search**: the query is folded and split on spaces; every word must be found in `search_name` or in an email
    key, in any order (`dupont élo` finds « Élodie Dupont »). A query made only of digits and phone punctuation
    (`+ . - ( ) /`, spaces) with at least 3 digits is also matched, as one number, against the phone keys. An empty
    query is no filter.
11. **List**: `archived` = `exclude` (default), `include` or `only`; sort by `name` (default), `created` or `updated`,
    both directions, always ending on `id` so pages are stable; `offset` + `limit` (default 100, 1 to 500); the answer
    has the page and the total. A row's email and phone are the primary one, else the first by position. A list never
    reads the notes.
12. **Nested contact points**: `contact_points` in an update is the **whole wanted list**. A point with an `id` is
    updated, one without is created, a stored one that is missing is deleted, and the order gives `position`. Leaving
    the field out changes no point. `expected_updated_at` guarantees that the list was built on the current version. An
    `id` that is not one of this person's points → `NotFound { entity: "contact_point" }`. At most 50 points.
13. **Primary switching**: if the list marks several points of a kind as primary, and exactly one of them was not
    primary before, that one wins and the others lose the flag, in the same transaction. Any other tie →
    `Validation { key: "contact_point.multiple_primary" }`. No primary at all is allowed.
14. **Errors point at the row**: `field` is `contact_points.<index>.<field>` (`contact_points.2.value`), which is the
    path the form kit (`mapAppErrorToForm`) expects. The names come from a bounded set (50 indexes × the field names),
    through the existing `intern`, never from input text.
15. **Versions**: the person's `updated_at` is the version of the whole record. Any effective change, contact points
    included, moves it. An update that changes nothing writes nothing and logs nothing, like `firm_profile_update`.
    Archiving an archived person (or restoring a live one) returns it unchanged. An archived person can be edited.
16. **`change_log`**: one `person` row per effective mutation, plus one `contact_point` row per created, changed or
    deleted point. `person` changes declare `.rich_text(&["notes"])`. The `create` and `delete` rows of a point
    hold its owner id (an `update` row only has the changed columns).
    The `person` row is written even when only points changed, so the UI refetches on `entity_changed` for `person`.
17. **Notes**: `RichText`, validated on input, `notes_text` derived in Rust, both columns `NULL` when empty.

### Hard delete

18. `person_delete(id)` is app-only (FR-169: MCP never hard-deletes): `PermissionDenied { resource: "person" }`
    otherwise. In one transaction:
    1. the row must exist, and no linked data may reference it → else `Conflict { key: "person.has_linked_data" }`;
    2. mentions of the person are redacted in every rich-text column (decision 20);
    3. contact points and the person are deleted;
    4. `change_log` diffs are nulled for the person **and for every contact point it ever had**, including those removed
       by an earlier update: their old rows hold an email or an address, and the point's id is found through its `create` or
       `delete` row, which has the owner id;
    5. a `hard_delete` row, without content, is recorded for the person and for each deleted point.
    A foreign-key refusal on the `DELETE` also maps to `person.has_linked_data`, so a check that a later issue forgets
    to register still ends in the right error.
19. **Linked-data registry**: `harvey_core::linked_data::LINKED_DATA`, a const table of `(target, table, column)`, the
    same pattern as `REF_USAGES`. Empty now; #56, #57, #71 append their columns. A test reads the real schema and fails
    if a foreign key to `person` or `company` is neither registered nor `contact_point` (owned).
20. **Rich-text column registry**: `harvey_core::richtext::RICH_TEXT_COLUMNS`, `(table, stem)`: `person.notes`,
    `company.notes`. The delete looks for documents that contain the id, calls `RichText::redact_mention`, rewrites both
    columns, moves `updated_at` and logs an `update` on that entity. A test fails if a table has an `x_json` / `x_text`
    pair that is not registered. An editor open on such a document gets `conflict.stale` on its next save, as for any
    other concurrent change.

### App

21. **Seven commands** in `commands/person.rs`, thin adapters, granted in `capabilities/main.json` only.
22. **`PersonMentionSource`** (label « Prénom Nom », archived flag) is registered in `startup::mention_registry()`, so
    `mention_resolve` answers `present` / `deleted` for persons. The `@` menu's search source belongs to the UI (#58).
23. **Rich text over IPC** is the BlockNote block array, as in `rich_text_rebase`. `RichTextDocument` moves from
    `harvey-app` to `harvey_core::richtext` so the domain types can hold it, and its `Debug`, which prints the document
    today, becomes redacting.
24. **Setting** `contacts.person_identity_fields_enabled`: `bool`, `Shared`, `Ui`, default `false`. The backend stores and
    returns the three identity fields whatever its value; #58 hides them.

### Privacy

25. No type holding personal data derives `Debug`: persons, rows, inputs, patches, contact points, and the list filter
    (its query is personal data). Errors and logs carry ids, field names and keys only.

## Out of scope

Company service (#55), affiliations (#56), clients (#57), screens and French messages for the new keys (#58), duplicate
detection (#60), FTS (#81).

Known limit: a document written **through MCP** is logged in full in the `change_log` of the entity that holds it
(#34 policy). If it mentions a person who is later hard-deleted, that old diff keeps the label. FR-08 only asks to redact
the diffs of the deleted entity; #113 will have to decide when MCP writes exist.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | back | Migration `0004_contacts`, `person` / `contact_point` repositories, schema tests, `docs/schema.md` | — |
| 2 | back (opus) | `fold`, domain types and validation, `ContactService`, registries, hard delete, setting, core tests | 1 |
| 3 | back | `person_*` commands, capability, `PersonMentionSource`, bindings, docs | 2 |

The tasks are sequential, on one node: there is nothing to run in parallel.

## Acceptance criteria

- From an empty database, the migration creates the three tables. Tests show that two owners, no owner, a second primary
  of the same kind and a malformed shape are refused by SQLite.
- Every rule of `api-contract.md` has a table-driven test. CRUD, nested points (add, update, remove, reorder, primary
  switch), archive / restore, stale version and no-op are tested on a temporary database with `FakeClock`.
- `Élodie` is found by `elodie`, `Lecœur` by `lecoeur`, an email by a part of it, `+33 6 12 34 56 78` by `06 12 34`.
- Hard delete: refused with linked data (test table), else no row and no diff is left that holds a value of the person,
  including a contact point removed earlier; mentions in another person's notes read « élément supprimé ».
- `Debug` of every type of decision 25, and every error, contains no field value (asserted).
- Seven commands in `bindings.ts` and in `main.json` only; the setting is in `SettingsValues`, `false` by default.
- Coverage ≥ 90 % on `harvey-core` and `harvey-db`; `lint-rust`, `test-rust`, SQL lint, migration checksums and the
  bindings check pass.
