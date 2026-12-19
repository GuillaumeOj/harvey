# API contract: `@` mentions and `@date` (#51)

Contracts between back and front, and with the entity issues (#54, #55, #70, #58, #73) and #48. Rust names are in
`harvey-core`; TypeScript is under `ui/src/components/editor/mentions/` unless noted.

## 1. Core (Rust, `harvey_core::richtext`)

```rust
// richtext/mentions.rs, re-exported from richtext
#[derive(Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]   // Debug by hand: the entity only, never the id
pub struct MentionTarget { pub entity: MentionEntity, pub id: Id }

pub fn mentions(doc: &Document) -> Vec<MentionTarget>;          // deduplicated, first-seen order (#49 parser accepts UUIDv7 ids only)
impl RichText { pub fn mentions(&self) -> Vec<MentionTarget>; }

/// The current label of a found entity. Debug redacted.
pub struct MentionLabel { pub label: String, pub archived: bool }

#[derive(Serialize, specta::Type)]                               // Debug redacted (prints the status only)
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Resolution {
    Present { label: String, archived: bool },
    Deleted,
    Unknown,                                                     // no source registered for that entity type
}

pub trait MentionSource: Send + Sync {
    fn entity(&self) -> MentionEntity;
    /// One read for all `ids`; a missing id = not found (→ Deleted).
    fn lookup<'a>(&'a self, ctx: &'a Ctx, ids: &'a [Id])
        -> BoxFuture<'a, Result<HashMap<Id, MentionLabel>, CoreError>>;
}

pub trait MentionResolver: Send + Sync {
    /// Output aligned with `targets` (same length, same order; duplicates allowed).
    fn resolve<'a>(&'a self, ctx: &'a Ctx, targets: &'a [MentionTarget])
        -> BoxFuture<'a, Result<Vec<Resolution>, CoreError>>;
}

#[derive(Default)]
pub struct MentionRegistry { /* one Arc<dyn MentionSource> per entity */ }
impl MentionRegistry {
    pub fn register(&mut self, source: Arc<dyn MentionSource>);   // a second source for one entity: panics
    pub fn has(&self, entity: MentionEntity) -> bool;
}
impl MentionResolver for MentionRegistry { /* groups per entity, one lookup each */ }

pub const MAX_RESOLVE_TARGETS: usize = 1_000;                   // over → Validation { field: "targets", key: "mention.too_many_targets" }
pub const DELETED_MENTION_LABEL: &str = "élément supprimé";
impl RichText {
    /// Hard-delete hook (FR-08): every mention of `target` gets DELETED_MENTION_LABEL as its snapshot; the plain
    /// text is derived again. Returns whether anything changed.
    pub fn redact_mention(&mut self, target: MentionTarget) -> bool;
}
```

(`BoxFuture` = `Pin<Box<dyn Future<Output = T> + Send + 'a>>`, or the crate's existing async style if it has one.
back picks one; the shape stays.)

**Registering a source (entity issues).** Implement `MentionSource` next to the entity repository (for example
`contacts::PersonMentionSource`). Register it in `harvey-app` where `AppState` builds the registry: one line,
`registry.register(Arc::new(PersonMentionSource))`. The display label rule belongs to the source: person « Prénom Nom »,
company `name`, matter « reference · title ».

## 2. Command (`harvey-app`, main capability)

```ts
// bindings.ts (generated)
commands.mentionResolve(targets: MentionTarget[]): Promise<Result<Resolution[], AppError>>
type MentionTarget = { entity: MentionEntity; id: string };
type Resolution =
  | { status: "present"; label: string; archived: boolean }
  | { status: "deleted" }
  | { status: "unknown" };
```

Tauri name `mention_resolve`, listed in `commands/names.rs` and in the main capability only, not in the settings
window's. It never writes and never logs. It is a §10 addition, recorded in `docs/SPEC.md` §10.

## 3. `MentionProvider` (UI)

```ts
import type { MentionEntity } from "@/lib/richtext/document";

type MentionKey = `${MentionEntity}:${string}`;                  // mentionKey({ entity, id })
type MentionTarget = { entity: MentionEntity; id: string };
type MentionCandidate = {
  entity: MentionEntity; id: string; label: string;              // label becomes the stored snapshot
  subtitle?: string;                                             // e.g. a matter's client, a person's company
  archived: boolean;
};
type Resolved = { label: string; archived: boolean } | "deleted";
// `limit` applies after ordering: with `includeArchived`, live candidates come first, then archived ones.
type SearchOptions = { includeArchived: boolean; limit: number; signal: AbortSignal };

interface MentionProvider {
  /** Types that can be searched. A type not listed is hidden from the menu. */
  readonly types: readonly MentionEntity[];
  /** Candidates of `types` for `query` (≥ 1 char). The menu always passes one type per call, so a rejection marks that group only. */
  search(query: string, types: readonly MentionEntity[], opts: SearchOptions): Promise<MentionCandidate[]>;
  /** Current state of `targets`. A key missing from the map = unknown → snapshot label. */
  resolve(targets: readonly MentionTarget[]): Promise<Map<MentionKey, Resolved>>;
}

function MentionProviderScope(props: { provider: MentionProvider; children: ReactNode }): JSX.Element;
function useMentionProvider(): MentionProvider;                  // the scope's, else the default provider

// Sources the default provider searches. Empty in M1; entity UI issues register theirs.
type MentionSource = {
  entity: MentionEntity;
  search(query: string, opts: SearchOptions): Promise<MentionCandidate[]>;
};
function registerMentionSource(source: MentionSource): void;    // one per entity; a second one throws
const defaultMentionProvider: MentionProvider;                  // types = registered sources; resolve = mention_resolve

function createFakeMentionProvider(fixtures: {
  candidates?: MentionCandidate[];                               // filtered accent/case-insensitively by label
  resolved?: Record<MentionKey, Resolved>;
  types?: MentionEntity[];                                       // default: the types present in candidates
  delayMs?: number; failSearch?: MentionEntity[]; failResolve?: boolean;
}): MentionProvider;
```

`search` is called once per visible type, so a failing source does not hide the others. The default provider's
`resolve` maps `present` → `{label, archived}`, `deleted` → `"deleted"`, `unknown` → no key. A command error rejects,
and the chips then show snapshots.

**Registering a UI source (entity UI issues, e.g. #58).** `registerMentionSource({ entity: "person", search: (q, o)
=> commands.personList({ quickSearch: q, archived: o.includeArchived, limit: o.limit }).then(toCandidates) })`,
once, in the module that owns the entity's queries.

## 4. Resolution cache

- Query key per chip: `[entity, "mention", id]` (root = the entity name, so `entity_changed` refetches it through
  `rootsFor` from #36 with no change there).
- `useMentionResolution(target): { status: "pending" | "unknown" | "present" | "deleted"; label?: string; archived?: boolean }`.
  The batcher collects the keys requested in one tick and makes one `provider.resolve` (several if more than
  `MAX_RESOLVE_TARGETS` keys), then fills each key. An id that is not a lowercase UUIDv7 is `unknown` without a call.
  `staleTime: Infinity`, `retry: false`.
- The entity part of the key must be the `entity` of the `entity_changed` event of that entity's backend; if a backend
  uses another name, it adds `DERIVED[name] = [entity]` (`ui/src/lib/query/entityEvents.ts`).

## 5. Editor integration

- `ui/src/components/editor/schema.ts`: `harveySchema = createHarveySchema({ inlineContentSpecs: { mention, date } })`.
  `HarveyBlock` / `EditorDocument` therefore include both inline types, matching `ui/src/lib/richtext/document.ts`.
- `RichTextEditor`: the `onMentionSearch` prop (#50 slot, never used) is **removed**. The provider comes from context.
  Its other props are unchanged.
- Opening: `openMention(target)` → `openLink(\`harvey://${entity}/${id}\`)` (`ui/src/lib/open-link.ts`, stub until #48).
  #48 routes `harvey` links internally: `person` → `/personnes/$id`, `company` → `/societes/$id`, `matter` → `/dossiers/$id`.
- Dates: `ui/src/components/editor/mentions/dates.ts` builds on `ui/src/lib/format.ts` (`LocalDate`,
  `todayLocalDate`, `startOfWeek`, `addDays`, `formatDate`, `WEEK_STARTS_ON`): `today()`, `tomorrow()`, `nextMonday()`,
  `monthGrid(year, month)` (weeks Monday-first), `frenchMonthName(m)`, `longDateLabel(d)`.
