# Shared UI components: data table, quick-create modal, toasts with Annuler, empty states, form kit (#41)

Spec refs: §9.2, §9.3, FR-07, FR-08, §8.1, NFR-04, NFR-07. Depends on #40 (closed, merged: the integration branch is
cut from `main` at `e17af00`, which contains it).

## Goal

One component kit, in `ui/src/components/ui-kit/`, that every list, form and quick-create modal of Harvey uses, so
contacts (#58, #59), matters (#73), time (#85) and later screens look and behave the same: keyboard first, French,
accessible, themed only by brand tokens, with no business rule inside.

Delivered: `DataTable<T>`, `QuickCreateModal` (+ host wired into the « + » registry of #40), toasts (`toast.*`,
`toastUndo`), `ConfirmDialog`, `EmptyState` (+ nine SVG illustrations under `brand/empty-states/`), the form kit on
react-hook-form + zod (`Form`, `Field`, eight field types, `RefValuePicker`, `mapAppErrorToForm`), `StatusBadge`, and the
pure parsers behind the fields. The exact API is in `api-contract.md`; behaviour and copy in `ux-brief.md`.

## Design first

`ux` writes `design/kit-ux.md` from `ux-brief.md` (states, behaviour, keyboard maps, all French copy, the open
questions it settles), then hands off to `ui`, who draws the frames listed in the issue in the shared
`Harvey.figcraft` (Google Drive, never a repo file), on a new page « UI kit (#41) », hi-fi, light and dark, bound to
the `Harvey · Couleurs` / `Harvey · Dimensions` variables, reusing the Brand guide and #40 components; exports PNGs
under `design/` with a `design/README.md` mapping every element to a token or class (as #40 did); adds any new token to
`brand/tokens.json` (regenerating `brand/generated/`); and draws the nine empty-state illustrations, exported as SVG
under `brand/empty-states/`. I validate the design before any visual front task starts. `ui` reviews `front`'s visual
work against the frames.

## Decisions

1. **Primitives.** shadcn/ui components vendored into `ui/src/components/ui/` (token classes only, like #40's), on
   Radix. New exact-pinned dependencies: `@tanstack/react-virtual`, `react-hook-form`, `zod`,
   `@hookform/resolvers`, `@radix-ui/react-alert-dialog`, `@radix-ui/react-popover`,
   `@radix-ui/react-select`, `@radix-ui/react-switch`, `@radix-ui/react-radio-group`, `@radix-ui/react-checkbox`,
   `@radix-ui/react-label`. Each must pass the repo's dependency policy (`osv-scanner`, renovate exact pins). No
   date-picker or toast library beyond these (no `sonner`, no `react-day-picker`).
2. **Kit vs pages.** Components are presentational and controlled where state matters to the page (selection, sort,
   filters, search, archived toggle can all be controlled or left to the component). They never call a Tauri command:
   data, allowed values (statuses, reference values) and actions come in through props. No business rule inside
   (which statuses exist, what « archived » means): a row is archived because the page's `isArchived(row)` says so.
3. **DataTable: a plain-TypeScript model (`useDataTableModel`; TanStack Table was dropped in task 669 as unneeded), TanStack Virtual for the rows, a `div` grid with ARIA roles.** A real
   `<table>` cannot hold absolutely positioned virtual rows, so the table is `role="grid"` with `aria-rowcount` /
   `aria-rowindex` (header row is index 1), `aria-multiselectable` when selection is on, columns laid out with a CSS
   grid template from the column widths. Rows are the focus unit (roving `tabIndex`), not cells.
4. **Two data modes.** `mode="client"` (default): the table sorts, filters, searches and hides archived rows itself
   from all the rows it is given. `mode="server"`: it is given the rows already processed and reports every change
   through `onQueryChange(query)`; the page queries the service. The same props describe columns and filters in both.
   Client-mode search is case- and accent-insensitive (`NFD`, combining marks removed, `fr` lower-case) over the text
   each searchable column gives (`searchValue`), matching all words in any order.
5. **Persisted sort: a new device-local setting `ui.table_sorts`.** Window state is device-local (FR-142) and goes
   through the typed settings registry, as `ui.sidebar_collapsed` did in #40 (no `localStorage`). Type
   `BTreeMap<String, TableSort>` with `TableSort { column: String, direction: "asc" | "desc" }`, scope `Device`, default
   empty, validated: view id and column `^[a-z0-9_.-]{1,64}$`, at most 200 entries. A table persists only when its page
   gives it a `viewId`. A stored column the table no longer has is ignored (falls back to the default sort). Filters,
   search and the archived toggle are not persisted.
6. **Keyboard.** Table: `↑`/`↓` move focus, `⇧↑`/`⇧↓` extend the selection, `Début`/`Fin` and `⇞`/`⇟` jump, `↩` opens
   the focused row (`onOpenRow`), `Espace` toggles its selection, `⌘A` selects all visible rows, `Échap` clears the
   selection (then, a second time, leaves the search field if it was in it). `⌘F` focuses the table's quick-search
   input through `usePageFilter` (#40); `↓` from the search field moves into the first row. Quick-create modal: focus
   on the first field, `↩` submits from a single-line field, `⌘↩` submits from anywhere, `Échap` closes (asking first
   only if `ux` decides a dirty form needs it). Modal shortcuts use the `modal` scope of #40 (`useModalOpen`).
7. **Toasts: our own store and toaster (Radix Toast was dropped in task 670: its layers broke `Échap` on modals).** `toast.success/error/info(message)` and `toastUndo({ message, onUndo,
   durationMs = 8000 })` are plain functions callable outside React (mutations' `onSuccess`), backed by a small store
   rendered by one `<Toaster />` mounted in `AppShell`. Live region `aria-live="polite"` (errors too, so they don't
   interrupt). The countdown pauses while the toast is hovered or focused and while the window is in the background;
   a hotkey (`⌥⌘T`, chosen by `ux`) moves focus to the newest toast so *Annuler* is keyboard
   reachable. One click on *Annuler* calls `onUndo` once, closes the toast, and shows an error toast if the returned
   promise rejects. At most 3 toasts are shown, newest on top. A toast never holds the only way to do something.
8. **QuickCreateModal host.** `registerQuickCreateModal({ id, labelKey, icon, render })` registers both the « + »
   menu entry (through #40's `registerQuickCreate`) and the modal body; a `<QuickCreateHost />` mounted once in
   `AppShell` renders the open one. `openQuickCreate(id)` opens it from anywhere (⌘N handlers of later pages). One
   modal at a time. The kit registers no entry itself (real modals come with #58, #59 and later).
9. **Form kit: react-hook-form + zod.** Each field component takes `name` and reads the form through context; the value
   in form state is the wire value (`cents: number`, `seconds: number`, `LocalDate` string, `"HH:MM"`, ref value id),
   never the typed text. Text inputs keep their own draft while focused and parse on blur (and on submit); an
   unparsable draft sets a field error with a catalog message and leaves the form value unchanged.
10. **Parsers are pure, integer-only, and strict** (`ui/src/lib/parse.ts`). They never go through floating point and
    reject ambiguous input instead of guessing:
    - **Money** `1 234,56` → `123456` cents. Group separators: space, NBSP, NNBSP; a trailing `€` is allowed. Decimal
      separator `,`; a `.` is accepted as decimal only when it is the only separator and is followed by one or two
      digits (`12.5` ok; `1.234` and `1.234,56` rejected). At most two decimals. Sign `-` or `−` only when the field
      allows negatives. At most 13 integer digits (stays below `Number.MAX_SAFE_INTEGER`).
    - **Duration** → seconds, whole minutes only: `90` (minutes), `1h30`, `1 h 30`, `1h`, `1:30`, `0h05`, and whatever
      `formatDuration` prints. Minutes after hours must be 0–59. Decimals (`1,5`, `1.5h`) are rejected.
    - **Date** `jj/mm/aaaa` (also `j/m/aaaa`) → `LocalDate` `YYYY-MM-DD`, checked against the real calendar (leap
      years), years 1900–2199, two-digit years rejected. Built from the numbers, never through `new Date(string)`.
    - **Time** 24 h `HH:MM`, `H:MM`, `14h05`, `14h` → `"HH:MM"`; 00:00–23:59.
    Every parser round-trips with its formatter from `format.ts` (property-style tests over generated values).
11. **`mapAppErrorToForm(err, form)`.** For an `AppError` (or `IpcError` carrying one) of kind `validation` whose `field`
    is a registered form field, sets that field's error to the catalog message `validation.<key>` (fallback
    `error.validation` when the key is not in the catalog) and focuses it; returns `true`. Otherwise returns `false` and
    the caller shows `formatAppError(err)` (in the modal's server-error banner or a toast). Form field names are the
    command input's snake_case names, so no mapping table is needed. The catalog gains `validation.*` entries for the
    keys that exist today (`amount.overflow`, `ref.wrong_list`, …); later issues add theirs.
12. **`RefValuePicker` and `StatusBadge` use the list palette.** Colour name (`RefColor` from bindings) → `--liste-<c>` /
    `--liste-<c>-fond` classes through one static map (Tailwind must see literal class names). Inactive values are
    hidden from the options unless they are the current value, in which case they show with a « désactivé » marker and
    stay selectable only as the current value. The default value (`is_default`) preselects only when the page asks
    (`preselectDefault`), since an existing record keeps its own value.
13. **Empty-state illustrations.** Nine single-colour line SVGs in `brand/empty-states/` (`clients`, `prospects`,
    `personnes`, `societes`, `dossiers`, `temps`, `facturation`, `agenda`, `recherche`), transparent background,
    strokes only, same viewBox (`ui` fixes it). The UI shows them through a CSS `mask-image` filled with a token colour,
    so they theme in light and dark without a new dependency and stay same-origin under the CSP. `EmptyState`
    takes the illustration by name. #40's « Bientôt disponible » placeholder moves onto `EmptyState`.
14. **Long cells.** Cells truncate with an ellipsis; a cell whose content overflows shows the full text in the #40
    tooltip on hover and on keyboard focus of its row (measured, not always on).
15. **No date picker in this issue.** `DateField` is a typed `jj/mm/aaaa` input (keyboard first, §9.3). A calendar popover
    is left for later if users ask; `ux` may draw where it would go.
16. **Performance (NFR-04).** A Vitest render test mounts `DataTable` with 3 000 generated rows (10 columns) in client
    mode and asserts first render under 100 ms × a CI margin (`×5` when `CI` is set), and that fewer than 100 row
    elements are in the DOM. jsdom has no layout, so the test stubs the scroll element's size. The real figure is
    measured later by `harvey-bench` on the reference Mac.
17. **Tests and checks.** Vitest + Testing Library for every component (interaction, keyboard, roles, `axe-core` on each
    component's main states), property-style tests for the parsers, the no-literal test of #40 covers the kit, coverage
    ≥ 90 %. IPC is not mocked: no kit component calls a command (only `useTableSort` reads the setting, through
    `useSetting`, already covered by #40's mocks).

## Out of scope

Rich-text field (#50: the form kit gives a `RichTextSlot` adapter only), real screens and their quick-create modals
(#58, #59, #73, #85…), search palette (#82), kanban (#59), calendar date picker (decision 15), persisting filters.

## Tasks

| # | Node | Task | Depends on |
|---|------|------|------------|
| 1 | ux | `design/kit-ux.md`: states, behaviour, keyboard maps, copy for every component; hand off to ui | – |
| 2 | ui | figcraft frames (table, modal, toasts, confirm, form kit, badges) + PNG exports + `design/README.md` + tokens | 1 |
| 3 | ui | Nine empty-state SVGs in `brand/empty-states/` + EmptyState frames | 1 |
| 4 | back | `ui.table_sorts` device setting (`TableSort`), validation, tests, bindings | – |
| 5 | front | Foundations (no visual UI): deps, `parse.ts` + property tests, `mapAppErrorToForm`, toast store, `useTableSort`, table model hook (sort, filter, search, archived, selection), catalog keys | 4 |
| 6 | front | Form kit, `StatusBadge`, `RefValuePicker`, `ConfirmDialog`, `Toaster`, `EmptyState` (+ placeholder on it); reviewed by ui | 2, 3, 5 |
| 7 | front | `DataTable` UI (filters, chips, search, archived, virtual rows, keyboard, bulk bar, slots, tooltips, perf test), `QuickCreateModal` + host + registry; reviewed by ui | 6 |

## Acceptance

The issue's acceptance criteria, plus: `bun run --cwd ui ci`, `typecheck`, `test:coverage` (≥ 90 %), `cargo test -p
harvey-core` and `-p harvey-app`, the bindings freshness check and `bun brand/build-tokens.ts --check` pass; `ui` signs
off the implementation against the frames in light and dark.

## Notes for the team

- `bun install` in the sandbox can leave a partial `node_modules` that breaks the pre-push hook: run it with
  `BUN_TMPDIR=$TMPDIR`; if the registry is blocked, ask for sandbox access rather than vendoring.
- Designs go only in the shared `Harvey.figcraft` (Google Drive), never a `.figcraft` in the repo; mind concurrent edits.
