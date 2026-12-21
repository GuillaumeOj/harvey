# Firm profile: table, service, commands and Settings › Général (#43)

Spec refs: §7.1, §7.2 `firm_profile`, FR-141 (Général), FR-150, FR-94 (VAT regime values), FR-96, §10
`firm_profile_get` / `firm_profile_update`. It depends on #34 (service skeleton, `change_log`, redaction) and #42
(settings window, sections registry, `SettingRow`, `capabilities/settings.json`). Both are closed and merged. #41
(form kit) is merged too. The integration branch starts at `5190c8a`.

## Goal

The firm's identity is stored once, in a singleton `firm_profile` row. `SettingsService` reads and updates it, with
validation, optimistic concurrency and a `change_log` row. Two typed commands expose it to the settings window only.
The **Général** section of the settings window edits the identity fields (name, address, SIREN, SIRET, VAT number,
bar) with autosave. Its form is a reusable component, so the onboarding step (#46) can mount it.

## Design first

`ux` writes `design/general-ux.md` from `ux-brief.md`, then hands off to `ui`. `ui` builds the frames in the shared
**Harvey.figcraft** on Google Drive, on a new page named `Settings · Général`, never in a `.figcraft` file in the
repo. The frames are hi-fi, light and dark, and use the `Harvey · Couleurs` / `Harvey · Dimensions` variables, the
Brand guide components and the #42 settings window frames (generic section layout, row states). `ui` exports PNGs
under `design/` and writes `design/README.md` (element → token or class, WCAG AA contrast table). I check the design,
then you validate it, and only then does the UI task start. `back` does not depend on the design and starts at once.

## Decisions

1. **Table.** Migration `0003_firm_profile.sql`, `STRICT`, as the issue gives it:
   - `id TEXT NOT NULL PRIMARY KEY` with `CONSTRAINT ck_firm_profile_id CHECK (id = 'firm')`. The issue and §7.1 ask
     for a fixed text key. `docs/schema.md` currently says singletons use `INTEGER … CHECK (id = 1)` (the
     `maintenance` table); the convention is widened to "a fixed key with a `CHECK`", and a text key is preferred for
     an entity that goes to `change_log` (its `entity_id` is `firm`).
   - `name`, `address_line1`, `address_line2`, `postal_code`, `city`, `country` (`NOT NULL DEFAULT 'FR'`), `siren`,
     `siret`, `vat_number`, `bar`, `mediator`, `payment_terms`: `TEXT NULL` except `country`.
   - `vat_regime TEXT NOT NULL DEFAULT 'cash'` with `CHECK (vat_regime IN ('cash', 'debit', 'franchise'))`.
   - `late_rate_bp INTEGER NULL` with `CHECK (late_rate_bp IS NULL OR late_rate_bp >= 0)`.
   - Audit columns `created_at`, `updated_at`, `created_by`, `updated_by` (→ `user.id`).
   - Defence-in-depth `CHECK`s that mirror the service rules: lengths, `siren` 9 digits, `siret` 14 digits,
     `vat_number` `FR` + 11 digits, `country` two uppercase letters. Exact limits are in `api-contract.md`.
   - The migration inserts the row `('firm', …)` with every optional field `NULL`, `country = 'FR'`,
     `vat_regime = 'cash'`, timestamps `2026-01-01T00:00:00.000Z` and the seed user, like the `user` and
     `maintenance` seeds. `CHECKSUMS` gets its line (`scripts/migration-checksums.sh`), `.sqlx/` is refreshed, and
     `docs/schema.md` documents the table.
2. **Repository in `harvey-db`.** `crates/harvey-db/src/repos/firm_profile.rs`, like `ref_value.rs`: a
   `FirmProfileRow` (redacting `Debug`) and `get(conn)` / `update(conn, row)` functions on `&mut SqliteConnection`,
   so they run inside the caller's transaction. No rules there.
3. **Domain in `harvey-core`.** A new module `crates/harvey-core/src/settings/firm.rs` (or `firm/`), re-exported from
   `settings`:
   - `FirmProfile` (every column, `updated_at` included) and `FirmProfilePatch` (every editable field `Option`:
     `None` leaves it, `Some("")` clears it). Both derive serde + `specta::Type`. **Neither derives `Debug`**: `Debug`
     and `Display` print `FirmProfile { id: "firm" }` / `FirmProfilePatch { fields: [names set] }`, never a value.
     A test asserts no value appears.
   - `VatRegime` enum (`cash`, `debit`, `franchise`, snake_case).
   - The patch holds the six identity fields **and** `vat_regime`, `mediator`, `payment_terms`, `late_rate_bp`,
     so #92 adds only UI. `country` is in the patch too (ISO 3166-1 alpha-2, uppercased), even though Général shows
     it read-only as « France » for now (see 9).
4. **Validation** (pure functions, table-driven tests), on the merged result (stored row + patch):
   - Every text input is trimmed; an empty result is `NULL`. SIREN and SIRET also drop inner spaces (ASCII and
     no-break), so « 732 829 320 » is accepted and stored as digits. The VAT number is uppercased and loses its
     spaces.
   - `siren`: 9 digits and Luhn → else `Validation { field: "siren", key: "firm.siren_invalid" }`.
   - `siret`: 14 digits and Luhn, except La Poste (first 9 digits `356000000`: the digit sum is a multiple of 5) →
     else `firm.siret_invalid`. When `siren` is set, `siret` must start with it → `field: "siret"`,
     `key: "firm.siret_siren_mismatch"`.
   - `vat_number`: `FR` + 2-digit key + 9 digits, with key = `(12 + 3 × (SIREN mod 97)) mod 97` computed on the
     embedded 9 digits → else `firm.vat_number_invalid`. When `siren` is set the embedded number must equal it →
     `field: "vat_number"`, `key: "firm.vat_siren_mismatch"`. **Only French VAT numbers are accepted** (Harvey is
     for French firms; a foreign form is `firm.vat_number_invalid`).
   - `late_rate_bp ≥ 0` → else `firm.late_rate_invalid`. `vat_regime` is an enum, so serde refuses an unknown value.
   - Length limits → `field: <name>`, `key: "firm.too_long"`. `country` not two letters → `firm.country_invalid`.
   - The check order is fixed (field order of the table), and the first error is returned. Error payloads hold the
     field name and key only.
   - All fields stay optional (onboarding is skippable). Invoice issue (#94) will require more; not here.
5. **Service.** `SettingsService::firm_profile_get(ctx) -> FirmProfile` and
   `SettingsService::firm_profile_update(ctx, &FirmProfilePatch, expected_updated_at) -> FirmProfile`:
   - Update is app-only (`ensure_app`, as for settings).
   - One `ctx.write` transaction: read the row, `ensure_version(row.updated_at, expected)` (existing helper,
     `Conflict { key: "conflict.stale" }`), merge, validate, and if nothing changes return the row with no write and
     no `change_log` (as for settings). Otherwise write with `updated_at = tx.touch(prev)` and
     `updated_by` = the actor, and `tx.record(Change::update("firm_profile", "firm", before, after))`, sides being
     the full row's editable fields (values are in `change_log`, as for every entity; it is not a log).
   - A missing row (impossible after the migration) is `NotFound { entity: "firm_profile" }`.
   - **Conflict key: `conflict.stale`**, not `stale_update` as the issue writes it: `ensure_version` and the app's
     `AppError` test already use `conflict.stale`, and the UI has its message (`error.conflict`). #54 should align
     on the same key.
   - Nothing about the firm is logged (`tracing` gets the entity name and error key only).
6. **Commands.** `firm_profile_get() -> FirmProfile` and
   `firm_profile_update(patch: FirmProfilePatch, expected_updated_at: UtcInstant) -> FirmProfile`, thin adapters in
   `crates/harvey-app/src/commands/firm_profile.rs`, specta-typed, `Result<T, AppError>`. They are listed **only in
   `capabilities/settings.json`** (`allow-firm-profile-get`, `allow-firm-profile-update`); the capability checker test
   keeps "one command, one file". `ui/src/bindings.ts` is regenerated. Cross-window freshness comes for free: the
   `change_log` row makes the poller emit `entity_changed { entity: "firm_profile" }`.
7. **Reusable form.** `ui/src/settings/firm/FirmProfileForm.tsx` renders the identity fields from a `FirmProfile`
   and reports field saves through a callback. It knows nothing about commands. The Général section wraps it with
   the `firm_profile_get` / `firm_profile_update` query and mutation (`ui/src/settings/firm/useFirmProfile.ts`).
   #46 will wrap the same form with its onboarding commands. It has a `variant` prop (`settings` | `onboarding`),
   whose visual difference `ux` / `ui` decide.
8. **Autosave.**
   - A text field saves on blur, on `↩` or 600 ms after the last keystroke, like `SettingRow` (#42), with the same
     « Enregistré » feedback and the maintenance disabled state.
   - A save sends a patch with only the changed fields and the `updated_at` of the profile the form last received.
     Saves are serialised (one in flight; the next waits and uses the new `updated_at`), so the window never
     conflicts with itself. The response replaces the cached profile.
   - **SIREN, SIRET and VAT number save together**: a save in this group sends every dirty field of the group. So
     changing the SIREN while an old SIRET is stored shows the mismatch on SIRET, keeps the new SIREN in the field,
     and the next save of the group (SIRET fixed or cleared) sends both. No deadlock.
   - A `Validation` error shows the catalog message (`validation.firm.*`) under its field (`mapAppErrorToForm`
     style); the typed value stays in the field, unsaved.
   - A `Conflict` (the profile changed in another window, e.g. onboarding): refetch, show « Cet élément a été modifié
     entre-temps. » near the field, keep the user's unsaved value, and let the next save go against the fresh
     version. No silent overwrite of what the user did not touch.
   - An `entity_changed` for `firm_profile` refetches; fields being edited keep their unsaved value.
9. **Fields shown in Général**: name (« Nom du cabinet »), address (line 1, line 2, postal code, city; country shown
   as « France », not editable in this issue), SIREN, SIRET, VAT number (« N° de TVA intracommunautaire »), bar
   (« Barreau »). Labels, help texts, grouping and placeholders come from `ux`. `vat_regime`, `mediator`,
   `payment_terms` and `late_rate_bp` are not shown (#92).
10. **Catalog.** French messages for `validation.firm.siren_invalid`, `siret_invalid`, `siret_siren_mismatch`,
    `vat_number_invalid`, `vat_siren_mismatch`, `late_rate_invalid`, `too_long`, `country_invalid`, plus the
    section's labels and help texts. Copy from `ux`.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | ux | Général section UX spec (`design/general-ux.md`) | — |
| 2 | ui | Général hi-fi frames in Harvey.figcraft, exports and token map | 1 |
| 3 | back | `firm_profile` migration, repo, domain + validation, `SettingsService` methods, commands, capability, bindings | — |
| 4 | front | Général section, reusable `FirmProfileForm`, autosave, catalog | 2, 3 (design validated by you first) |

Module ownership, so the branches do not conflict:
- `back` owns `crates/**`, `capabilities/**`, `.sqlx/`, `docs/schema.md` and the regenerated `ui/src/bindings.ts`.
- `front` owns `ui/**` (except `bindings.ts`) and the catalog.
- `ux` and `ui` write only under this feature folder's `design/` (and `brand/` for a new asset, none expected).

## Acceptance criteria

- The design is produced in Harvey.figcraft and validated before task 4 starts.
- After migration from empty, `firm_profile` holds exactly the row `id = 'firm'`; inserting another id fails on
  `ck_firm_profile_id`.
- `firm_profile_get` / `firm_profile_update` are typed in `bindings.ts` and listed in `settings.json` only; the
  capability checker test passes on the real files.
- Validation rules of decision 4 are enforced in `harvey-core` with those keys; French messages are in the catalog.
- Every effective update writes one `change_log` row (`firm_profile`, `firm`, `update`, before/after); a no-op writes
  none; a stale `expected_updated_at` is `Conflict { key: "conflict.stale" }` and writes nothing.
- `format!("{:?}")` and `Display` of `FirmProfile`, `FirmProfilePatch` and `FirmProfileRow` contain no field value.
- Settings › Général edits and autosaves the identity fields, shows field errors, « Enregistré », the conflict
  notice and the maintenance state.
- Tests: Rust table-driven validation (valid, bad checksum, La Poste, SIREN/SIRET/VAT mismatch, normalisation,
  lengths), service tests (conflict, no-op, change_log content, app-only), migration test from empty; Vitest for the
  form, autosave, grouped identifier save, error and conflict display, IPC mocked.
- Coverage ≥ 90 % for `harvey-core` / `harvey-db` and the UI; CI `lint-rust`, `test-rust`, `lint-ui`, `test-ui` and
  the sqlx check pass.

## Out of scope

- VAT regime, payment terms, late rate and mediator UI (#92).
- The onboarding step UI and commands (#46); it reuses `FirmProfileForm` and `SettingsService`.
- Invoice snapshot use and required fields at issue (#94).
- Editable country (later, if a non-French firm is ever supported).
