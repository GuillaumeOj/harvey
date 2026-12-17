# Spec — Reference lists: `ref_value`, semantics, French defaults, rules and `ref_*` commands (#39)

Issue: GuillaumeOj/harvey#39 (epic #5). Depends on #34 (pipeline, `CoreError`) and #36 (`AppState`, startup, change
feed, `From<CoreError> for AppError`). The Settings UI is #44. This feature has no screen, so ux and ui get no task.

## Base branch

The integration branch was cut from `639b64f` (#34). It lacks #35, #36 and #38. #36 is closed on GitHub, but the local
`origin/main` has no copy of it yet. **Before any code task starts, rebase the integration branch on an up-to-date
`origin/main`.** `docs/`, the app startup, `capabilities/` and `ui/src/lib/query` all come from #36.

Feature #37 (typed settings) is running in parallel and touches the same files: the next migration number,
`CHECKSUMS`, `commands/names.rs`, `capabilities/main.json`, `bindings.ts` and `startup.rs`. Whichever feature merges
second takes the next free migration number and rebases. Use **`0002_ref_value.sql`** unless #37 has already landed
on main.

## Decisions (where the issue left a choice)

| Topic | Decision |
| --- | --- |
| Defaults missing from Appendix A | The first value of `practice_area`, `party_role`, `affiliation_role` and `prospect_source` is the default. Flagged in the PR for the product owner (§15 Q6). |
| Payment-method codes | `VIR`, `CHQ`, `CB`, `PRL`, `ESP`, `PJ`, `CARPA`, `AJ`, in Appendix A order. They are fixed: only `practice_area` codes can be edited. |
| Colours | A typed `RefColor` enum holding the 10 `liste` tokens. The DB `CHECK` uses the same set. Seed colours are in the table below. |
| Semantics in TS | One flat `RefSemantic` enum: `open, converted, lost, active, inactive, former, closed, draft, issued, partially_paid, paid, cancelled, requested, partial, received`. Rust also has one typed enum per status list (`ProspectSemantic`, …) for business rules, and `RefList::semantics()` gives each list's allowed set. The UI gets a status list's semantic choices from the values themselves: a semantic value can never be deleted, so every allowed semantic is always present. |
| Trigger error | The referencing-column trigger raises `RAISE(ABORT, 'ref.wrong_list')`. `harvey-db` keeps the message of a `SQLITE_CONSTRAINT_TRIGGER` (1811) only when it is a dotted lowercase key. `CoreError` maps it to `Validation { field: "trigger", key: "<message>" }`. `ensure_in_list` returns the same key, `ref.wrong_list`. The UI matches on keys. |
| Positions | 0-based, contiguous after `reorder`; `create` appends at `max + 1`. |
| No-op calls | An update that changes nothing, or a reorder into the same order, returns the current state and writes nothing: no transaction, no `change_log` row. |
| Optimistic concurrency | Not used for `ref_value`. Edits are small and last-write-wins. |
| `code` patch | `code: Option<String>`. `Some("")` clears a practice-area code. On any other list, `code` in a patch or on create gives `Validation { field: "code", key: "ref.code_not_editable" }`. |
| Capabilities | Every `ref_*` command goes in `capabilities/main.json`: the settings window (#42) does not exist yet. #42/#44 move the mutating commands and add `settings__ref_list`, keeping one command per capability. |
| Seeding | Runs in `harvey-app` boot after migrations and **before** the change feed starts, so it emits no event. One write transaction per list that has no row, with one `change_log` `create` per value (`source = app`). |

## Schema — `ref_value` (migration `0002_ref_value.sql`)

```sql
CREATE TABLE ref_value (
    id TEXT NOT NULL PRIMARY KEY,
    list TEXT NOT NULL,
    label TEXT NOT NULL,
    code TEXT NULL,
    color TEXT NOT NULL,
    position INTEGER NOT NULL,
    semantic TEXT NULL,
    is_default INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_ref_value_list CHECK (list IN (…13…)),
    CONSTRAINT ck_ref_value_label CHECK (length(label) BETWEEN 1 AND 100),  -- characters; the service trims
    CONSTRAINT ck_ref_value_code CHECK (code IS NULL OR (length(code) BETWEEN 1 AND 10 AND code NOT GLOB '*[^A-Z0-9]*')),
    CONSTRAINT ck_ref_value_color CHECK (color IN ('bordeaux', …, 'taupe')),
    CONSTRAINT ck_ref_value_position CHECK (position >= 0),
    CONSTRAINT ck_ref_value_semantic CHECK (
        (list = 'prospect_status' AND semantic IN ('open','converted','lost'))
     OR (list = 'client_status' AND semantic IN ('active','inactive','former'))
     OR (list = 'matter_status' AND semantic IN ('open','closed'))
     OR (list = 'invoice_status' AND semantic IN ('draft','issued','partially_paid','paid','cancelled'))
     OR (list = 'provision_status' AND semantic IN ('requested','partial','received','cancelled'))
     OR (list NOT IN (…5 status lists…) AND semantic IS NULL)),
    CONSTRAINT ck_ref_value_is_default CHECK (is_default IN (0, 1)),
    CONSTRAINT ck_ref_value_active CHECK (active IN (0, 1))
) STRICT;
CREATE UNIQUE INDEX ux_ref_value_list_label ON ref_value (list, label COLLATE NOCASE);
CREATE UNIQUE INDEX ux_ref_value_list_code ON ref_value (list, code) WHERE code IS NOT NULL;
CREATE UNIQUE INDEX ux_ref_value_list_default ON ref_value (list) WHERE is_default = 1;
CREATE INDEX ix_ref_value_list_position ON ref_value (list, position);
```

The `CHECK` on a status list's semantic also makes the semantic mandatory there (a `NULL` semantic fails every
branch). Follow the conventions in `docs/schema.md` (STRICT, names, audit columns), lint with sqlfluff, and append
the migration to `CHECKSUMS`.

**Referencing-column template** (§7.1), documented in `docs/schema.md` and tested on a test-only table, using the
test-migration mechanism of #34/#38. For a column `<table>.<col>` that must point into list `<list>`:
`REFERENCES ref_value (id) ON DELETE RESTRICT`, plus two triggers, `trg_<table>_<col>_list_insert` (`BEFORE INSERT`)
and `trg_<table>_<col>_list_update` (`BEFORE UPDATE OF <col>`):
`WHEN NEW.<col> IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.<col>) IS NOT '<list>' BEGIN SELECT RAISE(ABORT, 'ref.wrong_list'); END;`

## Core — `harvey_core::reference`

- `RefList` (13 variants, serde/specta `snake_case`, `as_str`, `ALL`, `semantics() -> &'static [RefSemantic]`,
  `is_status()`), `RefSemantic`, the per-list semantic enums with `Into<RefSemantic>`, and `RefColor` (10 tokens).
- `RefValue` DTO: `id`, `list`, `label`, `code: Option<String>`, `color: RefColor`, `position: u32`,
  `semantic: Option<RefSemantic>`, `is_default`, `active`, `in_use` (computed). `Debug` is redacted (labels are user
  content): `redacted_debug!`.
- Inputs: `RefCreate { list, label, color, semantic?, code? }` and `RefPatch { label?, color?, code?, is_default? }`.
- SQL lives in `harvey_db::repos::ref_value` (functions taking `&mut SqliteConnection`). The rules live in
  `ReferenceService`. Every mutation goes through `Ctx::write` and records `Change` on entity `"ref_value"`.

### Rules and error keys

| Operation | Rule | Error |
| --- | --- | --- |
| create/update label | trimmed, non-empty | `Validation { field: "label", key: "ref.label_required" }` |
| | ≤ 100 characters | `Validation { field: "label", key: "ref.label_too_long" }` |
| | unique per list, case-insensitive (checked before the write) | `Conflict { key: "ref.label_taken" }` |
| create semantic | status list: required, from `list.semantics()` | `Validation { field: "semantic", key: "ref.semantic_required" }` / `ref.semantic_invalid` |
| | non-status list: forbidden | `Validation { field: "semantic", key: "ref.semantic_not_allowed" }` |
| create/update code | only on `practice_area` | `Validation { field: "code", key: "ref.code_not_editable" }` |
| | `^[A-Z0-9]{1,10}$` | `Validation { field: "code", key: "ref.code_invalid" }` |
| | unique per list | `Conflict { key: "ref.code_taken" }` |
| create | appended last, `active = 1`, `is_default = 0` | |
| update `is_default = true` | value must be active; previous default cleared in the same transaction | `Validation { field: "is_default", key: "ref.default_inactive" }` |
| update `is_default = false` | refused on the current default (no-op on others) | `Validation { field: "is_default", key: "ref.default_required" }` |
| update semantic | immutable: no field in the patch | |
| reorder | `ids` are exactly the list's ids (none missing, no extra, no duplicate) | `Validation { field: "ids", key: "ref.reorder_mismatch" }` |
| deactivate (`active = false`) | not the default | `Validation { field: "active", key: "ref.default_cannot_deactivate" }` |
| | not the last active value of its semantic | `Validation { field: "active", key: "ref.semantic_last_active" }` |
| reactivate (`active = true`) | always allowed | |
| delete | semantic values never (checked first) | `Validation { field: "semantic", key: "ref.semantic_not_deletable" }` |
| | not the default | `Validation { field: "is_default", key: "ref.default_not_deletable" }` |
| | not in use | `Conflict { key: "ref.in_use" }` |
| any op on an unknown id | | `NotFound { entity: "ref_value" }` |

- **Usage registry**: `RefUsage { table, column, list }` in a `const` slice, empty for now. Each feature issue adds
  its columns. `in_use` is an `EXISTS` over every registered column of the value's list; `list()` computes it for
  every row. Tests inject a registry (`ReferenceService::with_usages`, behind `test-util`) that points at the
  test-only table.
- **Helpers** for later services: `default_for(list)`, `values_with_semantic(list, semantic)`, `semantic_of(id)`,
  `ensure_in_list(id, list)` (→ `Validation { field: "ref_value", key: "ref.wrong_list" }`). Each works inside an
  open transaction (`&mut SqliteConnection`) and also has a `&Ctx` variant.
- **FR-14**: `ReferenceService` has no "set status" operation. A doc comment points #94/#95 to computed transitions.
- **Invariant**, checked by a proptest over random operation sequences: every list has exactly one default, the
  default is active, and every semantic of a status list keeps at least one active value.
- Logs: ids, list names and error keys only, never labels.

## Seed — Appendix A (`ReferenceService::seed_defaults_if_empty`)

Each list is seeded only if it has no row. The default is marked ★ and the semantic is in brackets. Positions start
at 0 and follow the order below. Ids are runtime UUIDv7s.

| List | Values → colour |
| --- | --- |
| prospect_status | ★ Nouveau [open] indigo · Contacté [open] ardoise · Rendez-vous fixé [open] pin · Proposition envoyée [open] ocre · Converti [converted] sauge · Perdu [lost] taupe |
| client_status | ★ Actif [active] sauge · Inactif [inactive] ocre · Ancien client [former] ardoise |
| matter_status | ★ Ouvert [open] indigo · En attente [open] ocre · Médiation / négociation [open] prune · Audience fixée [open] bordeaux · En délibéré [open] rouille · En appel [open] olive · Exécution [open] pin · Clos [closed] ardoise |
| invoice_status | ★ Brouillon [draft] ardoise · Émise [issued] indigo · Partiellement payée [partially_paid] ocre · Payée [paid] sauge · Annulée par avoir [cancelled] taupe · Contestée [issued] bordeaux · Irrécouvrable [issued] rouille |
| provision_status | ★ Demandée [requested] indigo · Partiellement reçue [partial] ocre · Reçue [received] sauge · Annulée [cancelled] taupe |
| practice_area | ★ Droit de la famille FAM · Droit du travail TRA · Droit des affaires AFF · Droit des sociétés SOC · Droit commercial COM · Procédures collectives PCO · Droit fiscal FIS · Droit pénal PEN · Droit immobilier IMM · Droit civil CIV · Droit administratif ADM · Droit de la consommation CON · Droit des étrangers ETR · Dommage corporel DOM · Droit de la sécurité sociale SSO · Propriété intellectuelle PI · Droit routier ROU |
| note_type | ★ Note · Appel · Rendez-vous · Visioconférence · Courriel · Courrier · Message RPVA / e-Barreau · Audience |
| party_role | ★ Demandeur · Défendeur · Partie adverse · Partie civile / victime · Prévenu / mis en cause · Intervenant · Avocat adverse · Avocat postulant / correspondant · Juridiction · Juge / greffe · Ministère public · Expert · Commissaire de justice · Notaire · Mandataire / administrateur judiciaire · Médiateur / conciliateur · Assureur · Témoin · Autre |
| affiliation_role | ★ Gérant · Président · Directeur général · Administrateur · Représentant légal · Associé · Bénéficiaire effectif · Salarié · Expert-comptable · Autre |
| event_type | Audience de plaidoirie · Audience de procédure / mise en état · ★ Rendez-vous · Délai de procédure · Échéance · Expertise · Médiation · Délibéré |
| prospect_source | ★ Bouche-à-oreille · Site web · Confrère · Ancien client · Annuaire · Protection juridique (assureur) · Désignation / commission d'office · Permanence · Autre |
| activity | ★ Rédaction · Recherche · Étude du dossier · Consultation · Rendez-vous client · Audience · Plaidoirie · Procédure / postulation · Attente audience · Correspondance · Déplacement · Négociation |
| payment_method | ★ Virement VIR · Chèque CHQ · Carte bancaire CB · Prélèvement PRL · Espèces ESP · Assureur (protection juridique) PJ · Prélèvement autorisé sur fonds CARPA CARPA · Rétribution AJ (CARPA) AJ |

Lists with no colour given above take colours by rotation in palette order: `bordeaux, rouille, ocre, olive, sauge,
pin, ardoise, indigo, prune, taupe`, where the value at position `i` gets colour `i mod 10`. The seed data is one Rust
table. A test compares it with a fixture file (`tests/fixtures/appendix_a.json`) that is written separately from
Appendix A, so a typo in one does not hide in the other.

## App — `harvey-app`

- Commands in `commands/reference.rs`, each `async`, taking `State<'_, Startup>` → `services().await?.ctx()`:
  `ref_list(list) -> Vec<RefValue>`, `ref_create(input: RefCreate) -> RefValue`,
  `ref_update(id, patch: RefPatch) -> RefValue`, `ref_reorder(list, ids) -> Vec<RefValue>`,
  `ref_deactivate(id, active: bool) -> RefValue`, `ref_delete(id) -> ()`. Each is added to `collect_commands!`,
  `COMMANDS` and `capabilities/main.json`. `ui/src/bindings.ts` is regenerated.
- In `startup::boot`, after `migrate::run` and before `ChangeFeed::start`: `ReferenceService::seed_defaults_if_empty`.
  If seeding fails, startup fails with `AppError::from(CoreError)`. MCP and the widget never call it.

## UI — `ui/`

- `ui/src/lib/reference/useRefList.ts`: `useRefList(list: RefList)` → TanStack `useQuery` with key
  `["ref_value", list]`, fetching through `unwrap(commands.refList(list))`. List names come only from `bindings.ts`.
  Invalidation needs nothing extra: `entity_changed { entity: "ref_value" }` invalidates `["ref_value"]` (#36).
- Also export `refValueKeys` (the key builders), so #44 and the pickers (#41) use the same keys.
- Tested with Vitest and `mockIPC`: success, error → `IpcError`, key shape, and invalidation on an
  `entity_changed` for `ref_value`.

## Acceptance (from #39)

- Migration and constraints as above. The trigger template is documented and tested (wrong list → `ref.wrong_list`;
  right list and `NULL` pass; `ON DELETE RESTRICT` holds). The migration test upgrades from schema v1 with the #32
  helper.
- First start seeds the 13 lists exactly as the fixture says. A second start seeds nothing (no new rows, no new
  `change_log` rows). A list that has any row is never re-seeded.
- Every rule in the table has a table-driven test. Deleting "Converti" is refused; deleting an unused extra
  non-status value works; deleting an in-use value (through the test registry) gives `ref.in_use`.
- Proptest invariant as above.
- `ref_*` are typed in `bindings.ts`, each in exactly one capability (the `capabilities_are_exclusive` test).
- Coverage: `harvey-core`/`harvey-db` ≥ 90 %, `harvey-app` ≥ 70 %, `ui/` ≥ 90 %.
- CI: `test-rust`, `lint-rust`, `test-ui`, `lint-ui`, `lint-docs` (sqlfluff, markdownlint), `sqlx prepare --check`
  if the queries are checked by macros.

## Tasks (planned)

1. **back** (opus): migration, `harvey_db::repos::ref_value`, the `DbError`/`CoreError` trigger mapping,
   `harvey_core::reference` (enums, DTOs, service, rules, registry, helpers, seed data and seeding), tests (unit,
   proptest, migration, seed fixture, trigger template) and `docs/schema.md`.
2. **back**, after 1: `harvey-app` commands, seeding at boot, `COMMANDS`, capabilities, `bindings.ts`, tests.
3. **front**, after 2: `useRefList` and `refValueKeys`, with Vitest.

## Out of scope

The Settings UI (#44), the settings window and its capability (#42), referencing columns on domain tables (each
feature issue), MCP `list_reference_values` (#125), E2E path 7 (#76), and computed status transitions (#94/#95).
