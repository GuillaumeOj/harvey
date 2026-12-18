# API contract: app shell (#40)

What `back` (Rust, `harvey-core` + `harvey-app`) and `front` (`ui/`) agree on. Anything not here is internal to one
side.

## Rust → TypeScript (bindings, `ui/src/bindings.ts`)

### Setting `ui.sidebar_collapsed`

Declared in the `ui { … }` block of `settings!` in `crates/harvey-core/src/settings/registry.rs`:

```rust
/// The main window's sidebar is collapsed (device-local, FR-142).
UI_SIDEBAR_COLLAPSED / ui_sidebar_collapsed: bool = "ui.sidebar_collapsed" {
    scope: Device, default: false,
},
```

- `WindowState` loses its `sidebar_collapsed` field (`{ frame: Option<WindowFrame> }`); its tests and the #37 docs
  are updated. No migration: nothing ever saved it.
- TypeScript sees `SettingsValues["ui.sidebar_collapsed"]?: boolean`; the UI uses
  `useSetting("ui.sidebar_collapsed")` / `useUpdateSetting()` from `@/lib/settings` unchanged.
- A write emits `entity_changed { entity: "settings", ids: ["ui.sidebar_collapsed"], source: "app" }` (existing #37
  behaviour for Device keys).

### Event `menu_action`

`crates/harvey-app/src/events.rs`, declared and registered in `collect_events!` the same way as `EntityChanged`, emitted to the `main` window only:

```rust
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)] // + a hand-written `impl tauri_specta::Event`, as for EntityChanged
pub struct MenuAction { pub action: MenuActionKind }

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum MenuActionKind {
    Search,          // ⌘K
    New,             // ⌘N
    TimerToggle,     // ⌘T
    Settings,        // ⌘,
    Filter,          // ⌘F
    ToggleSidebar,   // ⌃⌘S
    ShortcutsHelp,   // ⌘/
}
```

TypeScript: `events.menuAction.listen(({ payload }) => …)`, `payload.action` is
`"search" | "new" | "timer_toggle" | "settings" | "filter" | "toggle_sidebar" | "shortcuts_help"`. Listening is
already granted by `core:event:allow-listen` in `capabilities/main.json`. No new command.

## Native menu (`harvey-app/src/menu.rs`)

Built in `setup` with `tauri::menu` and set as the app menu (macOS). French labels exactly; `…` is U+2026. Predefined
items get French text explicitly. Custom items (★) emit `menu_action`; the accelerator is shown in the menu.

| Menu | Items |
|------|-------|
| **Harvey** | À propos de Harvey (predefined about) · — · ★ Réglages… `⌘,` → `settings` · — · Services · — · Masquer Harvey `⌘H` · Masquer les autres `⌥⌘H` · Tout afficher · — · Quitter Harvey `⌘Q` |
| **Fichier** | ★ Nouveau… `⌘N` → `new` · ★ Rechercher dans Harvey… `⌘K` → `search` · — · ★ Démarrer ou arrêter le chrono `⌘T` → `timer_toggle` · — · Fermer la fenêtre `⌘W` |
| **Édition** | Annuler `⌘Z` · Rétablir `⇧⌘Z` · — · Couper `⌘X` · Copier `⌘C` · Coller `⌘V` · Tout sélectionner `⌘A` · — · ★ Filtrer… `⌘F` → `filter` |
| **Présentation** | ★ Afficher ou masquer la barre latérale `⌃⌘S` → `toggle_sidebar` · — · Plein écran (predefined fullscreen) |
| **Fenêtre** | Réduire `⌘M` · Zoom · — · Tout ramener au premier plan |
| **Aide** | ★ Raccourcis clavier `⌘/` → `shortcuts_help` |

`ux` may change labels or placement in `design/shell-ux.md`; back follows that file if it lands before the task
starts, else this table, and front's help sheet reads the same chords from the shortcut registry. The menu builder is a
pure function over a small item list so a unit test can assert the labels, accelerators and action mapping without a
running app.

## Window config (`crates/harvey-app/tauri.conf.json`, main window)

- `titleBarStyle: "Overlay"`, `hiddenTitle: true`, `trafficLightPosition` from the ui frames (proposal `{ x: 16, y: 18 }`).
- `transparent: true`, `windowEffects: { effects: ["sidebar"], state: "followsWindowActiveState" }`;
  `app.macOSPrivateApi: true` (and the matching `macos-private-api` tauri feature in the workspace). The release
  pipeline's checks must keep passing.
- `minWidth` stays 960, `minHeight` 640; the default size stays 1200 × 800 unless the frames say otherwise.
- `capabilities/main.json` gains `core:window:allow-start-dragging` (drag regions). `capabilities_are_exclusive` and
  the e2e config overlay keep passing.

## Frontend modules (front ↔ front, and the surface later issues use)

### `ui/src/i18n/`

```ts
// fr.json: flat { "<dotted.key>": "French text" }, keys sorted.
export type MessageKey = keyof typeof fr;
export type Locale = "fr";
export function t(key: MessageKey, params?: Record<string, string | number>): string;         // "{name}" placeholders
// PluralBase: every key K such that `${K}.one` and `${K}.other` are both MessageKeys (derived type).
export type PluralBase = /* derived from fr.json */ string;
export function tn(key: PluralBase, count: number, params?: Record<string, string | number>): string; // "<key>.one" / "<key>.other"
```

Key groups: `nav.*` (sidebar), `toolbar.*`, `quick_create.*`, `page.*` (placeholder, not found), `shortcuts.*` (help
sheet and the shortcut descriptions), `search.*` (placeholder palette), `startup.*` (#36 screens), `error.*` (ten
`AppError` kinds), `a11y.*` (landmark and control labels).

### `ui/src/lib/errors.ts`

`messageFor(error: AppError): string` keeps its signature (now reads the catalog); new
`formatAppError(err: unknown): string`: `IpcError` → its kind's message, an `AppError` → its message, anything else →
`t("error.internal")`. `isAppError` keeps working off the catalog's `error.*` keys.

### `ui/src/lib/format.ts`

```ts
export type LocalDate = string & { readonly __brand: "LocalDate" };   // "YYYY-MM-DD", a *_date column
export type UtcInstant = string & { readonly __brand: "UtcInstant" }; // ISO-8601 UTC, a *_at column
export function asLocalDate(s: string): LocalDate;    // throws on a malformed or impossible date
export function asUtcInstant(s: string): UtcInstant;  // throws unless it parses and ends in Z or an offset
export function formatDate(d: LocalDate | UtcInstant): string;  // "27/11/2026" (LocalDate: as is, no zone shift)
export function formatTime(i: UtcInstant): string;              // "14:05", system zone, 24 h
export function formatDateTime(i: UtcInstant): string;          // "27/11/2026 14:05"
export function formatMoney(cents: number): string;             // "1 234,56 €", "−1 234,56 €", "0,00 €"; throws on a non-integer
export function formatDuration(seconds: number): string;        // "1 h 05", "0 h 05" (whole minutes, floored)
export function formatTimer(seconds: number): string;           // "00:42:07", hours may exceed 99
export function formatPercentBp(bp: number): string;            // 2000 → "20 %", 1250 → "12,5 %", 55 → "0,55 %"
export const WEEK_STARTS_ON = 1;                                // Monday
export function startOfWeek(d: LocalDate): LocalDate;           // the Monday on or before d
export function todayLocalDate(now?: Date): LocalDate;          // system zone
```

Group separator U+202F, space before `€` U+00A0, minus U+2212, space before `%` U+202F (what `fr-FR` Intl emits; tests
pin the code points).

### `ui/src/app/shortcuts.ts`

```ts
export type ShortcutScope = "global" | "page" | "modal";
export type ShortcutId = "search" | "new" | "timer_toggle" | "settings" | "filter" | "toggle_sidebar"
  | "shortcuts_help" | `go.${NavId}`;
export interface ShortcutDef {
  id: ShortcutId; chord: string;            // "Mod+K", "Ctrl+Mod+S", "Mod+1"
  labelKey: MessageKey; allowInEditable?: boolean;
  group: "general" | "create_time" | "page" | "navigation"; // help-sheet group, title `shortcuts.group.<group>` (design/shell-ux.md §4)
}
export const SHORTCUTS: readonly ShortcutDef[];  // the defaults; the help sheet lists these
export function useShortcutHandler(id: ShortcutId, handler: () => void, scope?: ShortcutScope): void;
export function usePageFilter(ref: RefObject<HTMLInputElement | null>): void; // ⌘F target for the mounted page
export function usePageNew(handler: () => void): void;                         // ⌘N for the mounted page
export function dispatchShortcut(id: ShortcutId, origin: "keyboard" | "menu"): boolean; // menu events land here
export function formatChord(chord: string): string;  // "⌘K", "⌃⌘S" for the help sheet and menus in the UI
```

### Registries

- `ui/src/app/nav.ts`: `NAV_ITEMS: readonly { id: NavId; to: RoutePath; labelKey: MessageKey; icon: LucideIcon }[]`
  in sidebar order; `NavId` = `dashboard | clients | prospects | dossiers | personnes | societes | temps | facturation
  | agenda`.
- `ui/src/app/quickCreate.ts`: `registerQuickCreate({ id, labelKey, icon?, run }): () => void`,
  `useQuickCreateEntries()`; empty now.
- `ui/src/app/slots.tsx`: `TimerChipSlot`, `ApprovalsBadgeSlot`: render the component registered with
  `registerToolbarSlot("timer" | "approvals", Component)`, or nothing.
- `ui/src/app/settingsWindow.ts`: `openSettings(): void`, a no-op stub that #42 replaces with
  `settings_window_open`.

### Routes (`ui/src/app/routes.tsx`)

`/` dashboard · `/clients` · `/clients/$id` · `/prospects` · `/dossiers` · `/dossiers/$id` · `/personnes` ·
`/personnes/$id` · `/societes` · `/societes/$id` · `/temps` · `/facturation` · `/agenda` · `/validations` · unknown →
not found. `$id` is a string (a UUID, not validated here; #48 validates links). Every route renders the
« Bientôt disponible » placeholder for now; the not-found page has a link back to Tableau de bord. `/validations` has
no sidebar entry (the approvals badge, #127, leads there). Detail routes highlight their section in the sidebar.
