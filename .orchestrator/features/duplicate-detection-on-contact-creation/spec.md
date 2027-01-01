# Duplicate detection on contact creation (#60)

Spec refs: FR-09, FR-01, FR-02, FR-04, NFR-02, §7.2, §10. It builds on #41 (UI kit), #54 to #57 (contacts backend), all
merged. The branch starts at `2d772333`, the head of `origin/main`.

## Goal

While the lawyer creates a person or a company, Harvey says when a record with the same name and the same email, phone or
SIREN already exists, archived records included. It is advice: creation is never blocked, delayed or refused.

The command and its types are in `api-contract.md`; the panel's states and copy are in `ux-brief.md`.

## Points to approve

These settle something the issue leaves open, or differ from it.

1. **The screens this feature attaches to are not merged.** On 30 December 2026 the « Nouvelle personne » and « Nouvelle
   société » modals (#58) are designed but not built, and the client and prospect modals (#59) are not started. So:
   - the backend, the design, the check and the panel are built now;
   - the wiring into the two modals of #58 waits until #58 is merged, then this branch is rebased and the PR opened;
   - the wiring into the modals of #59 is done **by #59**, with the panel and its « Utiliser ce contact » action ready and
     tested here. I will comment on #59 to say so. The fourth criterion of #60 is then complete when #59 ships.
2. **Creation only.** In #58 there is no edit form: a detail page saves each field as it is typed, so « Créer quand même »
   has no meaning there. The command still accepts the id of a record to leave out, as the issue asks.
3. **« Créer quand même » is the modal's own button.** With a warning on screen, « Créer » reads « Créer quand même ». The
   panel does not repeat it: two buttons for one action would make the warning look like a gate.
4. **The team has no designer, so `front` draws the frames**, and you validate them before any UI code of this feature.
5. **Two small extensions of the name rules**: hyphens count as spaces (« Jean-Pierre » = « Jean Pierre »), and a legal form
   is ignored in front of the name as well as after it (« SCI Les Tilleuls » = « Les Tilleuls »).

## Decisions

### Matching (`harvey-core`)

1. **Same kind only.** A person draft finds persons, a company draft finds companies.
2. **Person**: same name **and** a shared email or phone. The name is `fold(first + last)`, hyphens as spaces, compared as
   a sorted list of words, so the order and the field each word is in do not matter. Every word must be there: « Dupont »
   is not « Jean Dupont ».
3. **Company**: a shared SIREN, whatever the name; **or** the same name and a shared email or phone. The name is folded,
   hyphens, commas and parentheses as spaces (« Les Tilleuls (SAS) »), dots removed (« S.A.S. » = « SAS »), then stripped
   of legal forms at both ends, never down to nothing. The list of forms is one constant: SA, SAS, SASU, SARL, EURL, SCI,
   SNC, SCP, SCM, SCS, SCA, SELARL, SELAS, SELASU, SELURL, SELAFA, GIE, EI, EIRL. « Association » is not in it: it is
   usually part of the name.
4. **SIREN**: that of the draft and the first 9 digits of its SIRET, against the stored SIREN and the first 9 digits of
   the stored SIRET.
5. **Email and phone keys** are those of the stored `value_key`. `points.rs` and the duplicate check call the same
   functions, so they cannot drift. Every email and phone of the stored record counts, not only the primary one.
6. **Criteria** list everything that matches, not only what made the record a candidate: a company found by its SIREN with
   the same email has both.
7. **At most 5 candidates**: live records first, then those with the most criteria, then by name and id.
8. **A half-typed draft is not an error.** An empty or incomplete value (a SIREN of 6 digits, a blank email) is ignored; a
   draft with nothing to compare gives an empty list without reading the database. At most 50 emails and 50 phones are read.

### Queries (`harvey-db`)

9. **No name index and no new column.** A name alone is never a duplicate, so every lookup starts from an email, a phone
   or a SIREN, and the few names found are compared in Rust. `ix_contact_point_kind_value_key` exists since #54.
10. **Migration `0009_company_identifier_indexes.sql`** adds `ix_company_siren` and `ix_company_siret`, partial on
    `IS NOT NULL`. The SIRET lookup is a range on its first 9 digits. A test reads `EXPLAIN QUERY PLAN` and refuses a scan
    of `person`, `company` or `contact_point`.
11. **Speed**: `harvey-bench` has no dataset before #118. A test fills a temporary database with 5 000 persons and 2 000
    companies, and `back` reports the measured time. CI asserts the query plan, not a duration, which would be flaky.

### Command

12. `contact_find_duplicates(draft)`: a thin adapter, main capability only, read-only, no event, no `change_log`. It is
    added to §10 of `docs/SPEC.md`, and the PR says so.
13. `Debug` of the draft and of a candidate shows no value. Nothing is logged, on success or failure.

### UI

14. **Place**: `ui/src/features/contacts/duplicates/`: `useDuplicateCheck(draft)` and `DuplicateWarning`. Neither knows the
    form that holds it, so #59 uses them as they are.
15. **When it checks**: 300 ms after the last change, once the draft can match: a last name with an email that has an `@` or
    a phone of 6 digits or more; a company name with the same, or a complete SIREN or SIRET alone. Below that, no call is
    made and the panel goes away at once.
16. **Query key** `["person", "duplicates", draft]` or `["company", "duplicates", draft]`, so the `entity_changed` events
    refresh it like the other contact queries. It is not kept in the cache after use. An answer to an older draft is never
    shown as the answer to the current one; the previous panel stays until the new answer, and shows its checking state
    only when the call itself takes more than 200 ms.
17. **A failed check shows nothing** and does not retry: the warning is optional, an error message would not be.
18. **Submitting never waits for the check.** Someone who types and presses `↩` within 300 ms creates the record without a
    warning. The alternative is to delay each creation, which the issue rules out.
19. **« Ouvrir la fiche »** leaves the modal by its usual way out, so « Abandonner la saisie ? » protects what was typed, then
    goes to the record. `QuickCreateModal` gets a way for its content to ask for that close.
20. **« Utiliser ce contact »** shows only when the caller passes `onUse`. The person and company modals do not.

## Out of scope

Merging, matters and parties, warnings on detail pages, the client and prospect modals themselves (#59), duplicates across
kinds, a spelling-tolerant match.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | back | Matching rules, queries, migration, service method, core and db tests | — |
| 2 | back | Command, capability, bindings, `SPEC.md`, `schema.md`, `architecture.md` | 1 |
| 3 | front | Frames in Harvey.figcraft, exports and token map under `design/` | — |
| 4 | front | `useDuplicateCheck` and `DuplicateWarning`, with their tests | 2, 3, **your validation of the frames** |
| 5 | front | Wiring into the two modals of #58, `QuickCreateModal` close request and button label | 4, **#58 merged and this branch rebased** |

Tasks 4 and 5 are created only when their condition is met. `back` owns `crates/**` and `docs/**`, plus the generated
`ui/src/bindings.ts`; `front` owns the rest of `ui/**`, this feature's `design/` and the figcraft file.

## Acceptance criteria

- Table-driven Rust tests: accents, case, spaces, hyphens; first and last names swapped; `06 12 34 56 78`,
  `+33 6 12 34 56 78`, `0033…`, `+33 (0)6…`; email case; each legal form before and after the name, dotted, and a name
  that is only a legal form; SIREN against SIREN, SIRET against SIREN and the reverse; SIREN alone with another name;
  archived candidates flagged and last; the excluded record; homonyms without a shared contact give nothing; a shared
  contact with another name gives nothing; a secondary email matches; the cap and the order.
- An incomplete draft gives an empty list, never an error.
- No full scan in the query plans; the measured time on 5 000 persons and 2 000 companies is reported and under 50 ms.
- `Debug` of the new types contains no value (asserted).
- `contact_find_duplicates` is in `bindings.ts` and in `main.json` only.
- The frames are validated by the user before task 4 starts.
- Vitest: one call after 300 ms of silence, none for an insufficient draft, an out-of-order answer ignored, a failure
  silent; the panel with none, one and several candidates, each criterion, the archived badge; each action; `onUse` absent.
- In both modals of #58: the warning appears, `↩` and the button still create, « Ouvrir la fiche » asks before dropping the
  input, then opens the record.
- Coverage ≥ 90 % (core, db, frontend); the lint, test and bindings checks pass.
