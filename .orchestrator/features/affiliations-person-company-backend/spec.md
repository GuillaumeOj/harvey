# Affiliations (person ↔ company) backend (#56)

Spec refs: FR-03, FR-08, FR-11, FR-169, §2 (Rattachement), §7.2 `person_company`, §10 `affiliation_*`, Appendix A. Builds on
#54 / #55 (`ContactService`, linked-data registry, `person_get`, `company_get`) and #39 (`ref_value`, the
`affiliation_role` list and its French defaults, the referencing-column triggers), all merged. The branch starts at
`0cf2455c`, the head of `main`.

## Goal

A person can be linked to companies with a role, optional dates and a « contact principal » flag. Three typed commands
create, change and remove links, and both `person_get` and `company_get` return them.

This is a backend-only feature: the screens are #58. `back` does all of it; `front`, `ui` and `ux` have no task. The
shapes and the validation table are in `api-contract.md`.

## Where this adds to or differs from the issue

1. **Two migrations**: `0005_person_company.sql` (table, indexes) and `0006_person_company_triggers.sql` (sqlfluff cannot
   parse triggers, `docs/schema.md`). They are renumbered if another feature takes the numbers first.
2. **Default roles**: nothing to do, #39 already seeds the ten of Appendix A.
3. **Overlap has its own key.** The issue names a key for the exact duplicate only. Two overlapping periods with the
   same person, company and role are refused with `affiliation.overlap`.
4. **Names in the list rows (addition).** #58 has the columns « Sociétés » (persons) and « Personnes rattachées »
   (companies), and no issue provides their data. `PersonRow.companies` and `CompanyRow.persons` are added here, as the
   city was in #55.
5. **Hard delete redacts former links too (addition)**: see decision 15.

## Decisions

### Data

1. `person_company` as in §7.2, `STRICT`, with audit columns and no `archived_at`: a link is deleted, never archived. The three
   foreign keys are `ON DELETE RESTRICT`.
2. `CHECK`s: `YYYY-MM-DD` shape of both dates, `end_date >= start_date` when both are set, `is_primary_contact` 0 or 1.
   Indexes on `person_id` and on `company_id`; a partial unique index on `company_id` where `is_primary_contact = 1`.
3. The overlap rule is the service's alone: SQL constraints cannot express it, and every write runs in a
   `BEGIN IMMEDIATE` transaction, so two writers cannot both pass the check.
4. `LINKED_DATA` gets `person_company.person_id` and `person_company.company_id`; `REF_USAGES` gets
   `person_company.role_id` (`affiliation_role`), so a role in use shows `in_use` and its delete gives `ref.in_use`.

### Rules

5. **Role**: it must be in `affiliation_role`. It must be active when it is chosen: on a creation, and on an update that
   changes it. An update that keeps a deactivated role is accepted. The check is a helper of `reference::in_tx` that
   takes the field name, for the later features that reference a list; the triggers stay the safety net.
6. **Periods** include both days, and a missing date is open-ended. A link that ends on 31/12 and one that starts on
   01/01 do not overlap; two that share one day do. Same `start_date` (or both without one), person, company and role is
   `affiliation.duplicate`; any other overlap is `affiliation.overlap`. A different role never conflicts.
7. **Primary contact**: setting it clears the company's previous one in the same transaction, with a new `updated_at` and a
   `change_log` row for that one too. A company may have none. An ended link can keep the flag: nothing clears it
   by itself.
8. **`active`**: no `end_date`, or `end_date >= today`, where today is `Clock::today()` (system time zone). It is computed at
   read time, never stored. As the issue defines it, a link that starts in the future is active.
9. `person_id` and `company_id` cannot be changed: the user removes the link and adds another.
10. Links can be added to and changed on archived persons and companies, as their other data can.

### Service

11. `affiliation_create`, `affiliation_update`, `affiliation_delete` are in `ContactService`, in files of their own
    (`contacts/affiliation*.rs`, `harvey_db::repos::person_company`). Create and update return the `Affiliation`. The
    conventions of #54 hold: a stale version is `conflict.stale`, an update that changes nothing writes nothing.
12. **One type for both sides.** `Affiliation` has the person, the company and the role; `Person.affiliations` and
    `Company.affiliations` are lists of it. The editor of #58 opens from either side with the same value.
13. **A link has its own version.** Changing one does not move `updated_at` of the person or the company, so an open
    form on them does not become stale. Every method that returns a `Person` or a `Company` fills `affiliations`.
14. **`affiliation_delete`** is app-only (`PermissionDenied { resource: "person_company" }`), as FR-169 allows MCP no hard
    delete. It records an ordinary `delete` with its `before`, like a removed contact point.
15. **Hard delete of a person or a company** is refused while a link exists. Once the links are removed, it also nulls the
    `change_log` diffs of every link the record ever had: « gérant of company X from this date » can identify a deleted
    person.
16. **Order** of `affiliations`: active first, then the latest `start_date` (none last), then the name of the other
    side, then the id. It is stable.
17. **List names**: the distinct names of the other side of the active links, archived ones included, by name. One query
    per page, not one per row.

### App and privacy

18. Three commands in `commands/affiliation.rs`, thin adapters, in `capabilities/main.json` only.
19. The person's display name is the one of the mention chips (« Prénom Nom »), from one shared function.
20. No affiliation type derives a `Debug` that prints values. Errors and logs carry ids, field names and keys only.

## Out of scope

Screens and the French messages of the new keys (#58), affiliations in search (#81), clients (#57), MCP
`link_person_company` (#113), sorting or filtering the lists by affiliation.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | back | `person_company` migrations, repository, registries, active-role helper | — |
| 2 | back (opus) | Affiliation rules and service, `affiliations` on persons and companies, list names, core tests | 1 |
| 3 | back | `affiliation_*` commands, capability, bindings, docs | 2 |

The tasks are sequential, on one node: there is nothing to run in parallel.

## Acceptance criteria

- The migrations pass from empty and from each released schema; the triggers refuse a role of another list on insert
  and on update; `schema_registries` passes, and the `ref_value` keys are checked against `REF_USAGES` the same way.
- On a temporary database with `FakeClock`: create, update, delete, stale version, no-op, `change_log` rows; every row of the
  validation table of `api-contract.md`.
- Overlap, table-driven: open-ended periods, adjacent days, one shared day, a different role, an update that does not
  conflict with itself.
- Primary contact: the previous one is cleared, logged and gets a new version; another company's is untouched.
- A deactivated role is refused on a creation and on a change of role, and kept by an update of the dates.
- `active` on the day before, the day of and the day after `end_date`, and across midnight in the local time zone.
- `person_get` and `company_get` show the link from both sides, with the role's label and colour and the `archived` flag.
- Hard delete with the real `LINKED_DATA`: refused with a link on either side; after the link is removed it succeeds, and
  no diff of the link is left.
- Deleting a role in use gives `ref.in_use`.
- `Debug` of every new type and every error contains no value (asserted).
- The three commands are in `bindings.ts` and in `main.json` only.
- The tests of persons and companies pass without a change to what they assert.
- Coverage ≥ 90 % on `harvey-core` and `harvey-db`; `lint-rust`, `test-rust`, sqlfluff, the bindings check and the UI type
  check pass.
