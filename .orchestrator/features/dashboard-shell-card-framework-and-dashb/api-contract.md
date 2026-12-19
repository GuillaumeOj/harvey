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

## Reserved section names (order, region, span)

Field name = `DashboardSection` variant (snake_case) = UI `id` = key of `DASHBOARD_ORDER`. Regions render in the
fixed order `status`, `banner`, `kpis`, `time`, `cards`; `order` sorts inside a region. Spans apply to `cards` only
(wide / regular; narrow is always 1).

| Order | Section | Region | Span | Element | Owner |
|---|---|---|---|---|---|
| 0 | `welcome` | banner | — | Bienvenue banner | #45 |
| 10 | `month_kpis` | kpis | — | Mois en cours, 6 tiles | later billing issue (needs the new monthly target setting) |
| 20 | `running_timer` | time | — | Chronomètre cell | #123 |
| 30 | `time_totals` | time | — | Temps travaillé cell | #123 |
| 40 | `unbilled_time` | time | — | Non facturé cell | #123 |
| 50 | `agenda` | cards | 2 / 1 | Agenda (today and 7 days) | #107 |
| 60 | `reminders` | cards | 1 / 1 | Rappels due / overdue | #107 |
| 70 | `unpaid_invoices` | cards | 1 / 1 | Factures impayées (list, no accent) | #123 |
| 80 | `prospects_by_status` | cards | 1 / 1 | Prospects actifs par statut (donut) | #59 |
| 90 | `recent_matters` | cards | 1 / 2 | Dossiers récents | #74 |
| 100 | `backup` | status | — | Sauvegarde chip | #66 |
| 110 | `calendar_sync` | status | — | Agenda sync chip (`Some` whenever an account is connected) | #107 |
| 120 | `mcp_approvals` | status | — | Validations Claude chip | #127 |

Each element's content, states and copy: `design/dashboard-ux.md` §2–§8 and §14.

## Recipe: adding a card (for later issues)

1. Core: add `pub <name>: Option<YourSection>` to `DashboardCards`, the `DashboardSection::<Name>` variant, and the
   repo method (one bounded, indexed query; returns `None` when the card has nothing to show per its own rule, or
   `Some` with an empty list when the card shows its empty state). Test it with a fake repo and `FakeClock`.
2. Regenerate `bindings.ts`.
3. UI: in your feature, `registerDashboardCard({ id: "<name>", order: DASHBOARD_ORDER.<name>, region, span?, titleKey,
   select: (d) => d.cards.<name>, component, … })` in `ui/src/features/<feature>/dashboard.ts`, and add one import of
   that file to `ui/src/features/dashboard/cards/index.ts`. Invalidation: `["dashboard"]` already refetches on every `entity_changed`; add
   your own events (e.g. `timer_changed`) next to your card.

## UI module (`ui/src/features/dashboard/`)

| Export | What |
|---|---|
| `registerDashboardCard(card): () => void` | adds a card; returns its remover (tests) |
| `DASHBOARD_ORDER` | the order constants above |
| `DashboardCardDef<S>` | `{ id, order, region, span?, titleKey, seeAll?, select, isEmpty?, emptyKey?, accent?, component }` |
| `dashboardQuery` | `queryOptions({ queryKey: ["dashboard"], queryFn: commands.dashboardGet → unwrap })` |
| `DashboardPage` | the `/` route component |
| `DashboardCard`, `KpiTile`, `StripCell`, `StatusChip` | the chromes, for components that need them directly |
