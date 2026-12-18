# App shell: sidebar, router, toolbar, theme, French i18n and formatting, keyboard shortcuts (#40)

Spec refs: §9.1, §9.3, §8.1, NFR-05, NFR-07, §6.2, §6.10, FR-142. Depends on #19 (closed). Builds on #36 (query client,
`StartupGate`) and #37 (settings registry, `useSetting`), both closed and merged on GitHub `main`.

## Goal

Replace the scaffold placeholder in the main window with the frame every screen lives in: a collapsible, vibrant
sidebar with the nine sections and « Réglages », a toolbar with the search trigger and three slots (timer, quick
create, approvals), a typed TanStack Router route tree whose unbuilt pages show « Bientôt disponible », a French i18n
catalog that every visible string goes through, `fr-FR` formatters, and a scoped keyboard-shortcut layer mirrored
in the native macOS menu.

## Base branch

The integration branch was cut from a stale local `main` (it lacks #36 and #37). Before any code task starts, the
integration worktree must be rebased onto the fetched `origin/main`. Design tasks (ux, ui) only write under this
folder's `design/` and `brand/`, so they can start before the rebase; code tasks (back, front) are created in
`backlog` and moved to `ready` once the rebase is verified.

## Design first

`ux` writes `design/shell-ux.md` (states, behaviour, copy, shortcut table, menu) from `ux-brief.md`, then hands off
to `ui`, who produces the figcraft frames listed in the issue (hi-fi, light + dark, `Harvey · Couleurs` /
`Harvey · Dimensions` variables, Brand guide components), exports PNGs under `design/` with a `design/README.md` that
maps every element to a token or class (as #36 did), and adds any new token to `brand/tokens.json` (regenerating
`brand/generated/`). I validate the design before the shell UI task starts. `ui` then reviews `front`'s work.

## Decisions

1. **Router: code-based TanStack Router route tree, hash history.** No file-based codegen plugin. `createHashHistory`
   so a dev reload keeps the page and no server fallback is needed under `tauri://`. Routes and their typed params
   are in `api-contract.md`; `harvey://` links (#48) will call `router.navigate` with these paths.
2. **Sidebar collapse is a new `Ui` setting `ui.sidebar_collapsed: bool` (scope `Device`, default `false`).**
   #37 declared `ui.window_state` as `Internal` (Rust only) with a `sidebar_collapsed` field nothing reads yet. The
   webview cannot read an Internal key, so the flag moves to its own exposed key and the field is removed from
   `WindowState` (never saved yet: no data to migrate). The frontend reads and writes it with `useSetting` /
   `useUpdateSetting`. Being Device-scoped, a write emits `entity_changed` for `settings` (#37 decision 4).
3. **Auto-collapse at narrow width does not touch the setting.** Below the breakpoint `ux` fixes (proposal:
   window width < 1 100 px; the window minimum stays 960 px), the sidebar is shown collapsed whatever the setting
   says; at or above it, the setting rules again. Toggling while narrow does not write the setting (behaviour of the
   expanded state while narrow is `ux`'s call).
4. **Vibrancy: transparent window with the macOS `sidebar` effect, behind `macOSPrivateApi`.** Tauri needs
   `transparent: true` for `windowEffects` to show, and a transparent window on macOS needs `app.macOSPrivateApi:
   true` (the `macos-private-api` feature). Harvey ships with Developer ID, not through the App Store (§6.8, §13), so the
   private-API flag is acceptable. The content area and toolbar paint an opaque `bg-background`; only the sidebar
   lets the effect through, with a token `ui` defines (a translucent sidebar surface, plus the opaque
   `--surface-barre-laterale` as fallback when `prefers-reduced-transparency` is on). If the private API turns out to be
   a problem in review, the fallback is an opaque sidebar with no other change.
5. **Overlay title bar.** `titleBarStyle: "Overlay"`, `hiddenTitle: true`, traffic lights inset into the sidebar header
   (`trafficLightPosition` from the frames). The toolbar and the sidebar header are drag regions
   (`data-tauri-drag-region`), so `core:window:allow-start-dragging` is added to `capabilities/main.json`.
6. **Native menu, French, built in Rust; one `menu_action` event.** The app replaces Tauri's default macOS menu with a
   French one (structure in `api-contract.md`). It keeps the predefined Édition items, or copy and paste stop working
   in WKWebView. Custom items emit a typed `menu_action { action }` event to the main window; the webview runs the
   same registry action a keystroke would. Keystrokes are handled in the webview first: the shortcut layer calls
   `preventDefault()` on every chord it owns (even when it suppresses it inside an input), so WebKit does not pass it on
   to the menu. A menu event that arrives within 100 ms of the keyboard dispatch of the same action is dropped, as a
   guard against a double fire. Menu clicks with the mouse always run the action.
7. **Shortcut scopes.** `global` (always), `page` (registered by the mounted route, replaced on navigation), `modal`
   (while a modal is open: modal shortcuts win and page shortcuts are suspended; global ones stay). In an editable
   target (`input`, `textarea`, `select`, `[contenteditable]`, the editor), only chords marked `allowInEditable`
   fire: `⌘K` and `⌘,` are, `⌘N`, `⌘F`, `⌘T` and `⌘1…⌘9` are not. An event a child already default-prevented is ignored.
8. **Defaults.** `⌘K` search (placeholder palette until #82), `⌘N` contextual new (the page's handler, else opens the
   « + » menu), `⌘T` timer toggle (no-op until #85), `⌘,` settings (`openSettings()` stub, no-op until #42 adds
   `settings_window_open`), `⌘F` focus the page's registered filter field (no-op if none), `⌘/` shortcut help sheet,
   `⌃⌘S` toggle the sidebar, `⌘1…⌘9` the nine sections in sidebar order. `ux` may adjust the last two.
9. **i18n: flat dotted keys in `ui/src/i18n/fr.json`.** `MessageKey` is derived from the JSON type; `t(key, params?)`
   interpolates `{name}` placeholders; `tn(key, count, params?)` picks `<key>.one` / `<key>.other` with
   `Intl.PluralRules("fr-FR")`. A `catalogs` map keyed by locale (only `fr` now) and a check that any added catalog has
   exactly the same keys make the structure ready for other languages (NFR-05). `ui/src/lib/errors.ts` moves its copy
   into the catalog (`error.*`, all ten `AppError` kinds, `migration_failed` included) and gains
   `formatAppError(err: unknown): string` (any non-`AppError` → `error.internal`). The startup screens (#36) move
   their copy into the catalog as well.
10. **No visible literal outside the catalog: enforced by a Vitest test.** It parses every `ui/src/**/*.tsx` (not
    tests, not `spike/`) with the TypeScript compiler API and fails on JSX text containing a letter and on string
    literals in `aria-label`, `title`, `placeholder`, `alt` and `aria-description`. Vendored `components/ui/*` are in
    scope too (their `sr-only` « Close » goes to the catalog).
11. **Formatters are integer-only.** Money splits cents with integer arithmetic and formats the euro part with
    `Intl.NumberFormat("fr-FR")` (U+202F group separator), then appends `,` + two digits and ` €` (U+00A0); negative uses
    U+2212 `−`. Percent from basis points the same way (decimals trimmed, U+202F before `%`). `*_date` values are
    branded `LocalDate` strings formatted by string slicing, never through `new Date()`; `*_at` values are branded
    `UtcInstant` strings formatted with `Intl.DateTimeFormat("fr-FR")` in the system zone. Signatures are in
    `api-contract.md`.
12. **New UI dependencies, exact pins:** `@tanstack/react-router`, `@radix-ui/react-dialog`,
    `@radix-ui/react-dropdown-menu`, `@radix-ui/react-tooltip` (collapsed-sidebar labels), `axe-core` (dev). shadcn
    `dialog`, `dropdown-menu` and `tooltip` are vendored into `ui/src/components/ui/` with token classes only. #41
    builds its modals and toasts on them.
13. **The e2e smoke spec follows the new shell.** `e2e/specs/smoke.e2e.ts` asserts the placeholder's heading,
    `app-info` and « Commencer », which disappear. It now asserts the window title, the `nav` landmark with
    « Tableau de bord » and the dashboard placeholder. `app_info` stays as a command; the shell does not show it (the
    version moves to Réglages › À propos, #42).

## Out of scope

Shared components (#41), settings window (#42), dashboard content (#45), search palette (#82), timer chip (#85),
approvals badge (#127), `harvey://` handling (#48), query invalidation (#36, done), saving the window frame
(`ui.window_state` stays declared only).

## Tasks

| # | Node | Task | Depends on |
|---|------|------|------------|
| 1 | ux | `design/shell-ux.md`: states, behaviour, copy, shortcut table, menu; hand off to ui | – |
| 2 | ui | figcraft frames + PNG exports + `design/README.md` + any new token in `brand/` | 1 |
| 3 | back | `ui.sidebar_collapsed` key, native French menu + `menu_action` event, overlay title bar, vibrancy, drag permission, bindings | rebase |
| 4 | front | Foundations: i18n catalog + `t`/`tn`, errors into catalog + `formatAppError`, `format.ts`, shortcut registry (logic + hooks, no visual UI), no-literal test | rebase |
| 5 | front | Shell UI: router, `AppShell`, sidebar, toolbar, slots and registries, placeholder and not-found pages, palette placeholder, help sheet, menu wiring, a11y, e2e smoke update; reviewed by ui | 2, 3, 4 |

## Acceptance

The issue's acceptance criteria, plus: `bun run --cwd ui ci`, `typecheck`, `test:coverage` (≥ 90 %), `cargo test -p
harvey-app` (≥ 70 %), `capabilities_are_exclusive` and the bindings freshness check pass; `ui` signs off the
implementation against the frames in light and dark, with reduced motion and a larger text size.

## Manual checks on a real Mac (before the PR is merged)

No agent can launch the GUI from the sandbox, so these go in the PR body as a checklist for the user (`bun run dev`):

- copy, cut, paste and select all work in a text input (the custom menu keeps the predefined Édition items);
- the menu bar shows the French labels and accelerators of `api-contract.md`;
- traffic lights sit in the sidebar header at the frames' position (`trafficLightPosition` {x 16, y 20}: the button
  centres sit at y 26 of the 52 px header; adjust y if Tauri measures from another origin); the sidebar shows
  vibrancy, the content is opaque;
- with focus in an input, ⌘N and ⌘F do nothing and Fichier › Nouveau… does not fire twice (decision 6; the 100 ms
  guard covers a double fire if WebKit still passes the chord to the menu);
- dragging the window by the toolbar and the sidebar header works.
