# Numbering engine: pattern grammar, validation, generator, counters (#69)

Issue: GuillaumeOj/harvey#69 (epic #10). Spec refs: FR-30 – FR-34, FR-137, Appendix B, §7.2, §10, §11, NFR-02. Depends on
#34 (pipeline) and #39 (`ref_value`), both merged. Commands and types: `api-contract.md`.

## Goal

`harvey-core` can turn a pattern such as `{YYYY}-{SEQ:4}` into the next unique reference, inside the transaction that
inserts the record. Matters use it in #70, invoices in #94. The settings window gets four commands, whose screen is #72.

**No screen here**: nothing for `ux`, `ui` or `front`. The only change under `ui/` is the generated `bindings.ts`.

Out of scope: the `matter` table (#70), the settings screen and the onboarding step (#72), the invoice scheme, its gapless
rule and its "set next" rules (#94), the invoices lost by a restore (#99).

## Decisions where the issue leaves a choice, or where we differ

| # | Topic | Decision | Why |
| --- | --- | --- | --- |
| 1 | **Counter when the scheme changes** | **The count goes on as long as the reset and the scope stay the same**: after `2026-0042`, switching to `{YY}/{SEQ:3}` gives `26/043`. With another reset or scope, it starts at 1. Going back to an earlier reset and scope finds its count again. | The issue puts the counter under the scheme's id and says nothing of the next scheme. A plain restart at 1 would lose a "set next" (FR-34) each time the user tries another pattern, and give again a number that exists on paper. |
| 2 | Is a reference taken? | A registry, `REFERENCE_COLUMNS` (`target`, `table`, `column`), empty for now, like `REF_USAGES`. `allocate` and `preview` both look there, in the caller's transaction. No `is_taken` argument. | `Fn(&str) -> bool` cannot query the database, and the `preview` of the issue has no such argument. #70 adds one line: `matter.reference`. |
| 3 | Several errors at once through IPC | `numbering_preview` returns `{ reference, next_value, errors[] }`. `numbering_update` returns the first error as an `AppError`. | `AppError` holds one field and one key. The screen calls the preview on each change anyway. |
| 4 | High-water mark key | `numbering:<target>:<reset>:<scope>:<period_key>:<scope_key>`, without the scheme's id | It matches decision 1, and the mark still counts when the scheme was changed after the backup. |
| 5 | `counters_snapshot` / `raise_counters` | The two methods of a `RestoreHook` registered in `harvey-app`, for every target | It is the interface that #65 shipped for this. No second API. |
| 6 | Upper bounds | Pattern: 100 characters. `set_next`: 99 999 999. | A counter never goes down, so a typing mistake there could not be undone. Eight digits is the widest `{SEQ:n}`. |
| 7 | `allocate` and `change_log` | It adds no row of its own | The caller's `create` row is in the same transaction and holds the reference. |

## Migration `0010_numbering.sql`

Conventions of `docs/schema.md`: `STRICT`, named constraints, audit columns, `CHECKSUMS`, sqlfluff. If another feature takes
0010 first, use the next free number.

`numbering_scheme`: `id`, `target`, `pattern`, `reset`, `scope`, `active`, audit columns.

- `ck_numbering_scheme_target` (`matter`, `invoice`), `_pattern` (1 to 100 characters), `_reset` (`never`, `yearly`,
  `monthly`), `_scope` (`global`, `practice_area`), `_active` (0, 1), `_invoice_scope` (an invoice scheme is `global`).
- `ux_numbering_scheme_target_active`: unique on `target` where `active = 1`.

`numbering_counter`: `scheme_id` (foreign key, `ON DELETE RESTRICT`), `period_key`, `scope_key`, `next_value`, audit columns.
Primary key (`scheme_id`, `period_key`, `scope_key`).

- `ck_numbering_counter_period_key`: `''`, `YYYY` or `YYYY-MM`. `ck_numbering_counter_next_value`: at least 1.
- `scope_key` is a `ref_value.id` or `''`, **without a foreign key**: `''` is not an id, and a counter must not stop the
  deletion of an unused area.

Seed: the matter scheme `{YYYY}-{SEQ:4}`, `yearly`, `global`, active, with the fixed id
`0190a5c0-0000-7000-8000-000000000002`, the seeded user and `2026-01-01T00:00:00.000Z`. No invoice scheme (#94).

## Pure engine: `harvey_core::numbering`

No I/O and no `sqlx`. Files: `pattern.rs` (parse, print), `validate.rs`, `render.rs` (render, keys), `types.rs`
(`NumberingTarget`, `NumberingReset`, `NumberingScope`, presets, DTOs), `error.rs`. The `text_enum!` macro of
`reference/types.rs` moves to a shared private module and is reused.

- `Pattern::parse(&str) -> Result<Pattern, NumberingError>` (first error), `Display` prints it back (`{` as `{{`).
  Adjacent literals are merged, so that `parse(print(p)) == p`.
- `validate(&str, reset, scope, target) -> Result<Pattern, Vec<NumberingError>>`: every error, each kind once, in the order
  of the table below. It takes the text, so that a bad token does not hide the other errors.
- `render(&Pattern, &RenderCtx { local_date, seq, area_code, client_short_code }) -> Result<String, NumberingError>`.
- `period_key(reset, LocalDate)`, `scope_key(scope, Option<Id>)`, `PRESETS`.

Scanning rules:

- A token runs from `{` to the next `}`. When another `{` or the end of the text comes first, it is `unterminated`, and the
  scan goes on from that `{`.
- Tokens are case-sensitive. `{SEQ}`, `{SEQ:}`, `{SEQ:x}` and `{yyyy}` are `unknown_token`. `{SEQ:0}`, `{SEQ:9}` and a width
  too long for an integer are `seq_width`; leading zeros are accepted (`{SEQ:04}` is `{SEQ:4}`).
- A `{SEQ:…}` with a bad width still counts as a sequence: no `seq_missing` on top of `seq_width`.

`NumberingError` has `field()` and `key()`, and converts to `CoreError::Validation { field, key }`:

| Field | Key | When |
| --- | --- | --- |
| `pattern` | `numbering.pattern.too_long` | more than 100 characters |
| `pattern` | `numbering.pattern.unterminated` | `{…` without `}` |
| `pattern` | `numbering.pattern.unknown_token` | any other `{…}` |
| `pattern` | `numbering.pattern.seq_width` | `n` outside 1 to 8 |
| `pattern` | `numbering.pattern.seq_missing` | no sequence (an empty pattern too) |
| `pattern` | `numbering.pattern.seq_multiple` | more than one |
| `pattern` | `numbering.invoice.area_not_allowed` | invoice with `{AREA}` |
| `pattern` | `numbering.invoice.client_not_allowed` | invoice with `{CLIENT}` |
| `reset` | `numbering.reset.requires_year` | `yearly` or `monthly` without `{YYYY}` or `{YY}` |
| `reset` | `numbering.reset.requires_month` | `monthly` without `{MM}` |
| `scope` | `numbering.scope.requires_area` | matter, `practice_area` without `{AREA}` |
| `scope` | `numbering.invoice.global_only` | invoice with `practice_area` (and then not `requires_area`) |
| `practice_area_id` | `numbering.area_code_missing` | render: `{AREA}` without an area or without its code |
| `client.short_code` | `numbering.client_short_code_missing` | render: `{CLIENT}` without a short code |

The reset keys are the same for matters and invoices: it is the same rule. Errors never carry the pattern or a reference.

## Counters

**Family**: the schemes of one target that have the same reset and scope, active or not.
**Next value** of `(target, reset, scope, period_key, scope_key)`: the highest `next_value` of the family's rows for that period
and scope, or 1. `get`, `preview`, `allocate`, `set_next` and the restore hook all read it through one function. A write goes to
the row of the active scheme. That is how decision 1 works, with nothing to copy when the scheme changes.

`allocate(tx: &mut WriteTx<'_>, target, &AllocateCtx { local_date, practice_area_id, client_short_code }) -> Result<String, CoreError>`

1. Reads the active scheme (`NotFound { entity: "numbering_scheme" }` without one) and the area's code, in the transaction.
   An area id of another list is `ref.wrong_list`.
2. `practice_area` scope without an area is `Validation { practice_area_id, numbering.area_code_missing }`.
3. Renders from the next value and adds 1 while the reference is taken.
4. UPSERTs the active scheme's row with `next_value = used + 1`.

An error of the caller after that rolls the counter back with the rest: no number is lost. The caller gives the local date,
computed from `tx.now()` and the clock's time zone, not from a `today()` read before the transaction: documented, with a helper
if that makes the right way the short one.

## `NumberingService`

- `get(target)`: active scheme, next value for today, presets, and the first active practice area (by position). With the
  `practice_area` scope, the next value is that area's.
- `update(input)`: trims the pattern, validates, then in one transaction deactivates the active row and inserts the new one.
  Two `change_log` rows on `numbering_scheme` (`update`, `create`). The same pattern, reset and scope as today writes nothing.
  `NotFound` when the target has no active scheme, so nothing can be written for invoices before #94.
- `preview(input)`: read transaction only. Validation errors, else render errors, else the next free reference. Works for a
  scheme that is not saved. An `{AREA}` without an area id is an error in the list, not a silent default: #70 needs it.
- `set_next(input)`: for the current period, and the given area with the `practice_area` scope (`numbering.area_required`
  without one; the area is ignored with the `global` scope). Refuses on field `value`: below 1 (`numbering.next_below_one`),
  above 99 999 999 (`numbering.next_too_large`), below the next value (`numbering.next_below_current`). Equal to it: writes
  nothing. Its `change_log` row: entity `numbering_counter`, entity id the scheme's, action `set_next`; both sides hold the
  whole key and `next_value` (`EntityKey` takes no composite key).

## Restore (FR-137)

`NumberingCounters`, a `RestoreHook` in `harvey-core` (feature `backup`), registered in `harvey-app/src/restore.rs` before
the e2e counter:

- `before_copy`: copies the live schemes that the prepared copy lacks, as inactive rows. So a scheme chosen after the backup
  keeps its count. Must stand a second run.
- `live_counters`: one mark per family, period and scope, with its next value.
- `raise_counters`: for each of its marks that is higher than the prepared next value, UPSERTs the row of a scheme of that
  family (the active one first). Skips other features' keys, keys it cannot read, and families that the copy does not have.
- Best effort on the live side, as `KeepRetention`: a damaged live database must not stop the restore that repairs it. An
  unreadable live counter is a warning, and the marks file still applies. An error on the prepared side stops the restore.

## Commands

Four commands in `capabilities/settings.json` only, thin adapters: see `api-contract.md`.

## Tests

- **Unit, table-driven**: each error key, several errors at once, the scanning rules, invoice rules, the three presets giving
  exactly `2026-0042`, `26/042`, `FAM-2026-001`, `10000` with `{SEQ:4}`.
- **`proptest`**: `parse → print → parse`; `validate` and `parse` never panic on any string; random allocations over dates,
  areas, scheme changes, `set_next` and references already taken give unique references and counters that never go down.
- **`FakeClock`**, Europe/Paris: `2026-12-31T23:30Z` is year 2027; monthly reset; 2026-03-29 and 2026-10-25.
- **Schema** (`harvey-db`): from empty and from 0009, every CHECK, one active scheme per target, the seed.
- **Service**: every rule above; `preview` and `get` leave `change_log` and the tables unchanged; a rolled-back caller loses no
  number; decision 1, including there and back.
- **Two connections** on one file allocating at the same time: no duplicate, no gap, no "locked" error.
- **Restore**, with the real engine: backup, allocate, change the scheme, restore, then the next number is above all the
  earlier ones; a second run on the same prepared copy; a damaged live counter.
- The taken-reference tests use a test-only table and registry, as `ref_holder` does.
- Coverage of `harvey-core` and `harvey-db` at 90 % or more (CI measures it).

## Docs

`docs/schema.md` (two tables), `docs/architecture.md` (a Numbering section: how #70 and #94 call `allocate` and register their
column; the restore hook, now real), `docs/database.md` (the mark key).

## Left to the next issues

- #70: add `matter.reference` to `REFERENCE_COLUMNS`, and a test that it is there.
- #72: in `entityEvents.ts`, `numbering_counter` and (from #70) `matter` also refresh the `numbering_scheme` queries.
- #94: the invoice scheme, and its own rules before `set_next` and `update` are used for invoices.
- The marks file is raised when a restore commits, not at each allocation (#65's design). If the live database is unreadable
  at that moment, the numbers given since the last restore are not protected.

## Tasks (all `back`, one after the other)

1. **Pure engine** with its unit and property tests.
2. **Migration, repository, service, restore hook**, with their tests and the schema and database docs. Depends on 1.
3. **Commands, capability, bindings, architecture docs.** Depends on 2.
