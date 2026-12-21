# Spec: `@` mentions and `@date` inline content (#51)

Issue: GuillaumeOj/harvey#51 (epic #7). Spec refs: FR-42, FR-08 (deleted mentions), §9.3, §6.10 (`harvey://`), §7.1.
Contracts between nodes: `api-contract.md`. Design brief: `ux-brief.md`.

## 1. Goal

In every rich-text field, typing `@` opens a suggestion menu that links a Harvey entity (person, company, matter) as
a **mention chip**, or inserts a **date chip** (`@date`, `@aujourd'hui`, `@demain`, a date picker). Chips show the
entity's **current** label, open the entity, and render « élément supprimé » when it is gone (FR-08). In
`harvey-core`: extract the mentions of a document, resolve them through per-entity sources, and expose that as one
command, `mention_resolve`.

## 2. Where things stand (and how this feature copes)

| Dependency | State | What this feature does |
| --- | --- | --- |
| #49 rich-text model | merged | The schema is fixed there: `mention { entity: person\|company\|matter, id: uuid, label: 1–200 chars }`, `date { date: "YYYY-MM-DD" }`, plain text `@{label}` / `jj/mm/aaaa`, Markdown `[@label](harvey://…)`. No second schema: the editor specs mirror `ui/src/lib/richtext/document.ts`. |
| #50 editor component | merged | `createHarveySchema({ inlineContentSpecs, internalAttributes })` is the extension point; the unused `onMentionSearch` prop is replaced by the provider context (§3.6). |
| #34 core skeleton | merged | `Ctx`, `Repository::read`, `CoreError`, redaction helpers. |
| #36 change detection | merged | `entity_changed` invalidates the TanStack Query root `[entity]`; mention labels live under that root (§3.8). |
| #54 / #55 / #70 entity backends | **not started** | No `person_list`, `company_list`, `matter_list` and no entity tables yet. This feature ships the interfaces, an **empty** registry of sources (Rust and TS), fakes for the tests and graceful degradation. Each entity issue registers its source in both registries: one line each, documented. |
| #48 `harvey://` handler / opener | **not started** | Opening a mention calls `openLink("harvey://{entity}/{id}")`, today a stub. #48 makes `harvey` links navigate internally, with no change here. |
| #52 autosave | in progress, in parallel | Nothing to coordinate: chips change the document only on user insertion and edit. |

So in M1, until #54 lands, the `@` menu offers only the date entries. Mention chips that come from MCP or from a test
document resolve to « unknown » and show their snapshot label. This is the "missing provider degrades gracefully"
acceptance criterion, not a gap.

## 3. Decisions

### Core (`harvey-core`, module `richtext`; the issue says `rich_text`, the crate's module is `richtext`)

1. **`MentionTarget { entity: MentionEntity, id: Id }`**, in `richtext/mentions.rs`, serde + specta, `Hash`/`Eq`.
   `MentionEntity` (from #49) gains `Deserialize`, `Hash` and `Eq` if it lacks them. Nothing else in the #49 model changes.
2. **`richtext::mentions(&Document) -> Vec<MentionTarget>`**: walks every block, nested children, table cells and
   inline runs, and returns each target once, in first-seen order. Lead decision after back's review: the #49 parser
   now accepts a mention `id` only if, lowercased, it is a canonical `Id` (UUIDv7, RFC variant), else
   `rich_text.invalid_mention`, the same grammar as `harvey://` (#48). So every mention of a `Document` maps to an
   `Id` and `mentions` never skips or panics. It is also on `RichText`
   (`RichText::mentions()`).
3. **Resolution**: `enum Resolution { Present { label: String, archived: bool }, Deleted, Unknown }`, serde-tagged
   `status`. `Unknown` = no source is registered for that entity type (the UI shows the snapshot). `Deleted` = a
   source is registered and the id is not found (hard-deleted, FR-08). `Present` carries the current display label
   (person: « Prénom Nom », company: name, matter: « reference · title », each source decides). Its `Debug` is redacted.
4. **Sources and resolver**: trait `MentionSource` (one per entity type: `entity()` and a batched
   `lookup(&Ctx, &[Id]) -> HashMap<Id, MentionLabel>`) and trait `MentionResolver`
   (`resolve(&Ctx, &[MentionTarget]) -> Result<Vec<Resolution>, CoreError>`, output aligned with the input,
   duplicates allowed). `MentionRegistry` implements `MentionResolver` by grouping the targets per entity, calling
   each registered source **once**, and mapping. It registers at most one source per entity; a second one is a
   programming error (`register` panics, at startup; documented). The registry is built in `harvey-app`'s `AppState` and is
   **empty in M1**. #54 / #55 / #70 register `PersonMentionSource` etc. next to their repositories.
5. **Limits**: at most 1 000 targets per call, otherwise
   `Validation { field: "targets", key: "mention.too_many_targets" }`. No logging of labels or ids. A source error
   fails the whole call (`CoreError` passed through); the UI then falls back to snapshots.
6. **Hard-delete hook (FR-08 redaction)**: `RichText::redact_mention(&mut self, target: MentionTarget) -> bool`
   replaces the `label` snapshot of every mention of `target` with `DELETED_MENTION_LABEL` (« élément supprimé »), then
   derives the plain text again, and returns whether anything changed. Implementers of a hard delete (#54/#55/#70) call it on
   every rich-text column that mentions the entity, in the delete transaction, so FTS (#81) and MCP never keep the
   deleted label. Finding those documents (scan or index) is the implementer's call. This feature only documents the
   hook in `docs/architecture.md` (« Hard delete and mentions »). #54 currently lists "mention target" as linked data
   that *blocks* a hard delete. Both stay possible: the hook exists for the case where the delete is allowed.
7. **Command `mention_resolve(targets: MentionTarget[]) -> Resolution[]`**, `harvey-app`, main capability only, a
   thin adapter over `MentionRegistry`, specta bindings regenerated, added to `commands/names.rs`. It is a **§10
   addition**: back adds it to `docs/SPEC.md` §10 and the PR description says so.

### Editor (`ui/src/components/editor/mentions/`)

8. **Inline content specs** `mention` (props `entity`, `id`, `label`) and `date` (prop `date`), atoms (not editable
   inside, deleted as one character, selectable with a node selection). The default `harveySchema` now includes both, so
   every editor accepts every document #49 accepts. Their props' `data-*` attributes are registered as internal paste
   attributes by `createHarveySchema` already; `internalAttributes` is only for attributes a spec writes beyond its props
   (copy/paste inside Harvey keeps chips). External HTML never creates a chip. The load-time sanitiser
   turns an invalid mention (unknown entity, bad UUID, empty label) into text `@label`, and drops an invalid date. Rust
   stays the authority.
9. **Suggestion menu** on `@` (BlockNote `SuggestionMenuController`, trigger `@`):
   - Groups in this order: **Date** (when the query is date-like, see 10), **Personnes**, **Sociétés**, **Dossiers**. A
     type with no registered source is not shown at all.
   - Search: from the first character, debounced 150 ms, one call per type through the provider, stale calls
     aborted (`AbortSignal`), at most 8 results per group, accent- and case-insensitive on the source side.
   - States: loading (per group, no layout jump), no result (« Aucun résultat »), a source error (that group shows
     « Recherche indisponible », the other groups still work, nothing is logged). An empty query (`@` alone) shows the date
     entries and a hint, with no search call.
   - Toggle **« Inclure les archivés »** in the menu footer, off by default, reset each time the menu opens. When on,
     archived candidates are offered with the archived style (FR-08).
   - Keyboard: ↑/↓ across groups (the toggle can be reached too, ux decides how), `↩`/`Tab` inserts, `Échap` closes and leaves
     the typed `@query` as text. Selecting an entity inserts a mention chip with the candidate's label as the snapshot,
     followed by a space.
10. **Date entries** appear at the top of the menu when the query, normalised (lower case, no accents, `'` / `’`
    equal), starts with `date`, `aujourd`, `demain` or `lundi`, or is a prefix of one of them from **3 characters** (`@dat`,
    `@auj`, `@dem`, `@lun`; lead decision after ux review: from 2 characters, `@de` + `↩` would insert a date instead of
    « Delphine »). Entries: **Aujourd'hui** (with its `jj/mm/aaaa`), **Demain**, **Lundi prochain**, **Choisir une
    date…** (opens the picker). `@aujourd'hui` + `↩` inserts today directly (first entry selected).
11. **Dates**: stored as local `YYYY-MM-DD` (`LocalDate`), never an instant. "Today" is read from the system time zone
    **when the entry is chosen** (not when the menu opened). Demain = today + 1 calendar day. Lundi prochain = the
    first Monday strictly after today (today a Monday → +7). All arithmetic on calendar fields, never `+ 86 400 000 ms`,
    so DST days and midnight are exact (tested with fake timers).
12. **Date picker popover**: month grid, weeks starting Monday (`WEEK_STARTS_ON`), French month and weekday names
    (`Intl` `fr-FR`), today marked, previous/next month, the quick choices row (Aujourd'hui, Demain, Lundi prochain).
    Keyboard: arrows move by day/week, `PageUp`/`PageDown` by month, `↩` selects, `Échap` closes and returns focus to the
    editor. Opened from « Choisir une date… », or by clicking / `↩` on an existing date chip in edit mode (it then edits that
    chip). Hand-built from the brand UI kit: **no new runtime dependency** (ask the lead first if one seems needed).
13. **Date chip** shows `jj/mm/aaaa` (`formatDate`), with `aria-label` the long form (« 27 novembre 2026 »). Past/future
    styling is optional (ux decides). If kept, "past" is computed from today in the system zone at render; a chip need
    not re-render at midnight.
14. **Mention chip**:
    - Label = the resolved current label when `Present`, otherwise the stored snapshot (`Unknown`, resolution
      pending, or resolve failed).
    - `archived: true` → current label with the archived style and « archivé » in the tooltip.
    - `Deleted` → the text « élément supprimé », not clickable, not focusable as a link, no tooltip with the old label.
      The snapshot is never shown for a deleted target.
    - Hover / focus → tooltip with the type (« Personne », « Société », « Dossier ») [+ « · archivé »].
    - Click (edit and read-only modes, the chip is an atom with no caret inside) or `↩` on a node-selected chip →
      opens the entity: `openMention(target)` → `openLink("harvey://{entity}/{id}")`. `disabled` editors do not open.
    - VoiceOver: role `link`, accessible name « {label}, {type} » (« élément supprimé » for deleted, no link role).
15. **No snapshot rewrite**: the editor never rewrites a stored `label` to the current one by itself. That would dirty an
    unedited document and race #52's autosave. Plain text and FTS keep the snapshot until the user inserts the mention
    again. Refreshing snapshots on save in Rust is a possible follow-up, out of scope.

### Provider (UI)

16. **`MentionProvider`** (api-contract §2) is injected with `<MentionProviderScope provider={…}>` (React context).
    Without a scope, the editor uses the **default provider**. Its `types` and `search` come from the TS source registry
    `MENTION_SOURCES` (empty in M1; #58/#73 or the entity issues register `person_list` / `company_list` /
    `matter_list` quick-search sources). Its `resolve` calls `mention_resolve`. A **fake provider**
    (`createFakeMentionProvider(fixtures)`) ships for tests and stories.
17. **Resolution cache**: each chip reads TanStack Query key `[entity, "mention", id]`, so `entity_changed` on
    `person` refetches every person chip with no new invalidation code. A small batcher collects the keys asked for in
    the same tick and makes **one** `resolve` call. `staleTime: Infinity` (events drive freshness), `retry: false` (the Query default of 3 retries would
    re-send the whole batch), errors → snapshot. The batcher is per `QueryClient`, splits a batch into calls of at most
    `MAX_RESOLVE_TARGETS` (1 000) targets, and answers `unknown` without a call for an id that is not a lowercase UUIDv7
    (one such id would make `mention_resolve` reject the whole call). The mention entity names must equal the
    `entity_changed` entity names of #54 / #55 / #70; if one differs, that issue adds it to `DERIVED`
    (`ui/src/lib/query/entityEvents.ts`).
18. **No content in logs**: no `console.*` of queries, labels, ids or dates anywhere in `mentions/`; a test spies on
    `console` across search errors, resolve errors and insertion.

## 4. Out of scope

Entity list commands and tables (#54, #55, #70); the global `search` command (#81, the provider may switch to it);
the mention/date schema, plain text and Markdown (#49, done); `harvey://` routing itself (#48); refreshing stored
snapshots; finding the documents that mention a deleted entity (hard-delete issues); any screen embedding the editor.

## 5. Work plan

| # | Node | Task | Depends on |
| --- | --- | --- | --- |
| 1 | ux | Interaction design, low-fi, in Harvey.figcraft (Drive), page « Mentions (#51) · low-fi »: menu states and keyboard, date entries rules, picker, chip states and click/keyboard, VoiceOver; notes frame; hand off to ui | — |
| 2 | ui | Hi-fi frames in Harvey.figcraft, page « Mentions (#51) · hi-fi », light + dark, tokens only, components from the Components page; contrast table; PNG exports under `design/`; `design/ui-notes.md` (tokens per surface/state) | 1 |
| 3 | back | `richtext/mentions.rs` (target, extraction, resolution, source/resolver traits, registry, redaction hook), `mention_resolve` command + capability + names + bindings, `docs/architecture.md` and `docs/SPEC.md` §10; Rust tests | — |
| 4 | front | Editor logic, no visual: provider interface/context/default/fake, TS source registry, resolve batcher + query keys, date helpers (shortcuts, picker month model in French, DST/midnight), date-entry matching, suggestion item building/grouping, load-time sanitiser for mention/date, internal paste attributes; Vitest | 3 |
| 5 | front | Inline content specs + chips, suggestion menu, date picker popover, `harveySchema` wiring, `onMentionSearch` removed, `theme.css`, to the validated design; Vitest + Testing Library; ui review | 2, 4 |

Merge order: 1 → 2 and 3 → 4, all merged before 5 starts.

## 6. Acceptance (from the issue)

- figcraft design produced and validated before UI code (tasks 1–2 merged before 5).
- `@` opens a grouped menu fed by `MentionProvider`; selection inserts a mention chip.
- `@date` inserts a date chip via the picker or the shortcuts; stored `YYYY-MM-DD`, shown `jj/mm/aaaa`.
- Mention chips show current labels, open via `harvey://`, render « élément supprimé » and the archived style.
- `richtext::mentions`, `MentionResolver` and `mention_resolve` implemented and typed.
- A type with no provider is hidden from the menu.

## 7. Tests and gates

- Rust: extraction on nested blocks, toggles, tables and dedup; registry with fake sources (present, archived,
  deleted, unknown type, duplicates, order kept, one lookup per type, source error, too many targets); redaction hook
  (labels replaced, text re-derived, other mentions untouched); command adapter; `Debug` redaction.
- Vitest: menu keyboard flow across groups, debounce/abort, provider errors per group, missing types hidden, archived
  toggle, date-entry matching, date shortcuts with fake timers around midnight and DST (Europe/Paris last Sunday of
  March and October), picker grid (Monday first, French names, keyboard), chip states (snapshot, current, archived,
  deleted, unknown), click/`↩` → `openLink`, batching (one resolve for N chips), `entity_changed` refetch, no console
  content.
- Coverage ≥ 90 % (`harvey-core`, frontend); `test-rust`, `lint-rust`, `bun run --cwd ui test`, `typecheck`,
  `biome ci` green.
