# Dashboard shell, card framework and `dashboard_get` (#45)

Spec refs: FR-120, §9.2 (Tableau de bord), §10 `dashboard_get`, NFR-04 (< 100 ms p95, like list views), NFR-02 (no
client data in logs), NFR-05 ("today" in the system time zone). It depends on #34 (`Ctx`, repository traits, `Clock`)
and #40 (shell, route `/`, theme, i18n), both closed and merged. #36 (`entity_changed` → query invalidation) is merged
too, and its `DEFAULT_DERIVED` already invalidates `["dashboard"]` on every entity.

## Goal

The Tableau de bord (route `/`) becomes a real page: a responsive grid of cards. Each card comes from a **registry**
(UI) fed by one **optional section** of the `dashboard_get` payload (core). A later issue adds a card with one
`registerDashboardCard(...)` call and one `Option<…>` field in `DashboardCards`, and touches nothing else. In this
issue the only section is `welcome`, shown while the database has no client or prospect (always, until #57 creates the
`client` table). The card chrome (title, « Voir tout », loading, empty, error, warning accent, compact / wide) is
built and tested now, so every later card looks the same.

## Design first

`ux` writes `design/dashboard-ux.md` from `ux-brief.md`, then hands off to `ui`. `ui` builds the frames in the shared
**Harvey.figcraft** on Google Drive, on a new page named `Dashboard` (never a `.figcraft` file in the repo): hi-fi,
light and dark, `Harvey · Couleurs` / `Harvey · Dimensions` variables, Brand guide components, Lucide icons as
component instances. Frames, from the issue:
- the target grid with the full FR-120 card set (so later issues follow it), light + dark;
- the generic card: loading skeleton, empty, error (« Impossible de charger »), with content, with warning accent,
  compact vs wide;
- the M1 state: welcome card (fresh database) with the M1 cards that land later in M1 (#59 prospects, #66 backup);
- narrow window (single column) and wide window.
`ui` exports PNGs under `design/` with a `design/README.md` mapping each element to a token or class, plus a WCAG AA
contrast table. Any new asset (an illustration for the welcome card, if `ux` asks for one) goes under `brand/`. I
check the design, then you validate it, and only then does the dashboard UI task start. `ui` then reviews `front`'s
work. `back` does not depend on the design and starts at once.

## Decisions

1. **Core service.** `harvey_core::dashboard::DashboardService` holds a `Ctx` and a `DashboardRepo` (decision 2).
   - `today(&self) -> LocalDate`: `ctx.clock().today()`, i.e. today in the system time zone (`SystemClock`) or the
     fake's zone (tests).
   - `get(&self, today: LocalDate) -> Result<Dashboard, CoreError>`: builds every section for `today` (and
     `ctx.clock().now()` for sections that need an instant, e.g. #107's 30-minute threshold) in **one read
     transaction**, so all cards show the same snapshot.
   - The command calls `svc.get(svc.today())`; MCP's `get_dashboard` (#111+) will do the same.
   - `Dashboard { today: LocalDate, cards: DashboardCards, failed: Vec<DashboardSection> }`. `today` is echoed so the
     UI knows which day the payload describes (decision 8).
2. **Sections, one bounded query each, through a repository trait.** `DashboardCards` is a struct with one
   `Option<T>` field per FR-120 card, `#[serde(default)]`-friendly, added by the issue that owns the card. This issue
   adds only `welcome: Option<Welcome>`. The reads go through a `DashboardRepo` trait (one method per section; SQL
   implementation over `Db`, fakes in tests), so `DashboardService` is unit-tested with fake repositories and
   `FakeClock`. `back` proposes the exact trait shape in its plan (it must keep "one read transaction" for the SQL
   implementation and make a fake trivial to write); I approve it before code, since every later card issue extends
   it. `DashboardSection` is a snake_case enum naming the sections (`welcome` now), one variant per field.
3. **`welcome`.** `Some(Welcome {})` when there is **no row in `client`** (prospects are clients with a prospect
   status; archived rows count as "already started", so the welcome card does not come back after archiving
   everything). Until #57 creates `client`, the SQL implementation returns "no client" without a query, with a
   `TODO(#57)`: welcome is always shown in this issue. `Welcome` is an empty struct for now (later fields possible);
   `back` checks what specta emits and keeps it usable in TS. The check is an `EXISTS`, never a full count.
4. **One failing section does not fail the page.** A section whose query returns an error:
   - `Storage`, `Maintenance`, `SchemaMismatch` → the whole `dashboard_get` fails with that error (the query client
     already retries `Storage` / `Maintenance`);
   - any other error → that section is `None`, its `DashboardSection` is pushed to `failed`, and the error kind is
     logged (`tracing::warn!`, kind and section name only). The card shows its error state.
5. **Command.** `dashboard_get() -> Dashboard`, typed with specta, thin adapter like `ref_*`, listed in `COMMANDS`
   and granted in `capabilities/main.json` only. Logs: section names, counts, duration — never names or field values.
   A debug-level span records the duration so NFR-04 can be measured later with the seeded dataset (RL3); no
   benchmark in this issue.
6. **Section registry (UI)**, revised in design round 2 (`design/dashboard-ux.md` §11).
   `ui/src/features/dashboard/registry.ts`, on the existing `createRegistry`:
   ```ts
   registerDashboardCard({
     id: "agenda",                       // a DashboardSection: ties the element to `failed`
     order: DASHBOARD_ORDER.agenda,      // sorts inside its region (ties by id)
     region: "cards",                    // "status" | "banner" | "kpis" | "time" | "cards"
     span?: { wide: 1 | 2 | 3, regular: 1 | 2 }, // region "cards" only; narrow is always 1; default 1 / 1
     titleKey: "dashboard.agenda.title", // card h2, band h2, strip-cell label or chip label
     seeAll?: { to: "/agenda", labelKey?: … },
     select: (d) => d.cards.agenda,      // undefined / null → not rendered
     isEmpty?, emptyKey?,
     accent?: (section) => "warning" | undefined,
     component: AgendaCard,              // receives the selected section, non-null
   });
   ```
   `size` and `"full"` are gone. `DASHBOARD_ORDER` and each section's region and span are in `api-contract.md`.
   Cards register at import time: a feature's card lives in `ui/src/features/<feature>/dashboard.ts` (the welcome
   banner in `ui/src/features/dashboard/cards/welcome.tsx`). `ui/src/features/dashboard/cards/index.ts` imports
   each of them once, and the dashboard page imports that index.
7. **Page, regions and chromes.**
   - Route `/` renders `DashboardPage` instead of the placeholder (`routes.tsx`: only that line changes).
   - Header: `h1` + the date from the payload's `today` (`dashboard-ux.md` §1.2). Then the regions, in a fixed order:
     `status` → `banner` → `kpis` → `time` → `cards`. A region with no present section renders nothing.
   - Layouts by container query on the dashboard box inside the 24 px padding (unpadded `@container` wrapper):
     **narrow** < 30 rem, **regular** 30–67.99 rem, **wide** ≥ 68 rem. A 960 px window at 100 % text is regular:
     Agenda | Rappels and the three time cells each stay on one row. `front` checks in WKWebView that rem in
     container queries follows the root font size (fallback: a CSS variable).
   - The framework builds every region's chrome with the same states (loading, empty, error with « Réessayer »,
     content, warning accent, per-element error boundary):
     - `DashboardCard` with a 3 / 2 / 1-column grid and per-card spans;
     - `KpiBand` + `KpiTile` (label, figure, context, optional progress, optional accent);
     - `TimeStrip` + `StripCell`;
     - `StatusChips` + `StatusChip` (`tone` ok / warning / neutral, optional link or button);
     - `DashboardBanner`.
     Only `welcome` has real data in #45; the other chromes are tested with fixture sections registered in tests.
     The prospects donut is #59's card component, not framework.
   - First load: every registered element shows its skeleton. Refetches keep the previous data on screen. A failed
     `dashboard_get` with no data yet shows one page-level error block with « Réessayer ».
   - Strings in `fr.json`, *vouvoiement*; tokens only; keyboard, landmarks and VoiceOver per `dashboard-ux.md` §13.
8. **Freshness.** Query `['dashboard']` (`staleTime` from the client defaults):
   - `entity_changed` → already invalidated by #36's `DEFAULT_DERIVED`; this issue adds the test.
   - Window focus → `useDashboardFocusRefresh` invalidates `['dashboard']` on the window `focus` event (the global
     `refetchOnWindowFocus` stays `false`, and TanStack's own focus manager only listens to `visibilitychange`, which
     a Tauri window switch does not fire).
   - Local midnight → a timer invalidates at the next local midnight while the page is mounted, and on focus a
     payload whose `today` differs from `todayLocalDate()` is refetched at once. So "today" never goes stale overnight.
9. **No client data anywhere it should not be.** The payload is UI data only; it is not cached anywhere but the
   query cache; logs carry section names, kinds and durations.

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | ux | Dashboard UX spec (`design/dashboard-ux.md`) | — |
| 2 | ui | Dashboard hi-fi frames in Harvey.figcraft, exports and token map | 1 |
| 3 | back | `DashboardService`, `DashboardRepo`, `welcome` section, `dashboard_get` (plan first) | — |
| 4 | front | Dashboard page, card registry, grid, chrome, welcome card, freshness (plan first) | 2, 3 (design validated by you first) |

Module ownership, so the branches do not conflict:
- `back` owns `crates/**`, `capabilities/**` and the regenerated `ui/src/bindings.ts`.
- `front` owns `ui/**` (except `bindings.ts`) and the catalog; outside `ui/src/features/dashboard/` it only touches
  `routes.tsx` (the `/` route) and `fr.json`. #41 (shared components) runs in parallel in another feature: `front`
  does not add to `ui/src/components/ui/`, the card chrome lives in the feature folder.
- `ux` and `ui` write only under this feature folder's `design/` and `brand/`.

## Acceptance criteria

- The design is produced in Harvey.figcraft and validated before task 4 starts.
- `DashboardService::get` and `dashboard_get` exist, specta-typed, granted in `main.json` only; the capability checker
  and the `COMMANDS` test pass.
- A later card needs one `registerDashboardCard` call and one optional field (plus its `DashboardSection` variant
  and repo method); `api-contract.md` shows the recipe.
- On a fresh database the welcome card shows. Loading, empty, error (render error and `failed` section), warning
  accent, compact and wide all work and are tested.
- The dashboard refetches on `entity_changed`, on window focus and after local midnight.
- Tests:
  - Rust: `DashboardService` with fake repositories and `FakeClock`: welcome on/off, `today()` across local midnight
    (`MIDNIGHT_CROSSINGS`, DST nights), a failing section → `failed` and the others intact, a `Storage` error → the
    whole call fails; the SQL repo against a migrated temp DB; the command's adapter.
  - Vitest: registry ordering (order then id), `None` sections hidden, `failed` → error state, error boundary
    isolation, skeleton on first load only, page-level error and retry, refresh on a mocked `entity_changed`, on
    `focus`, at midnight (fake timers, `Europe/Paris`).
- Coverage ≥ 90 % (`harvey-core`, `ui/`), `harvey-app` ≥ 70 %; CI `lint-rust`, `test-rust`, `lint-ui`, `test-ui` green.

## Out of scope

Cards owned by other issues: prospects by status #59; backup #66; recent matters #74; running timer, time today /
week, unbilled, invoices #123 (timer chip #85); agenda, reminders, sync warnings #107; MCP approvals #127. The MCP
`get_dashboard` tool. Onboarding (#46). Performance benchmarks (RL3).

## Design round 2 (user review, 2026-12-19)

The user did not validate the first design. Their verdict: the dashboard gives a lot of useful information, but it
does not feel like a dashboard. It reads as a mess, and a user cannot quickly find each piece of information or see
the most important points. Changes asked:

1. The welcome hero takes too much space.
2. Chronomètre, Temps travaillé and Temps non facturé must be more concise and use less height.
3. Prospects actifs par statut becomes a pie (donut) chart, not a list.
4. On smaller screens, Agenda and Rappels share one row.
5. Same for the Chronomètre / Temps travaillé / Temps non facturé group.
6. Sauvegarde and Synchronisation de l'agenda must not be big cards.
7. New: KPIs of the current month, meaning everything the lawyer needs to run the practice: billing against a monthly
   target, what is invoiced, collected and still due, unbilled time, and hours.

Consequences:
- `ux` reworks the hierarchy (KPIs first, then what to act on today, then lists, then small system statuses) and the
  card sizes. `ui` redraws the frames. The frontend task waits for the user's validation again.
- The framework gains the regions and spans `ux` defined; Decisions 6–7 and `api-contract.md` are updated to match.
  The backend is unchanged: section names, orders and regions are UI-side, and `month_kpis` is only a reserved name.
- Section `month_kpis` is reserved (its order is set by the new design). Its data and the **monthly billing target**
  setting do not exist yet. They belong to a later billing issue, like the other cards' data. #45 designs the card and
  reserves its slot. It does not compute KPIs.
- "Smaller screens" includes a 960 px window at 100 % text: the two rows above must stay side by side there. Only the
  narrow reflow case (150 % text, a container under 44 rem) may stack them.
