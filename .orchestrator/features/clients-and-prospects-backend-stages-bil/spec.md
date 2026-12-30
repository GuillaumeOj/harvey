# Clients and prospects backend (#57)

Spec refs: FR-04 to FR-08, FR-13, FR-19, FR-166 (column only), §7.2 `client`, §9.2 (kanban), §10 `client_*` and
`prospect_convert`, NFR-02. Builds on #54 and #55 (`ContactService`, contact points, linked-data registry, identifiers)
and #39 (reference lists, semantics, trigger template), all merged. The branch starts at `0cf2455c`, the head of `main`.

## Goal

A person or a company becomes a prospect or a client: one `client` record with a stage, which is converted in one
action, archived, hard-deleted, listed and searched through `ContactService` and eight typed commands.

What #54 decided for persons applies to clients unchanged: versions, no-op writes, patches, archive, hard delete,
`change_log`, redaction. This document has what is specific to clients. The shapes, rules and keys are in
`api-contract.md`.

This is a backend-only feature: the screens are #59. `back` does all of it; `front`, `ui` and `ux` have no task.

## Points to approve

These go beyond the issue, or differ from it.

1. **SIREN and VAT number are required for French professional clients only.** The issue requires both for every
   professional client, but a German or Swiss company has no SIREN, and a Swiss one has no EU VAT number. FR-94 needs such
   clients (reverse charge, outside French VAT scope). So the two are required when the billing country is `FR` or
   unknown. For another country they are optional here, and #93 checks the VAT number when it applies a reverse charge.
2. **Empty billing fields follow the contact.** They are stored as `NULL` and resolved when read, not copied at
   creation: a company that moves or gets its SIREN later needs no second edit. An issued invoice freezes its own copy
   (FR-96).
3. **`is_professional` defaults to yes for a company and no for a person.** The caller can say otherwise (an association, a
   self-employed person).
4. **Three groups of columns are added to §7.2**: `lost_reason`, `billing_siren` and `billing_vat_number`, and the five
   address columns that replace `billing_address`. `docs/SPEC.md` is updated, FR-19 included (point 1).

## Decisions

### Table

1. **Migrations** `0005_client.sql` (table, indexes) and `0006_client_triggers.sql` (the eight list triggers of the
   `docs/schema.md` template). #56 is in progress and also adds migrations: the feature merged second renumbers
   its files and regenerates `CHECKSUMS` before its pull request.
2. The `CHECK`s mirror the rules: exactly one contact; a prospect has a prospect status, no client status and no
   `converted_at`; a client has a client status; the billing address has a country if and only if it has another field.
   A `CHECK` cannot read a semantic, so the `lost_reason` rule is in the service only.
3. Unique partial indexes on `person_id`, `company_id` and `short_code`. Archived records count.
4. The columns are registered in `REF_USAGES` (4) and `LINKED_DATA` (2). So a person or a company with a client record
   can no longer be hard-deleted, and a value used by a client cannot be deleted.

### Stages and statuses

5. **Rules read semantics.** The status of a new prospect is the list default. The user can make a `converted` or `lost`
   value the default: then it is the first active `open` value by position.
6. **Conversion** picks the list default if it is `converted`, else the first active `converted` value by position. It
   clears `lost_reason` (a lost prospect can come back) and records a `convert` action with both sides.
7. `client_update` never changes the stage. Every way to try has a key: back to prospect, forward without
   `prospect_convert`, a `converted` status, a status of the other stage.
8. `lost_reason` exists only with a `lost` status: any other status clears it, and a reason sent with one is ignored.
   Going from one `lost` value to another keeps it.
9. A deactivated value stays on a record that has it and cannot be newly assigned (`ref.inactive`, on the column's
   field). The check is one helper in `reference::in_tx`, for #56, #70 and the others to reuse.

### Billing profile

10. **Resolution**: name = own, else the full name or the company name. SIREN and VAT number = own, else the company's
    (none for a person). Address = own **as a whole**, else the contact's primary address, else a company's registered
    address, else the first by position. One core function does it, for #93 and #94 too.
11. **When the requirement is checked**: when a client is created, at conversion, and when an update touches the
    billing profile. Not on other updates: a company whose SIREN was removed must not block a change of status.
    Editing the company is not refused either. #94 checks again when it issues an invoice.
12. Formats are checked at every stage, with `harvey_core::identifiers`. A French VAT number must contain the SIREN it is
    used with.
13. **Short code**: trimmed, uppercased, `A–Z0–9`, at most 10 characters, unique; one function, since §15 Q7 is open.

### List, search and last activity

14. One query joins the person or the company, the status of the current stage, the area and the source. Quick search:
    every folded word is in the contact's `search_name`. Persons sort by last name, as in `person_list`.
15. Sort by status = the position in its list, prospects before clients when both are listed. Ties of status and
    last activity are sorted by name. Rows without activity come last in both directions.
16. **Last activity**: a const registry, `LAST_ACTIVITY_SOURCES`, like the other registries. A source is a SQL scalar
    subquery on the client's id that gives a UTC instant or a local date; the greatest one wins, and it is returned as
    a local date (`Clock::time_zone`). The registry is empty in M1, so the value is `null`; tests inject sources.
    Known limit: instants and dates are compared as text, so near midnight the result can be one day off west of UTC.
17. The row also has the source and the first-contact date, which the kanban cards of #59 show.

### Archive, delete, links

18. **Hook for #70**: the archive is one function on an open `WriteTx`, called by `client_archive`. #70 adds its cascade
    to the same transaction. No empty trait or option is added now.
19. **`client_delete`** is app-only, refused by a registered link or a foreign key (`client.has_linked_data`), and deletes
    the client record only. `LinkedData.target` accepts `"client"`, and `schema_registries` checks it too.
    Clients cannot be mentioned, so there is nothing to redact in documents.
20. **`person_get` and `company_get` return `client`** (id, stage, status, archived), as #54 and #55 planned. A change to
    the client does not change the version of its contact, or the reverse.
21. **`mcp_excluded`** is returned and never written: #112 and #114 own it.
22. **Dashboard**: the `TODO(#57)` of `SqlDashboardRepo::welcome` is done, with an `EXISTS` on `client`.
23. No `Debug`, error or log has a name, a reason, a billing field, a short code or a search.

## Out of scope

Screens and the French messages of the new keys (#59), duplicate detection (#60), the matter cascade (#70), real
last-activity sources (#77, #84, #93, #103), the dashboard card of prospects by status (#59), MCP (#112 to #114, #126).

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | back | Migrations, `client` repository, list query, registries, dashboard `welcome`, `docs/schema.md` | — |
| 2 | back (opus) | Types, rules, `ContactService` client part, billing resolution, `client` on persons and companies, core tests | 1 |
| 3 | back | Eight commands, capability, bindings, `docs/architecture.md`, `docs/SPEC.md` | 2 |

The tasks are sequential, on one node: each needs the one before.

## Acceptance criteria

- Every rule and key of `api-contract.md` has a test. Status transitions are table-driven by semantic, with a second
  `open` value, a second `converted` value, renamed values and a default that is not `open`.
- On a temporary database with `FakeClock`: creation defaults for both stages, `first_contact_date` around local
  midnight, uniqueness per person, company and short code, archived records included.
- Conversion keeps the id and every other column, writes one `convert` row with before and after, and a second one is
  `client.already_converted`. When it is refused for the billing profile, nothing is written.
- Billing: each source of each field, a French professional without SIREN or VAT number, a foreign one, a company that
  loses its SIREN after the client was created.
- List: each filter, each sort in both directions, stable pages, `Élodie` found by `elodie`; last activity with injected
  sources (instant, date, none).
- Hard delete: refused with linked data by the registry and by the foreign key alone; else the contact stays and no
  `change_log` diff of the client keeps a value. A contact with a client is not deleted.
- The triggers refuse a value of another list on each of the four list columns.
- The welcome card goes away with the first client or prospect, and stays away when it is archived.
- `Debug` and errors contain no field value (asserted).
- The eight commands are in `bindings.ts` and in `main.json` only.
- The tests of persons and companies pass, changed only for the new `client` field and link.
- Coverage ≥ 90 % on `harvey-core` and `harvey-db`; `lint-rust`, `lint-docs`, `test-rust` and the bindings check pass.
