# Schema and migrations

The schema of `harvey.sqlite` is the sum of the SQL files in `crates/harvey-db/migrations/`. How the runner applies
them is in [`database.md`](database.md#migrations). This page has the conventions every table follows, then the
tables, then the rules for writing migrations.

## Conventions

Every schema issue follows these and updates this page (NFR-09).

- **Every table is `STRICT`** (SQLite ≥ 3.37, bundled by sqlx). Column types are only `INTEGER`, `TEXT`, `REAL`,
  `BLOB` and `ANY`.
- **Primary key**: `id TEXT NOT NULL PRIMARY KEY`, a UUIDv7 in its canonical form (lowercase, hyphenated, 36
  characters; `harvey_db::id::Id`). Exceptions: singleton tables (a fixed key with a `CHECK`: `id INTEGER PRIMARY KEY`
  with `CHECK (id = 1)` for `maintenance`; a text key such as `CHECK (id = 'firm')` for a singleton that goes to
  `change_log`, whose `entity_id` is text), `settings` (the key is the primary key) and `change_log` (monotonic
  integer).
- **Audit columns**: every table has `created_at`, `updated_at` (`TEXT NOT NULL`), `created_by` and `updated_by`
  (`TEXT NOT NULL REFERENCES user (id)`). Archivable tables add `archived_at TEXT NULL`.
- **Instants** (`*_at`) are UTC, `YYYY-MM-DDTHH:MM:SS.sssZ`, fixed width, so text order is chronological order.
  **Calendar dates** (`*_date`) are local `YYYY-MM-DD`. A local date-time is never stored. Both are produced and parsed
  only by `harvey_db::time` (`UtcInstant`, `LocalDate`).
- **Units**: money in integer cents plus `currency TEXT NOT NULL DEFAULT 'EUR'` where it applies; durations in
  integer seconds (`*_s`); rates in cents per hour; quantities in integer thousandths (`*_milli`); VAT rates in basis
  points (`*_bp`).
- **Rich text**: `<field>_json TEXT` (a BlockNote document, `CHECK (json_valid(<field>_json))`) and
  `<field>_text TEXT` (the derived plain text).
- **Polymorphic owners**: one nullable foreign key column per owner type and an exactly-one `CHECK`; never
  `owner_type` / `owner_id`.
- **Booleans** are `INTEGER NOT NULL CHECK (x IN (0, 1))`. **Enums** are `TEXT NOT NULL CHECK (x IN (…))` when the
  spec closes the set.
- **No timestamps from SQL**: no `DEFAULT CURRENT_TIMESTAMP`, no timestamp triggers. Services set them from the
  `Clock`, so `FakeClock` controls them in tests.
- **Search columns**: a text that is searched or sorted without accents or case has a column filled in Rust
  (`search_name`, `value_key`). SQL never folds text for them: `NOCASE` only folds ASCII case, and no accent.
- **Constraint names are stable** (`DbError` and the constraint-to-error mapping rely on them):
  `CONSTRAINT ck_<table>_<column>[_<rule>] CHECK (…)`; indexes `ix_<table>_<columns>`; unique indexes
  `ux_<table>_<columns>`. A `UNIQUE` table constraint is written as a named unique index.
- **Seeds are literals**: seed ids and instants are fixed, so every install gets the same rows. The seed instant is
  `2026-01-01T00:00:00.000Z`; the seeded user id is `0190a5c0-0000-7000-8000-000000000001` (`SEEDED_USER_ID`).
- **Documented exceptions** to the audit columns: `change_log` (`at` and `user_id` play that role), `maintenance`
  (written by the lock code, not by a user; it has `updated_at` only).

## Tables

### `user`

The people who can author changes. One row in v1, seeded by `0001_base.sql`; every `created_by` / `updated_by` that
v1 code writes is `SEEDED_USER_ID` (multi-user later, §1.4).

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT` | Primary key, UUIDv7. |
| `display_name` | `TEXT NOT NULL` | |
| `email` | `TEXT NULL` | |
| `is_active` | `INTEGER NOT NULL` | Default `1`; `ck_user_is_active`: `0` or `1`. |
| `created_at`, `updated_at` | `TEXT NOT NULL` | UTC instants. |
| `created_by`, `updated_by` | `TEXT NOT NULL` | Foreign keys to `user (id)`. |

Seed: `SEEDED_USER_ID`, `'Utilisateur'`, no email, active, both audit users the row itself (self-reference), both
instants `2026-01-01T00:00:00.000Z`.

### `settings`

Key-value store for the settings that live in the database. Keys come from the settings registry (#37); there are no
seed rows, defaults live in the registry.

| Column | Type | Notes |
| --- | --- | --- |
| `key` | `TEXT` | Primary key. |
| `value_json` | `TEXT NOT NULL` | `ck_settings_value_json`: valid JSON. |
| audit columns | | As above. |

### `change_log`

Append-only change feed. Rows are never updated, except for the redaction of a hard-deleted entity (FR-08).
Exceptions to the conventions: the key is an integer, and `at` / `user_id` replace the audit columns.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT`: monotonic, never reused while the database lives. |
| `entity` | `TEXT NOT NULL` | Entity (table) name, e.g. `person`. |
| `entity_id` | `TEXT NOT NULL` | No foreign key: entities are hard-deleted, their log rows stay (redacted). |
| `action` | `TEXT NOT NULL` | Open set (`create`, `update`, `archive`, `restore`, `delete`, and feature actions such as `convert`, `issue`), validated in Rust. |
| `source` | `TEXT NOT NULL` | `ck_change_log_source`: `app`, `mcp` or `widget`. |
| `user_id` | `TEXT NOT NULL` | Foreign key to `user (id)`. |
| `at` | `TEXT NOT NULL` | UTC instant. |
| `before_json`, `after_json` | `TEXT NULL` | `ck_change_log_before_json`, `ck_change_log_after_json`: `NULL` or valid JSON. |

Indexes: `ix_change_log_entity_entity_id_id (entity, entity_id, id)`, `ix_change_log_at (at)`,
`ix_change_log_source_id (source, id)`.

> **`max(id)` can go down after a restore, but an id is never used twice.** A restore brings back the rows of the backup,
> and raises the `AUTOINCREMENT` counter (`sqlite_sequence`) to the live one if that was higher
> ([Restore copy](database.md#restore-copy)). A consumer that remembers "the last id I saw" (the change feed, #36) must
> handle a maximum that is lower than its own.

### `maintenance`

The singleton row the maintenance lock and the generation counter use (#35). Exception: no `created_*` / `*_by`
columns.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `INTEGER` | Primary key; `ck_maintenance_id`: always `1`. |
| `state` | `TEXT NOT NULL` | `ck_maintenance_state`: `idle`, `migrating` or `restoring`. |
| `started_at` | `TEXT NULL` | UTC instant. |
| `generation` | `INTEGER NOT NULL` | Default `0`. |
| `updated_at` | `TEXT NOT NULL` | UTC instant. |

Seed: `(1, 'idle', NULL, 0, '2026-01-01T00:00:00.000Z')`.

Semantics (see [`database.md`](database.md#maintenance-lock-and-generation)):

- `state` is `idle` except while Harvey.app holds the maintenance lock for a migration (`migrating`) or a restore
  (`restoring`). The holder writes it after taking the lock, and sets it back to `idle` before releasing the lock.
  A non-idle row with the lock free is **stale** (the holder crashed): clients report maintenance until app startup
  recovery resets it.
- `started_at` is when the running operation began; `NULL` when idle.
- `generation` goes up by one at the end of every migration and restore (`max(before, current) + 1`, so a restore that
  brings back an older value still moves it forward). A process whose connections were opened at another generation
  closes and reopens them. It is not `PRAGMA data_version`, which changes on every write.
- `updated_at` is the time of the last change of state.
- Only the holder (`MaintenanceGuard`, `recover`) writes the row, as an upsert, so a missing row is re-inserted.
  Clients only read it; they treat a missing row as idle at generation 0.

### `ref_value`

The values of the 13 configurable reference lists (SPEC §3.2, #39), from `0002_ref_value.sql`. The rules (labels,
defaults, semantics, deletion) live in `harvey_core::reference::ReferenceService`; the SQL in
`harvey_db::repos::ref_value`. The French defaults (Appendix A) are seeded by the service at first start, not by the
migration: their ids are runtime UUIDv7s and each value gets a `change_log` `create`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT` | Primary key, UUIDv7. |
| `list` | `TEXT NOT NULL` | `ck_ref_value_list`: one of the 13 lists (`prospect_status`, `client_status`, `matter_status`, `invoice_status`, `provision_status`, `practice_area`, `note_type`, `party_role`, `affiliation_role`, `event_type`, `prospect_source`, `activity`, `payment_method`). |
| `label` | `TEXT NOT NULL` | `ck_ref_value_label`: 1 to 100 characters (the service trims). Unique per list, ASCII case folded (`ux_ref_value_list_label`); the service also folds the rest of Unicode. |
| `code` | `TEXT NULL` | `ck_ref_value_code`: `NULL` or 1 to 10 of `[A-Z0-9]`. Unique per list (`ux_ref_value_list_code`). Editable on `practice_area` only; fixed on `payment_method`; `NULL` elsewhere. |
| `color` | `TEXT NOT NULL` | `ck_ref_value_color`: one of the 10 `liste` tokens (`bordeaux`, `rouille`, `ocre`, `olive`, `sauge`, `pin`, `ardoise`, `indigo`, `prune`, `taupe`). |
| `position` | `INTEGER NOT NULL` | `ck_ref_value_position`: `>= 0`. 0-based; contiguous after a reorder; a new value goes at `max + 1`. |
| `semantic` | `TEXT NULL` | `ck_ref_value_semantic`: required on the 5 status lists, from that list's set; `NULL` on the others. Immutable. |
| `is_default` | `INTEGER NOT NULL` | `ck_ref_value_is_default`: `0` or `1`. At most one per list (`ux_ref_value_list_default`); the service keeps exactly one, and it is active. |
| `active` | `INTEGER NOT NULL` | Default `1`; `ck_ref_value_active`: `0` or `1`. |
| audit columns | | As above. |

Indexes: `ux_ref_value_list_label (list, label COLLATE NOCASE)`, `ux_ref_value_list_code (list, code) WHERE code IS NOT
NULL`, `ux_ref_value_list_default (list) WHERE is_default = 1`, `ix_ref_value_list_position (list, position)`.

Semantics per status list:

| List | Semantics |
| --- | --- |
| `prospect_status` | `open`, `converted`, `lost` |
| `client_status` | `active`, `inactive`, `former` |
| `matter_status` | `open`, `closed` |
| `invoice_status` | `draft`, `issued`, `partially_paid`, `paid`, `cancelled` |
| `provision_status` | `requested`, `partial`, `received`, `cancelled` |

`ck_ref_value_semantic` tests `semantic IS NOT NULL` before the per-list `IN`: `NULL IN (…)` is `NULL`, and a `CHECK`
that evaluates to `NULL` passes, so without it a status value could have no semantic.

`ux_ref_value_list_label` carries `-- noqa: PRS`: sqlfluff cannot parse `COLLATE` in an index column.

**FR-14.** `ReferenceService` has no "set status" operation. A record's status is a column that references
`ref_value` (template below); its service moves it through computed transitions on the semantics (#94/#95), with
`reference::values_with_semantic` and `reference::default_for`.

#### Referencing-column template

A column `<table>.<col>` whose values must come from list `<list>` (for example `matter.status_id` from
`matter_status`) gets a foreign key and two triggers. The triggers go in a `_triggers` migration (sqlfluff cannot
parse them):

```sql
-- In the table:
<col> TEXT NULL REFERENCES ref_value (id) ON DELETE RESTRICT,

-- In NNNN_<table>_triggers.sql:
CREATE TRIGGER trg_<table>_<col>_list_insert BEFORE INSERT ON <table>
WHEN NEW.<col> IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.<col>) IS NOT '<list>'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_<table>_<col>_list_update BEFORE UPDATE OF <col> ON <table>
WHEN NEW.<col> IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.<col>) IS NOT '<list>'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;
```

- A value of another list (or an id that is no value) is refused with `RAISE(ABORT, 'ref.wrong_list')`. `DbError`
  keeps a trigger's message only when it is a dotted lowercase key (`^[a-z_]+(\.[a-z_]+)+$`); `CoreError` maps it to
  `Validation { field: "trigger", key: "ref.wrong_list" }`. A service that checks first uses
  `reference::ensure_in_list`, which gives `Validation { field: "ref_value", key: "ref.wrong_list" }`. When the user
  chooses the value, it uses `reference::in_tx::ensure_selectable` instead: it names the field, and also refuses a
  deactivated value that is new or changed (`ref.inactive`). A record with several list columns checks them together
  with `reference::in_tx::ensure_assignable`, which skips a column that keeps its value.
- `ON DELETE RESTRICT` keeps a referenced value. SQLite reports that violation as a trigger failure (1811);
  `DbError` maps it back to the foreign-key code (787), so it reaches the services as
  `Validation { field: "foreign_key", key: "validation.reference_missing" }`.
- Register the column in `harvey_core::reference::REF_USAGES` (`RefUsage { table, column, list }`): `in_use` and the
  delete rule (`Conflict { key: "ref.in_use" }`) only see registered columns. `tests/schema_registries.rs` fails on a
  foreign key that is missing.
- Tested on the test-only `ref_holder` table (`crates/harvey-core/tests/common/mod.rs`).

### `firm_profile`

The firm's identity, a singleton (SPEC §7.2, #43), from `0003_firm_profile.sql`. The rules (trimming, SIREN / SIRET /
VAT checks, optimistic concurrency, `change_log`) live in `harvey_core::settings::SettingsService`
(`firm_profile_get` / `firm_profile_update`); the SQL in `harvey_db::repos::firm_profile`. The migration inserts the
only row, `firm`, so a read always finds it; every `CHECK` below mirrors a service rule and is a safety net, never the
first line.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT` | Primary key; `ck_firm_profile_id`: always `'firm'` (also the `change_log` `entity_id`). |
| `name` | `TEXT NULL` | `ck_firm_profile_name`: `NULL` or 1 to 200 characters. |
| `address_line1`, `address_line2` | `TEXT NULL` | `ck_firm_profile_address_line1` / `_line2`: `NULL` or 1 to 200 characters. |
| `postal_code` | `TEXT NULL` | `ck_firm_profile_postal_code`: `NULL` or 1 to 20 characters. |
| `city` | `TEXT NULL` | `ck_firm_profile_city`: `NULL` or 1 to 100 characters. |
| `country` | `TEXT NOT NULL` | Default `'FR'`; `ck_firm_profile_country`: two uppercase letters (ISO 3166-1 alpha-2). |
| `siren` | `TEXT NULL` | `ck_firm_profile_siren`: `NULL` or 9 digits (the Luhn check is the service's). |
| `siret` | `TEXT NULL` | `ck_firm_profile_siret`: `NULL` or 14 digits. |
| `vat_number` | `TEXT NULL` | `ck_firm_profile_vat_number`: `NULL` or `FR` + 11 digits. |
| `bar` | `TEXT NULL` | `ck_firm_profile_bar`: `NULL` or 1 to 100 characters. |
| `vat_regime` | `TEXT NOT NULL` | Default `'cash'`; `ck_firm_profile_vat_regime`: `cash`, `debit` or `franchise`. |
| `mediator`, `payment_terms` | `TEXT NULL` | `ck_firm_profile_mediator` / `_payment_terms`: `NULL` or 1 to 1000 characters. |
| `late_rate_bp` | `INTEGER NULL` | `ck_firm_profile_late_rate_bp`: `NULL` or ≥ 0 (basis points). |
| `created_at`, `updated_at`, `created_by`, `updated_by` | | The usual audit columns. `updated_at` is the version a client sends back to update. |

Seed: `('firm', country 'FR', vat_regime 'cash', every optional column NULL, timestamps '2026-01-01T00:00:00.000Z',
the seeded user)`. An empty text is stored as `NULL`, which is why the length `CHECK`s start at 1.

### `person`, `company`, `contact_point`

Contacts (SPEC §7.2, #54), from `0004_contacts.sql`. The rules (trimming, formats, primary switching, hard delete,
`change_log`) live in `harvey_core::contacts::ContactService` (#55 for companies); the SQL in
`harvey_db::repos::person`, `harvey_db::repos::company` and `harvey_db::repos::contact_point`. The `CHECK`s mirror the
service rules and are a safety net. A company's registered address is an `address` contact point labelled
« Siège social ».

`person` (audit columns and `archived_at` included):

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT` | Primary key, UUIDv7. |
| `civility` | `TEXT NULL` | `ck_person_civility`: `monsieur` or `madame`. |
| `first_name` | `TEXT NULL` | 1 to 100 characters. |
| `last_name` | `TEXT NOT NULL` | 1 to 100 characters. |
| `birth_date` | `TEXT NULL` | `YYYY-MM-DD` shape; the service checks that the date exists and is not in the future. |
| `birth_place`, `profession` | `TEXT NULL` | 1 to 200 characters. |
| `nationality` | `TEXT NULL` | 1 to 100 characters. |
| `notes_json`, `notes_text` | `TEXT NULL` | Rich text. |
| `search_name` | `TEXT NOT NULL` | Folded `last_name first_name`. |

Indexes: `ix_person_search_name_id`, `ix_person_created_at_id`, `ix_person_updated_at_id`: one per sort, each ending
on `id` like the list order.

`company` (audit columns and `archived_at` included):

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT` | Primary key, UUIDv7. |
| `name` | `TEXT NOT NULL` | 1 to 200 characters. |
| `legal_form` | `TEXT NULL` | 1 to 100 characters. |
| `siren`, `siret` | `TEXT NULL` | 9 and 14 digits (no checksum in SQL). |
| `vat_number` | `TEXT NULL` | Two letters then 2 to 12 of `[A-Z0-9]`. |
| `website` | `TEXT NULL` | 1 to 2048 characters. |
| `notes_json`, `notes_text` | `TEXT NULL` | Rich text. |
| `search_name` | `TEXT NOT NULL` | Folded `name`. |

Indexes: `ix_company_search_name_id`; `ix_company_siren` and `ix_company_siret`, partial on `IS NOT NULL`, from
`0009_company_identifier_indexes.sql`, for the duplicate check (#60, `harvey_db::repos::duplicate`). No unique index:
a duplicate is a warning, never refused.

`contact_point` (audit columns included):

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT` | Primary key, UUIDv7. |
| `person_id`, `company_id` | `TEXT NULL` | Owner: exactly one (`ck_contact_point_owner`), both `ON DELETE RESTRICT`. |
| `kind` | `TEXT NOT NULL` | `email`, `phone`, `address` or `other`. |
| `label` | `TEXT NULL` | 1 to 100 characters. |
| `value` | `TEXT NULL` | Required unless `address`: email up to 254 characters, phone 50, other 500. |
| `value_key` | `TEXT NULL` | Normalised email or phone, for search; `NULL` on the other kinds. |
| `address_line1`, `address_line2` | `TEXT NULL` | 1 to 200 characters; `address` only. |
| `postal_code`, `city` | `TEXT NULL` | 1 to 20 and 1 to 100 characters; `address` only. |
| `country` | `TEXT NULL` | Two uppercase letters; required on `address`, `NULL` elsewhere. No default. |
| `is_primary` | `INTEGER NOT NULL` | `0` or `1`. |
| `position` | `INTEGER NOT NULL` | `>= 0`; the order within the owner. |

`ck_contact_point_shape` ties the address columns and `value` to `kind`. Indexes:
`ux_contact_point_person_id_kind` and `ux_contact_point_company_id_kind` (one primary per owner and kind),
`ix_contact_point_person_id_position`, `ix_contact_point_company_id_position`, `ix_contact_point_kind_value_key`.

### `person_company`

The affiliations of persons with companies (SPEC §7.2 and « Rattachement », #56), from `0005_person_company.sql` and
`0006_person_company_triggers.sql`. The rules (role, periods and their overlap, primary contact, `active`, hard delete)
live in `harvey_core::contacts`; the SQL in `harvey_db::repos::person_company`. A link is deleted, never archived:
there is no `archived_at`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT` | Primary key, UUIDv7. |
| `person_id`, `company_id` | `TEXT NOT NULL` | Foreign keys, `ON DELETE RESTRICT`. They never change. |
| `role_id` | `TEXT NOT NULL` | A value of `affiliation_role`: foreign key `ON DELETE RESTRICT` and the two `ref.wrong_list` triggers. |
| `start_date`, `end_date` | `TEXT NULL` | `YYYY-MM-DD` shape (`ck_person_company_start_date` / `_end_date`); `ck_person_company_end_date_order`: `end_date >= start_date`. Both days are included; a missing date is open-ended. |
| `is_primary_contact` | `INTEGER NOT NULL` | `0` or `1`. |
| audit columns | | As above. |

Indexes: `ix_person_company_person_id`, `ix_person_company_company_id`, `ix_person_company_role_id` and
`ux_person_company_company_id` (partial: one primary contact per company). `active` is computed at read time, never
stored. No constraint covers the overlap of periods: the service checks it, inside a `BEGIN IMMEDIATE` transaction.

### `client`

Clients and prospects (SPEC §7.2, #57): one record per person or company, at a stage, from `0007_client.sql` and
`0008_client_triggers.sql`. The SQL is in `harvey_db::repos::client`. The `CHECK`s mirror the service rules and are a
safety net. Audit columns and `archived_at` included.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT` | Primary key, UUIDv7. |
| `person_id`, `company_id` | `TEXT NULL` | The contact: exactly one (`ck_client_contact`), both `ON DELETE RESTRICT`. |
| `stage` | `TEXT NOT NULL` | `prospect` or `client`. |
| `prospect_status_id` | `TEXT NULL` | `prospect_status`. Required on a prospect; kept after conversion. |
| `client_status_id` | `TEXT NULL` | `client_status`. Required on a client, `NULL` on a prospect. |
| `lost_reason` | `TEXT NULL` | 1 to 500 characters. That a `lost` status asks for it is the service's rule. |
| `source_id` | `TEXT NULL` | `prospect_source`. |
| `expected_area_id` | `TEXT NULL` | `practice_area`. |
| `first_contact_date` | `TEXT NULL` | `YYYY-MM-DD`. |
| `converted_at` | `TEXT NULL` | UTC instant of the conversion; `NULL` on a prospect. |
| `short_code` | `TEXT NULL` | 1 to 10 of `[A-Z0-9]`. |
| `is_professional` | `INTEGER NOT NULL` | `0` or `1`. |
| `billing_name` | `TEXT NULL` | 1 to 200 characters. |
| `billing_address_line1`, `billing_address_line2` | `TEXT NULL` | 1 to 200 characters. |
| `billing_postal_code`, `billing_city` | `TEXT NULL` | 1 to 20 and 1 to 100 characters. |
| `billing_country` | `TEXT NULL` | Two uppercase letters. |
| `billing_siren` | `TEXT NULL` | 9 digits (no checksum in SQL). |
| `billing_vat_number` | `TEXT NULL` | Two letters then 2 to 12 of `[A-Z0-9]`. |
| `mcp_excluded` | `INTEGER NOT NULL` | `0` or `1`. |

The five address columns go together (`ck_client_billing_address`): a country if and only if another of them is set.
An empty billing column follows the contact and is resolved when read, never copied. `ck_client_stage_fields` ties
`prospect_status_id`, `client_status_id` and `converted_at` to `stage`.

Indexes, all unique and partial, archived records included: `ux_client_person_id`, `ux_client_company_id`,
`ux_client_short_code`. The four list columns follow the
[referencing-column template](#referencing-column-template).

### `numbering_scheme`, `numbering_counter`

Reference numbering (SPEC §3.4, FR-137, #69), from `0010_numbering.sql`. The SQL is in `harvey_db::repos::numbering`,
the rules in `harvey_core::numbering`.

`numbering_scheme`: one row per scheme ever saved. A change deactivates the row and inserts another; audit columns
included.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT` | Primary key, UUIDv7. The seeded matter scheme is `0190a5c0-0000-7000-8000-000000000002`. |
| `target` | `TEXT NOT NULL` | `matter` or `invoice`. |
| `pattern` | `TEXT NOT NULL` | 1 to 100 characters (grammar: SPEC Appendix B). |
| `reset` | `TEXT NOT NULL` | `never`, `yearly` or `monthly`. |
| `scope` | `TEXT NOT NULL` | `global` or `practice_area`; an invoice scheme is `global`. |
| `active` | `INTEGER NOT NULL` | `0` or `1`; one active scheme per target (`ux_numbering_scheme_target_active`). |

The seed is the matter scheme `{YYYY}-{SEQ:4}`, `yearly`, `global`. There is no invoice scheme yet (#94).

`numbering_counter`: the primary key is (`scheme_id`, `period_key`, `scope_key`); audit columns included.

| Column | Type | Notes |
| --- | --- | --- |
| `scheme_id` | `TEXT NOT NULL` | `numbering_scheme`, `ON DELETE RESTRICT`. |
| `period_key` | `TEXT NOT NULL` | `''` (never reset), `YYYY` or `YYYY-MM`. |
| `scope_key` | `TEXT NOT NULL` | A `ref_value.id` or `''`. No foreign key: `''` is no id, and a counter must not stop the deletion of an unused area. |
| `next_value` | `INTEGER NOT NULL` | At least 1. |

The schemes of a target with the same `reset` and `scope` count together: the next value of a period and scope key is
the highest `next_value` of their rows, or 1. A write goes to the row of the active scheme.

### `matter`

Matters (SPEC §7.2, #70), from `0011_matter.sql` and `0012_matter_triggers.sql`. The SQL is in
`harvey_db::repos::matter`. The `CHECK`s mirror the service rules and are a safety net. Audit columns and `archived_at`
included.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT` | Primary key, UUIDv7. |
| `reference` | `TEXT NOT NULL` | 1 to 200 characters. Unique, archived matters included (`ux_matter_reference`). |
| `client_id` | `TEXT NOT NULL` | `client`, `ON DELETE RESTRICT`. Never changes. |
| `title` | `TEXT NOT NULL` | 1 to 200 characters. |
| `search_title` | `TEXT NOT NULL` | The folded title, a line feed, the folded reference, written by the service: the search and the sort by title. The line feed puts « Divorce » before « Divorce Martin ». |
| `practice_area_id` | `TEXT NULL` | `practice_area`. |
| `status_id` | `TEXT NOT NULL` | `matter_status`. |
| `opened_date` | `TEXT NOT NULL` | `YYYY-MM-DD`. |
| `closed_at` | `TEXT NULL` | UTC instant, set by the service when the status is `closed`. No `CHECK`: SQL cannot read a semantic. |
| `summary_json`, `summary_text` | `TEXT NULL` | Rich text. |
| `mcp_excluded` | `INTEGER NOT NULL` | `0` (default) or `1`. |

Indexes: `ux_matter_reference` (also what the number generator looks up), `ix_matter_client_id`,
`ix_matter_status_id`, `ix_matter_archived_at` (archived matters only, so that no query of the live ones, nearly all of them,
uses it). The two list columns follow the
[referencing-column template](#referencing-column-template).

### `matter_party`

The parties of a matter (SPEC §7.2, FR-22, #71), from `0013_matter_party.sql` and `0014_matter_party_triggers.sql`. The
SQL is in `harvey_db::repos::matter_party`. The `CHECK`s mirror the service rules and are a safety net. A party is
deleted, never archived: there is no `archived_at`. Audit columns included.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT` | Primary key, UUIDv7. |
| `matter_id` | `TEXT NOT NULL` | `matter`, `ON DELETE RESTRICT`. Never changes. |
| `person_id`, `company_id` | `TEXT NULL` | `ON DELETE RESTRICT`. |
| `free_name` | `TEXT NULL` | 1 to 200 characters. Exactly one of the three owner columns is set (`ck_matter_party_owner`), and it can change. |
| `role_id` | `TEXT NOT NULL` | A value of `party_role`: foreign key `ON DELETE RESTRICT` and the two `ref.wrong_list` triggers. |
| `court`, `chamber`, `case_number`, `other_references` | `TEXT NULL` | Lengths are the service's rule. `case_number` is free text (n° RG, n° de parquet, foreign numbers). |
| `notes_json`, `notes_text` | `TEXT NULL` | Rich text. |
| `position` | `INTEGER NOT NULL` | `>= 0`; the order within the matter. A new party goes last and a removal leaves a gap. |

Indexes: `ix_matter_party_matter_id`, `ix_matter_party_person_id`, `ix_matter_party_company_id`,
`ix_matter_party_role_id`, and two partial unique ones, `ux_matter_party_matter_id_person_id_role_id` and
`ux_matter_party_matter_id_company_id_role_id`: a person or a company has a role once on a matter. Free names are not
covered. Because the owner can change, `repos::matter_party::logged_ids` also reads the `update` rows of `change_log`.

### `note`

Notes, the interaction log (SPEC §7.2, FR-50, #77), from `0015_note.sql` and `0016_note_triggers.sql`. The SQL is in
`harvey_db::repos::note`. The `CHECK`s mirror the service rules and are a safety net. A note is deleted, never archived:
there is no `archived_at`. Audit columns included.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `TEXT` | Primary key, UUIDv7. |
| `client_id` | `TEXT NULL` | `client`, `ON DELETE RESTRICT`. A note names a client, a matter or both (`ck_note_owner`). |
| `matter_id` | `TEXT NULL` | `matter`, `ON DELETE RESTRICT`. With a `client_id`, a matter of that client (triggers). |
| `type_id` | `TEXT NOT NULL` | A value of `note_type`: foreign key `ON DELETE RESTRICT` and the two `ref.wrong_list` triggers. |
| `occurred_at` | `TEXT NOT NULL` | UTC instant. |
| `duration_s` | `INTEGER NULL` | `>= 0` (`ck_note_duration_s`). The service stores 0 as `NULL`. |
| `title` | `TEXT NOT NULL` | Default `''`; at most 200 characters. |
| `body_text`, `body_json` | `TEXT NULL` | Rich text. The last columns of the table, after the audit ones: SQLite reads a row from its start, so a list does not go through the long bodies to reach a date. |

`trg_note_matter_client_insert` and `trg_note_matter_client_update` (on `client_id` and `matter_id`) raise
`note.matter_client_mismatch`. The client of a matter never changes (#70), so `matter` needs no trigger.

Indexes: `ix_note_matter_id_occurred_at_id` and `ix_note_client_id_occurred_at_id`, both `occurred_at DESC, id DESC`
after the owner, the order of the list; `ix_note_type_id`.

The list (`repos::note::list`) is paged by a keyset on `(occurred_at, id)`, with no total, and reads the first 300
characters of `body_text`, never a body. A client with the notes of its matters reads both owner indexes, then sorts.
Without a client, a matter or a type, it scans the table and sorts it.

## Writing a migration

**Never edit a released migration; add a new one.**

A migration that has been merged to `main` may already have run on a user's database. Changing it does not change
that database, so two installs would end up with different schemas under the same version number. Fix a mistake with
a new migration that alters the schema forward.

## Files

- One file is one schema version: `NNNN_description.sql`, 4 digits starting at `0001`, contiguous, no gap, no
  duplicate; the description is `[a-z0-9_]+`. Example: `0005_notes_fts5.sql`. `PRAGMA user_version` holds the number
  of the last migration applied.
- `build.rs` embeds every file (`MIGRATIONS`) and sets `LATEST_SCHEMA_VERSION` to the last number (0 when there are
  none). A bad name, a duplicate, a gap or a list that does not start at `0001` fails the build. Only `CHECKSUMS` and
  hidden files (`.gitkeep`, a Finder `.DS_Store`, editor swap files: all ignored) may sit next to the migrations.
- `CREATE VIRTUAL TABLE … USING fts5` and `CREATE TRIGGER` statements go in their own files whose description ends in
  `_fts5` or `_triggers`: sqlfluff cannot parse them and skips those files (see [`dev-setup.md`](dev-setup.md)).
  Every other migration must pass `scripts/sqlfluff.sh lint`.

## Content rules

The runner owns the transaction, the version and the foreign-key mode. `harvey_db::migrate::validate` refuses, before
anything runs (`DbError::Other("db.migration_invalid")`), a statement that starts with:

- `BEGIN`, `COMMIT`, `END`, `ROLLBACK`, `SAVEPOINT`, `RELEASE` (any transaction statement);
- `PRAGMA user_version`, `PRAGMA foreign_keys`;
- `VACUUM`, `ATTACH`, `DETACH`.

The `BEGIN … END` body of a `CREATE TRIGGER` is allowed. A migration may rebuild a table (create, copy, drop, rename):
it runs with `foreign_keys = OFF`, and `PRAGMA foreign_key_check` must find no violation once it is done.

Migrations are deterministic, so every install gets the same rows: rows they insert never use `random()`,
`datetime('now')` or `CURRENT_TIMESTAMP`, and seed ids are fixed literals. This is a review rule, not a machine check;
column `DEFAULT`s are not affected.

## `CHECKSUMS`

`migrations/CHECKSUMS` lists the SHA-256 of every migration in `sha256sum` format (`<64 hex>  NNNN_name.sql`), in
version order, under a comment header. `crates/harvey-db/tests/checksums.rs` fails when a listed file is missing or
no longer matches its line, when a migration is not listed, or when the lines are out of order. Editing a migration
therefore also means editing `CHECKSUMS`, which shows in review.

Adding a migration:

1. Write `NNNN_description.sql` with the next number; run `scripts/sqlfluff.sh fix` on it (the pre-commit hook does
   too) until it is final.
2. Run `scripts/migration-checksums.sh`. It appends a line for each file not listed yet and never rewrites an
   existing line; it refuses a new file that sorts before the last listed one.
3. Add a test from each released schema (`harvey_db::migrate::testing::migrated_to`, see
   [`database.md`](database.md#testing-from-each-released-schema)).
