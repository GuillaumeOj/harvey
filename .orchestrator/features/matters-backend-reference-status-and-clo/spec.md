# Matters backend (#70)

Issue: GuillaumeOj/harvey#70 (epic #10). Spec refs: FR-08, FR-13, FR-20, FR-21, FR-23 (header data), FR-33, FR-43, FR-166
(column only), §7.2 `matter`, §10 `matter_*`, Appendices A and B, NFR-02. Builds on #49 (rich text), #57 (clients) and #69
(numbering), all merged. Shapes, rules and keys: `api-contract.md`.

## Goal

A matter exists: created for a client with a reference given in the same transaction, edited, closed and reopened, archived
and restored, listed and searched, through `MatterService` and seven typed commands. Archiving a client can archive its open
matters.

**Backend only**: the screens are #73. `back` does all of it; `front`, `ui` and `ux` have no task. The only changes under
`ui/` are the generated `bindings.ts` and the one caller of `client_archive`, whose signature changes.

What #54 and #57 decided for persons and clients applies unchanged: versions, no-op writes, patches, pages, `change_log`,
redaction.

## Points to approve

These settle something that the issue leaves open, or differ from it.

1. **A new matter is always born open.** The issue says "the default of the list". The user can make « Clos » that default: a
   new matter would then be closed at once. So, as for prospects (#57): the list default if it is `open`, else the first active
   `open` value. A caller that gives a `closed` status on creation gets it, with `closed_at` = now.
2. **An archived client and the flag.** `client_archive` with the flag on a client that is already archived still archives the
   open matters it has left. Without the flag it stays a no-op.
3. **Restoring is not a cascade.** Restoring a client leaves its matters archived. A matter can be restored while its client is
   archived. An archived matter can be edited, as an archived client can.
4. **No tab counts in `matter_get`.** No table behind a tab exists yet (parties, notes, files, time). Each feature adds its own.
5. **`archived: exclude | include | only`** in the list filter, instead of `include_archived`: it is what the other three lists
   have, and the data table of #41 uses it.

## Decisions

### Table

1. **Migrations** `0011_matter.sql` (table, indexes) and `0012_matter_triggers.sql` (the four triggers of the two list columns,
   from the template of `docs/schema.md`). If another feature takes these numbers first, use the next free ones.
2. Columns as in the issue, plus **`search_title`** `TEXT NOT NULL`: the folded title, a line feed, the folded reference, written
   by the service at each create and update. A line feed sorts before any character of a title, so « Divorce » comes before
   « Divorce Martin »; no search word can hold one. It serves the search on both and the sort by title, as `search_name` does for persons.
3. `CHECK`s, named as usual: `reference` 1 to 200 characters, `title` 1 to 200, `opened_date` shape, `summary_json` valid JSON,
   `mcp_excluded` 0 or 1. A reference made from the longest pattern (100 characters) stays under 200. Every foreign key is
   `ON DELETE RESTRICT`. No `CHECK` ties `closed_at` to the status: SQL cannot read a semantic there.
4. Indexes: `ux_matter_reference` (also what the generator looks up), `ix_matter_client_id`, `ix_matter_status_id`,
   `ix_matter_archived_at`.
5. **Registries**: `REFERENCE_COLUMNS` (`matter.reference`, with a test that it is there), `REF_USAGES` (two columns),
   `LINKED_DATA` (`client` ← `matter.client_id`: a client with a matter can no longer be hard-deleted), `RICH_TEXT_COLUMNS`
   (`matter.summary`).

### Reference

6. **Generated**: `numbering::allocate` in the create transaction, with `creation_date(tx, clock)`, the area and the client's
   short code read in that same transaction. The issue suggests reading the codes before; they are two primary-key reads, and
   reading once inside leaves nothing to check again. A refused creation loses no number.
7. **Given by hand**, at creation or later: trimmed, compared exactly (case counts), unique over all matters, archived ones
   included (`matter.reference_taken`). It never moves the counter; the generator skips it. Left out or blank on creation means
   "generate"; blank on update is refused. Nothing else ever changes a reference: not the area, not the scheme.
8. **`matter_reference_preview`** reads the active scheme and gives a `NumberingPreview` (#69). It never writes. Without a
   client or an area, a pattern that needs one answers with the matching error in `errors`, for the form to show or hold back.

### Status and `closed_at`

9. Rules read `MatterSemantic`, never a label. On each write, from the semantics before and after: to `closed` from `open` sets
   `closed_at = tx.now()`; to `open` clears it; `closed` to `closed` and `open` to `open` leave it.
10. A deactivated status or area stays on a matter that has it and cannot be newly assigned (`ensure_assignable`).

### Service: `harvey_core::matters::MatterService`

11. `create`, `update`, `archive`, `restore`, `get`, `list`, `reference_preview`. Creation is a function on an open `WriteTx`
    that `create` calls, so that #75 (duplicate) uses the same path.
12. `client_id` is in the patch only to be refused when it differs (`matter.client_immutable`); the repository's `UPDATE` does
    not write that column.
13. The client must exist and not be archived on creation. Its stage does not matter.
14. Every change declares `.rich_text(&["summary"])`. A call that changes nothing writes nothing.
15. `mcp_excluded` is returned and never written (#112, #114).
16. There is no hard delete.
17. **Mentions**: `MatterMentionSource`, label « reference · title », registered in `startup::mention_registry()`. #51 left it
    to this issue; without it, a mention of a matter stays `unknown`.

### Archive, hooks, cascade

18. **One function archives a matter** on an open `WriteTx`: the row, its `archive` row in `change_log`, then the hooks.
    `matter_archive` and the client cascade both call it. An archived matter is left as it is, and no hook runs.
19. **`MatterArchivedHook`**, a trait with one async method, `on_archived(&self, tx, matter_id)`. It runs in the same
    transaction, so a timer is never left running on an archived matter; its error rolls everything back. It may run again on a
    retry: database work only, as in any write closure. A restore calls nothing.
20. **The hooks are a const registry**, `MATTER_ARCHIVED_HOOKS`, like `LINKED_DATA` and `LAST_ACTIVITY_SOURCES`, empty for now.
    `ContactService` and `MatterService` both read it, so the app and the MCP server cannot forget one. #74 and #84 append a
    line. Tests inject theirs through `with_archive_hooks` on both services.
21. **Cascade**: `client_archive(id, ClientArchiveOptions { archive_open_matters })`, `false` by default. One transaction: the
    client, then each of its live matters whose status is `open`, each with its own `change_log` row and its hooks. Closed
    matters stay. The dialog of #73 gets its « (n) » from `matter_list` (see the contract).

### List

22. One query joins the client, its person or company, the status and the area. Filters add up. Every word of the search must be
    in the title or the reference. Sorts: `reference` (default), `title`, `opened_date`, `client` (last name first), `status`
    (position in its list); then the title, then the id, so pages are stable. The sort by client puts the client's id before the
    title, so two clients of the same name are not mixed.
23. References sort as text: `2026-10000` comes before `2026-9999`. Accepted: it takes 10 000 matters in a year.

### Privacy

24. No `Debug`, log or error has a title, a reference, a client name, a summary or a search.

## Out of scope

The screens and the French messages of the new keys (#73), parties (#71), pins (#74), duplicate (#75), search index (#81), timer
(#84), MCP (#112 to #114). #57 also noted that the client list could filter on the areas of matters "once #70 lands": #70 does
not ask for it, so it is left to #73 to decide.

## Tasks (after approval), all `back`, one after the other

| # | Title | Depends on |
| --- | --- | --- |
| 1 | Migrations, `matter` repository, list query, registries, `docs/schema.md` | none |
| 2 | (opus) `MatterService`, archive hooks, client cascade, mention source, core tests | 1 |
| 3 | Seven commands, `client_archive` argument and its UI caller, capability, bindings, `docs/architecture.md`, `docs/SPEC.md`, `docs/testing-e2e.md` | 2 |

## Acceptance criteria

- **Schema**: from empty and from 0010; every `CHECK`; `UNIQUE` reference; each trigger refuses a value of another list on insert
  and update; `schema_registries` passes.
- **Creation**, `FakeClock` in Europe/Paris: just before and after local midnight, New Year (`2026-12-31T23:30Z` is 2027), the days
  of 2026-03-29 and 2026-10-25: reference and `opened_date` agree. Each preset gives its reference. `{AREA}` and `{CLIENT}`
  errors, after which the counter has not moved.
- **Skip-taken**: a reference set by hand, at creation and by an edit, is skipped by the next generated one.
- **Two connections** creating matters at the same time: no duplicate, no gap, no "locked" error.
- **`closed_at`**: table-driven over every pair of semantics, with a second `closed` value, renamed values and a default that is
  `closed`.
- **Update**: each field, each key; a stale version writes nothing; the same patch twice writes once.
- **Cascade**: a client with open, closed and already archived matters, and another client: only the first one's open matters are
  archived, hooks get exactly those ids, one transaction. A hook that fails rolls back the client too. Flag off: no matter moves.
  Client already archived: point 2.
- **List**: each filter, each sort in both directions, stable pages, `séparation` found by `separation`, a reference by a part.
- **`change_log`**: asserted on every mutation, with the source of the actor; no summary body from the app.
- `Debug` and errors have no field value (asserted).
- The seven commands are in `bindings.ts` and in `main.json` only.
- The tests of #57 and #69 pass, changed only for the new argument.
- Coverage of `harvey-core` and `harvey-db` at 90 % or more, `harvey-app` at 70 % or more (CI measures it).
