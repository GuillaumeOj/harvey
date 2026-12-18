# API contract: Tableau de bord (#45)

Typed with specta and exported to `ui/src/bindings.ts` (`cargo test -p harvey-app export_bindings`). The command
returns `Result<T, AppError>`, the existing envelope.

## Command

### `dashboard_get() -> Dashboard` (main window, `capabilities/main.json` only)

No arguments: the backend computes "today" from its `Clock` in the system time zone (spec decision 1).

```rust
pub struct Dashboard {
    pub today: LocalDate,              // "YYYY-MM-DD", the day the payload describes
    pub cards: DashboardCards,
    pub failed: Vec<DashboardSection>, // sections whose query failed (spec decision 4); their field is None
}

pub struct DashboardCards {
    pub welcome: Option<Welcome>,      // #45: Some while no row exists in `client`
    // added by later issues, one Option each (names reserved below)
}

pub struct Welcome {}                  // no fields yet

#[serde(rename_all = "snake_case")]
pub enum DashboardSection { Welcome /* , … one variant per field */ }
```

TS (shape; specta decides the exact spelling of an `Option`, `T | null`):

```ts
type Dashboard = { today: string; cards: DashboardCards; failed: DashboardSection[] };
type DashboardCards = { welcome: Welcome | null };
type DashboardSection = "welcome";
```

Errors:

| `AppError` | When | UI |
|---|---|---|
| `Storage` | database busy after retries | query client retries (3×); then page-level error if no data yet |
| `Maintenance` | maintenance lock held | same as `Storage` |
| `SchemaMismatch` | — | (the startup screen catches this first) |
| `Internal` | a bug outside a section | page-level error if no data yet |

A section's own non-fatal error never reaches the UI as an `AppError`: it shows up in `failed`.

## Reserved section names (FR-120 order)

Field name = `DashboardSection` variant (snake_case) = UI card `id` = key of `DASHBOARD_ORDER`.

| Order | Section | Card | Owner |
|---|---|---|---|
| 0 | `welcome` | Bienvenue | #45 |
| 10 | `agenda` | Agenda (aujourd'hui et 7 jours) | #107 |
| 20 | `reminders` | Rappels dus / en retard | #107 |
| 30 | `running_timer` | Chronomètre | #123 |
| 40 | `time_totals` | Temps aujourd'hui / cette semaine | #123 |
| 50 | `unbilled_time` | Temps non facturé | #123 |
| 60 | `unpaid_invoices` | Factures impayées / en retard | #123 |
| 70 | `prospects_by_status` | Prospects actifs par statut | #59 |
| 80 | `recent_matters` | Dossiers récents | #74 |
| 90 | `backup` | Sauvegarde | #66 |
| 100 | `mcp_approvals` | Validations Claude en attente | #127 |
| 110 | `calendar_sync` | Alertes de synchronisation agenda | #107 |

## Recipe: adding a card (for later issues)

1. Core: add `pub <name>: Option<YourSection>` to `DashboardCards`, the `DashboardSection::<Name>` variant, and the
   repo method (one bounded, indexed query; returns `None` when the card has nothing to show per its own rule, or
   `Some` with an empty list when the card shows its empty state). Test it with a fake repo and `FakeClock`.
2. Regenerate `bindings.ts`.
3. UI: in your feature, `registerDashboardCard({ id: "<name>", order: DASHBOARD_ORDER.<name>, size, titleKey,
   select: (d) => d.cards.<name>, component, … })` in `ui/src/features/<feature>/dashboard.ts`, and add one import of
   that file to `ui/src/features/dashboard/cards/index.ts`. Invalidation: `["dashboard"]` already refetches on every `entity_changed`; add
   your own events (e.g. `timer_changed`) next to your card.

## UI module (`ui/src/features/dashboard/`)

| Export | What |
|---|---|
| `registerDashboardCard(card): () => void` | adds a card; returns its remover (tests) |
| `DASHBOARD_ORDER` | the order constants above |
| `DashboardCardDef<S>` | `{ id, order, size: "compact" \| "wide" \| "full", titleKey, seeAll?, select, isEmpty?, emptyKey?, accent?, component }` |
| `dashboardQuery` | `queryOptions({ queryKey: ["dashboard"], queryFn: commands.dashboardGet → unwrap })` |
| `DashboardPage` | the `/` route component |
| `DashboardCard` | the chrome, for cards that need it directly |
