# Companies backend (#55)

Spec refs: FR-02, FR-07, FR-08, FR-19, §7.2 `company` / `contact_point`, §10 `company_*`, NFR-02. Builds on #54 (PR #382,
merged: `ContactService`, contact points on an owner, linked-data and rich-text registries, the `company` table), #49
(`RichText`), #48 (link allowlist) and #43 (the firm's SIREN / SIRET / VAT rules). The branch starts at `a04b5cd5`, the
head of `main`.

## Goal

Companies are stored, validated, searched, archived and hard-deleted through `ContactService`, and exposed by seven typed
`company_*` commands. They behave like persons: everything decided in #54 (versions, no-op writes, nested points,
primary switching, `change_log`, hard delete, redaction) applies to companies unchanged. This document only has what is
specific to companies.

This is a backend-only feature: the screens are #58. `back` does all of it; `front`, `ui` and `ux` have no task. The
shapes and the validation table are in `api-contract.md`.

## Where this adds to or differs from the issue

1. **A company mention source is included.** The issue does not list it, but `docs/architecture.md` (« Contacts ») gives it to
   #55: without it `mention_resolve` answers `unknown` for companies.
2. **No migration.** `0004_contacts.sql` has every §7.2 column. `company` has no index on `created_at` / `updated_at`,
   unlike `person`; at 1 000 companies (NFR-04 dataset) sorting without one is cheap. Indexes for duplicate lookups
   (SIREN) are #60.
3. **`.sqlx/` stays empty**, as in #54: runtime queries only.
4. **The list row has the city**, which #58 shows as a column.

## Decisions

### Identifiers

1. **One implementation of the SIREN / SIRET / VAT rules.** They exist as private functions in `settings/firm/mod.rs`. They move to
   a crate module `harvey_core::identifiers` (normalisation, Luhn, La Poste, French VAT key, SIREN embedded in a VAT number)
   used by both the firm and companies. The firm's behaviour and `firm.*` keys do not change, and its tests stay as they are.
   One correction applies to both: La Poste's head office, `35600000000048`, is a real SIRET that passes Luhn but not the
   digit-sum rule; it was refused and is now accepted.
2. **Normalisation**: every whitespace character is removed (no-break spaces included); VAT is uppercased. Nothing
   else is guessed: a SIREN is not filled in from a SIRET or a VAT number.
3. **VAT**: a number that starts with `FR` must have the French form and a right key, and its SIREN must be the `siren`
   field when that is set. Any other prefix only needs `^[A-Z]{2}[A-Z0-9]{2,12}$`, as the issue says: the country is not
   checked against the list of EU members. The firm still accepts French numbers only.
4. The whole merged record is checked, so changing `siren` alone can fail on `siret` or `vat_number`; the error is on
   the field that no longer matches.
5. **Website**: `links::check_href` must answer `Https`. `http://…`, `www.exemple.fr` and `mailto:` are refused with
   `company.website_invalid`; no scheme is added for the user in Rust.

### Registered address

6. It is an ordinary contact point: `kind = "address"`, `label = "Siège social"`, sent in `contact_points`. A constant holds
   the label. On a **company's address**, a label that folds to `siege social` is stored as exactly « Siège social »
   (`siège social`, `SIEGE SOCIAL`), so #57 and #58 can compare the text. It is optional, and two of them
   are not refused: the first by position counts.

### List and search

7. Same options as `person_list` (`archived`, `sort`, `direction`, `offset`, `limit`, total), plus `legal_forms`, a list
   (the shape of the table's select filters): a company matches when its legal form is one of them, ASCII case ignored.
   Empty = no filter.
8. **City of a row**: the registered address, else the primary address, else the first by position.
9. **Quick search**: each folded word must be in the name, in an email key or, when it is made of at least 3 digits, in the SIREN
   or the SIRET. A query of digits and spaces only, with at least 3 digits, is also searched as one number in the SIREN
   and the SIRET (`732 829 320`), and one that can be a phone number in the phone keys, as in #54. Shorter numbers are
   not searched in identifiers: `3` would match most companies.

### Service and hard delete

10. `ContactService` gets `company_list`, `company_get`, `company_create`, `company_update`, `company_archive`,
    `company_restore`, `company_delete`. `contacts::points`, `linked_data` and `redact_mentions` are used as they are, with
    `Owner::Company` and `MentionEntity::Company`.
11. Company code goes in its own files. What both entities need (list filter pieces, text helpers, query limits) is shared, not copied;
    the public behaviour of persons, their keys and their tests do not change. No generic « entity » trait: two
    entities with plain functions are easier to read.
12. `company_delete` is app-only (`PermissionDenied { resource: "company" }`), refused with
    `Conflict { key: "company.has_linked_data" }` by a registered link or by a foreign key. `LINKED_DATA` stays empty:
    #56, #57 and #71 append to it.
13. **`change_log`** entity: `company`, `.rich_text(&["notes"])`, plus the `contact_point` rows.

### App and privacy

14. Seven commands in `commands/company.rs`, thin adapters, in `capabilities/main.json` only.
15. `CompanyMentionSource` (label = name, archived flag), registered in `startup::mention_registry()`.
16. No company type derives a `Debug` that prints values: record, row, create, patch, filter (its query and legal forms).
    Errors and logs carry ids, field names and keys only.

## Out of scope

Affiliations (#56), clients (#57), screens and the French messages of the new keys (#58, as for `person.*`), duplicate
detection (#60), FTS (#81), MCP (#113).

Known limit: legal form is free text, and no command lists the forms in use. #58 can offer the suggested ones as filter
options; if it wants the others too, it needs a small addition here.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | back | `identifiers` module shared with the firm profile; `company` repository, list and search | — |
| 2 | back (opus) | Company types, validation, `ContactService` company part, mention source, core tests | 1 |
| 3 | back | `company_*` commands, capability, bindings, docs | 2 |

The tasks are sequential, on one node: there is nothing to run in parallel.

## Acceptance criteria

- Every rule of `api-contract.md` has a table-driven test: valid and invalid SIREN, SIRET, La Poste, VAT key, mismatches,
  EU formats, website schemes, normalisation of spaces and case.
- On a temporary database with `FakeClock`: CRUD, nested points, registered address, legal-form and archived filters,
  the three sorts, archive / restore, stale version, no-op.
- « Société Générale » is found by `societe generale`; a company by a part of its SIREN with or without spaces, of its SIRET, of an
  email and of a phone.
- Hard delete: refused with linked data, by the registry and by the foreign key alone; else no row and no diff keeps a
  value of the company, points removed earlier included, and mentions of it read « élément supprimé ».
- `Debug` of every type of decision 16, and every error, contains no field value (asserted).
- The seven commands are in `bindings.ts` and in `main.json` only. `mention_resolve` answers `present` / `deleted` for companies.
- The tests of persons and of the firm profile pass without a change to what they assert.
- Coverage ≥ 90 % on `harvey-core` and `harvey-db`; `lint-rust`, `test-rust` and the bindings check pass.
