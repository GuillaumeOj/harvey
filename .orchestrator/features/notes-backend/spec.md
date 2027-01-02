# Notes backend (#77)

Issue: GuillaumeOj/harvey#77 (epic #11). Spec refs: FR-07 (last activity), FR-08, FR-43, FR-44, FR-50, FR-51, FR-52 (query
side), FR-169, §7.2 `note`, §10 `note_*`, Appendix A (note types), NFR-02, NFR-05. Builds on #39 (lists), #49 (rich text), #57
(clients) and #70 (matters), all merged. Shapes, rules and keys: `api-contract.md`.

## Goal

A note exists: written on a client, a matter or both, edited, moved, deleted for good, and read as a timeline page by page,
through `NoteService` and five typed commands. The client list shows the date of the latest note as the last activity.

**Backend only**: the screens are #78. `back` does all of it; `front`, `ui` and `ux` have no task. The only change under `ui/` is
the generated `bindings.ts`.

What #54, #57 and #70 decided applies unchanged: versions, writes that change nothing, patches, `change_log`, redaction.

## Points to approve

These settle something that the issue leaves open, or differ from it.

1. **`include_matter_notes: false` hides every note that has a matter**, including one that also names the client. On the client
   page, the toggle « Inclure les notes des dossiers » then hides exactly the notes that carry a matter badge. Otherwise a note
   on a matter would stay or go depending on whether its author had also filled in the client.
2. **A duration of 0 means no duration.** It is stored as `NULL`, and it is how an update clears a duration. #90 already treats
   the two the same way.
3. **Only the record a note is attached to counts as its archived owner.** A live matter of an archived client still takes notes;
   a note that names the archived client itself is refused. Moving a note to an archived owner is refused like a new note;
   any other edit is accepted.
4. **Only the app can delete a note** (`PermissionDenied` for MCP and the widget), as for the other hard deletes (FR-169).
5. **The `code` of a note type is always `null` today.** The issue asks for it in the list, but #39 gave codes to practice areas
   and payment methods only. #78 draws an icon per type, and labels can be renamed, so it will need stable codes. They are
   **not** added here; the contract only carries the field.

## Decisions

### Table

1. **Migrations** `0015_note.sql` (table, indexes) and `0016_note_triggers.sql`. #74, #79 and #84 are in progress and may take
   these numbers first: then use the next free ones.
2. Columns as in the issue. `body_text` then `body_json` come **last**, after the audit columns: SQLite reads a row from its
   start, so a list does not go through the long bodies to reach a date.
3. `CHECK`s, named as usual: an owner (`client_id` or `matter_id`), `duration_s >= 0`, `title` at most 200 characters,
   `body_json` valid JSON. Every foreign key is `ON DELETE RESTRICT`.
4. Triggers: the two of `type_id` (template of `docs/schema.md`), and two for the consistency, `BEFORE INSERT` and `BEFORE UPDATE
   OF client_id, matter_id`, which raise `note.matter_client_mismatch`. The client of a matter never changes (#70), so `matter`
   needs none.
5. Indexes: `ix_note_matter_id_occurred_at_id` and `ix_note_client_id_occurred_at_id`, with `occurred_at DESC, id DESC`, and
   `ix_note_type_id`. The issue has no `id` in the first two; it makes them follow the order of the list.
6. **Registries**: `LINKED_DATA` (`client` ← `note.client_id`: a client with a note can no longer be hard-deleted), `REF_USAGES`
   (`note.type_id`), `RICH_TEXT_COLUMNS` (`note.body`: a hard-deleted person disappears from the mentions in notes).

### Service: `harvey_core::notes::NoteService`

7. `create`, `update`, `append_body`, `delete`, `get`, `list`. Each mutation is one write transaction and one `change_log` row,
   entity `note`, with the actor's source and `.rich_text(&["body"])`.
8. **Creation**: the type is the default of the list, `occurred_at` is the instant of the transaction, the title and the body are
   empty. Any of them can be given. A date in the future is accepted.
9. **Update**: the rules run on the merged note (stored + patch), so a patch can change the client and the matter together. A
   deactivated type stays on a note that has it and cannot be newly chosen (`ensure_assignable`).
10. **`append_body(id, blocks, base_updated_at)`** reads, appends with `RichText::append` and writes in one transaction. It checks
    the version like an update. It has no command: it is for #113, which reads the note, appends, and tries again on
    `conflict.stale`. Appending an empty document writes nothing.
11. **Delete**: the row, then `finish_hard_delete` (the diffs of the note become `NULL`, and a `delete` row without content is
    added). Nothing refers to a note, so nothing prevents it.

### List

12. Filters add up: `client_id`, `matter_id`, `type_ids`, `from_date`, `to_date`. Without an owner, it lists every note. Notes of
    archived matters are listed.
13. **Dates of the range are local dates**, both included. The service turns them into instants in the system time zone, so a day
    that lasts 23 or 25 hours is right (NFR-05).
14. **Cursor**: the `occurred_at` and the `id` of the last row, and the next page holds what is strictly before it. A note added
    meanwhile neither repeats nor hides another. There is no total: nothing needs it.
15. The excerpt is the first 300 characters of `body_text`, cut in SQL. The body never leaves the database for a list.

### Last activity

16. Two entries in `LAST_ACTIVITY_SOURCES`: the notes of the client, and the notes of its matters, archived or not. Each one reads
    its index. The list already turns an instant into a local date.

### Privacy

17. No `Debug`, log or error has a title, a body, an excerpt, a client name or a reference.

## Out of scope

The screens, the French messages of the new keys and the query invalidation (#78), search index (#81), time from a note (#90),
MCP tools and exclusions (#112, #113), a note count in `matter_get`, codes for the note types (point 5).

## Tasks (after approval), both `back`

| # | Title | Depends on |
| --- | --- | --- |
| 1 | Migrations, `note` repository with the list query, registries, `docs/schema.md` | none |
| 2 | (opus) `NoteService`, last activity, five commands, capability, bindings, `docs/architecture.md`, `docs/SPEC.md` | 1 |

## Acceptance criteria

- **Schema**: from empty and from 0014; every `CHECK`; each trigger on insert and on update, including an update of one of the two
  owners only; `schema_registries` passes.
- **Attachment**: client only, matter only, both consistent, both inconsistent (service key, and the trigger by raw SQL), none;
  moving a note between owners; clearing one owner, then both (refused).
- **Archived owners**: a new note and a move are refused on each owner; an edit of a note whose owner is archived is accepted.
- **Update**: each field, each key; a stale version writes nothing; the same patch twice writes once; 0 clears the duration.
- **`append_body`**: keeps the existing blocks, stale version, too large, empty document.
- **List**: with and without the notes of matters, a note with both owners listed once, types, range on the days of 2026-03-29 and
  2026-10-25 in Europe/Paris; pages over notes with the same `occurred_at`, with a note added between two pages; the plan uses the
  indexes.
- **Delete**: no earlier diff of the note is left, another note keeps its own; refused for MCP.
- **Last activity**: the latest of the client's notes and its matters' notes; `null` without notes; it follows a deletion and a
  move; sortable.
- **`change_log`** is asserted on every mutation, with the source; no body from the app.
- `Debug` and errors have no field value (asserted).
- The five commands are in `bindings.ts` and in `main.json` only.
- Coverage of `harvey-core` and `harvey-db` at 90 % or more, `harvey-app` at 70 % or more (CI measures it).
