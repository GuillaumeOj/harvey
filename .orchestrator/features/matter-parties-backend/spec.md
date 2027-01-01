# Matter parties backend (#71)

Issue: GuillaumeOj/harvey#71 (epic #10). Spec refs: FR-08, FR-22, FR-110 (data only), FR-169, §7.1, §7.2 `matter_party`, §9.2,
§10 `matter_party_*`, Appendix A, NFR-02. Builds on #39 (lists), #49 (rich text), #54 to #57 (contacts) and #70 (matters), all
merged. Shapes, rules and keys: `api-contract.md`.

## Goal

A matter has parties. Each one is a person, a company or a free name, with a role, a court, a chamber, a case number (n° RG),
other references and notes. Four typed commands list, add, change and remove them. `person_get` and `company_get` give the
roles of a contact in matters, archived matters included, and a contact that is a party cannot be hard-deleted.

**Backend only**: the screens are #73. `back` does all of it; `front`, `ui` and `ux` have no task. The only changes under
`ui/` are the generated `bindings.ts` and the test fixtures that the new `matter_roles` field breaks.

What #54, #56 and #70 decided applies unchanged: versions, no-op writes, patches, `change_log`, redaction.

## Points to approve

These settle something that the issue leaves open, or differ from it.

1. **Two identical free names with the same role are allowed.** `party.duplicate` covers persons and companies only. Two
   witnesses can have the same name, and a free name has nothing else to tell them apart.
2. **Removing a party leaves a gap in the positions.** A new party goes last and the order never changes, but the others are not
   renumbered. Renumbering would give each of them a new version and a `change_log` row, and an open form on one of them would
   be refused as stale. Nothing reorders parties: neither #71 nor #73 asks for it.
3. **The list is its own query, `matter_party_list`**, not a part of `matter_get`. Each matter command returns a `Matter`, and each
   would otherwise load the parties and their notes.
4. **Only the app can remove a party**, as for affiliations (#56): FR-169 gives MCP no hard delete. #113 only adds parties.
5. **Hard-deleting a person or a company also erases the history of the parties they once were** (the `change_log` diffs). The
   delete is refused while they are a party. Once they are removed or replaced, the log must not keep that they were « prévenu »
   in a matter. If the party still exists with another owner, its older history goes too.

## Decisions

### Table

1. **Migrations** `0013_matter_party.sql` (table, indexes) and `0014_matter_party_triggers.sql` (the two triggers of `role_id`, from
   the template of `docs/schema.md`). If another feature takes these numbers first, use the next free ones.
2. Columns as in the issue, `STRICT`, no `archived_at`. Every foreign key is `ON DELETE RESTRICT`.
3. `CHECK`s, named as usual: exactly one of `person_id`, `company_id`, `free_name`; `free_name` 1 to 200 characters;
   `notes_json` valid JSON; `position` not negative.
4. Indexes: `matter_id`, `person_id`, `company_id`, and `role_id` for `in_use`. Two partial unique indexes,
   `(matter_id, person_id, role_id)` and `(matter_id, company_id, role_id)`, are the safety net of `party.duplicate`.
5. **Registries**: `LINKED_DATA` (`person` and `company`), `REF_USAGES` (`role_id`, `party_role`), `RICH_TEXT_COLUMNS`
   (`matter_party.notes`). The existing guards then work as they are: `person.has_linked_data`, `company.has_linked_data`,
   `ref.in_use`. Deleting a client record needs nothing: a party points at the person or the company, never at the client.
6. The party roles are already seeded (#39).

### Rules

7. **Owner**: the input has `person_id`, `company_id` and `free_name`. A creation gives exactly one; an update gives none (it
   stays) or one, which replaces the stored one and clears the other two.
8. **Role**: of the list `party_role`, and active when it is newly chosen. A deactivated role stays on a party that has it.
9. **Duplicate**: same matter, same person or company, same role. Checked on the merged result, on creation and on update,
   without the party itself.
10. Texts are trimmed, and a blank one is `NULL`. The case number is free text: a n° RG, a n° de parquet and a foreign number have
    no common shape.
11. Parties can be added to, changed on and removed from an archived matter. An archived person or company can be chosen, and the
    list flags it.
12. **A party has its own version.** Writing one moves the `updated_at` of no matter, person or company.

### Service

13. `party_add`, `party_update`, `party_remove` and `party_list` are methods of `MatterService`, in files of their own
    (`matters/party*.rs`, `harvey_db::repos::matter_party`), as affiliations are in `ContactService`.
14. `party_list` is in order of `position`, then id, with one query for the names and roles, not one per row.
15. **`party_roles_for(conn, owner)`** in `matters` fills `matter_roles` of every `Person` and `Company` that a method returns. Live
    matters first, then the latest `opened_date`, then the reference, then the position. One line per party: two roles on
    one matter are two lines. A matter where the contact is only the client is not listed.
16. Each mutation writes `change_log` (`entity = "matter_party"`) with the source of the actor and `.rich_text(&["notes"])`. A
    removal is an ordinary `delete` that keeps `before`.
17. **Redaction** (point 5): `redact_matter_parties(tx, owner)`, called by both hard deletes next to `redact_affiliations`. The
    shared `owner::logged_ids` reads `create` and `delete` rows only, because the owner of a contact point or an affiliation
    never changes. The owner of a party can, so its lookup **must read `update` rows too**.
18. Mentions in the notes of a party are redacted through `RICH_TEXT_COLUMNS`, with no other code.

### Privacy

19. No `Debug`, log or error has a name, a court, a number or a note.

## Out of scope

The screens, the French messages of the new keys and the query invalidations (#73), search (#81), duplicating a matter (#75),
MCP (#113), reordering parties, conflict checks (§15.1).

## Tasks (after approval), both `back`, one after the other

| # | Title | Depends on |
| --- | --- | --- |
| 1 | Migrations, `matter_party` repository, registries, `docs/schema.md` | none |
| 2 | (opus) Party service, `matter_roles`, redaction, four commands, bindings, `docs/architecture.md`, `docs/SPEC.md` | 1 |

The commands are in task 2 because `matter_roles` changes the `Person` and `Company` bindings as soon as the service has it.

## Acceptance criteria

- **Schema**: from empty and from 0012; no owner, two owners and three owners are refused; every other `CHECK`; both unique
  indexes; the triggers refuse a role of another list on insert and update; `schema_registries` passes.
- **Each kind**: add, list, update, remove. **Switching**: each of the six changes of kind leaves exactly one owner.
- Every row of the rule table of `api-contract.md`, table-driven; nothing is written on an error.
- **Duplicate**: on creation, and on an update that changes the role or the owner; the same contact with another role, on another
  matter, and two equal free names pass; an update does not conflict with itself.
- **Role**: a deactivated one is refused when newly chosen and kept otherwise; deleting a role in use gives `ref.in_use`.
- **Positions**: 0, 1, 2; the middle one removed, the order is kept and the next one is last.
- **Update**: a stale version writes nothing, notes included; the same patch twice writes once; the matter's version does not move.
- **Archived** matter, person and company: accepted, and flagged.
- **`matter_roles`**, from a person and from a company: several matters, two roles on one, an archived matter flagged and last; the
  order of decision 15.
- **Hard delete** with the real `LINKED_DATA`: refused while a party, and for a person who is also a client whose matter has them
  as a party. Accepted after a removal, and after a switch to another owner; no diff then holds the deleted id. A mention in
  the notes of a party reads « élément supprimé ».
- `party_remove` by an MCP actor gives `PermissionDenied`.
- `change_log` asserted on every mutation, with the source of the actor.
- `Debug` and errors have no field value (asserted).
- The four commands are in `bindings.ts` and in `main.json` only.
- Coverage of `harvey-core` and `harvey-db` at 90 % or more, `harvey-app` at 70 % or more (CI measures it).
