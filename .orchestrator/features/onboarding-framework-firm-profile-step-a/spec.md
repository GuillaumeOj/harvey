# Onboarding framework, firm-profile step and FileVault check (#46)

Spec refs: FR-150, NFR-02 (« Live DB protected by FileVault (checked at onboarding, warning if off) »), §10
`onboarding_state` / `onboarding_complete_step`, E2E path 1 (profile part, M1). It depends on #43 (`firm_profile`,
`SettingsService::firm_profile_update`, the reusable `FirmProfileForm` with its `onboarding` variant), closed and
merged, and builds on #37 (settings registry), #42 (settings window, `ui.settings_section`), #45 (dashboard regions)
and #36 (`entity_changed`). The integration branch starts at `d17aa29`.

## Goal

On first start the main window shows a full-window onboarding instead of the app: **welcome → firm profile → done**
in this issue. Each step is skippable and reachable later in Settings. The flow is driven by a **step registry** in
`harvey-core` and in the UI, so #66 (backup), #102 (calendar) and #72 (numbering) each add their step with one
registration on each side. The welcome step reports whether **FileVault** protects the disk (warning when off,
never a blocker), and Settings › À propos shows the same status. Once onboarding is done it never comes back, except
as a one-time « Nouvelles étapes de configuration » prompt when a later build adds steps. A light reminder in the main
window points to the skipped steps that still need attention.

## Design first

`ux` writes `design/onboarding-ux.md` from `ux-brief.md`, then hands off to `ui`. `ui` builds the frames in the shared
**Harvey.figcraft** on Google Drive, on a new page named `Onboarding` (never a `.figcraft` file in the repo): hi-fi,
light and dark, `Harvey · Couleurs` / `Harvey · Dimensions` variables, Brand guide components, Lucide icons as
component instances, the #43 `Settings · Général` onboarding-variant frames for the profile form. `ui` exports PNGs
under `design/`, writes `design/README.md` (element → token or class, WCAG AA contrast table) and exports any new asset
under `brand/`. I check the design, then you validate it, and only then does the UI task start. `ui` then reviews
`front`'s work. `back` does not depend on the design and starts at once.

## Decisions

1. **Steps.** `harvey_core::onboarding::OnboardingStep`, a snake_case enum with all six FR-150 steps in FR-150 order:
   `welcome`, `firm_profile`, `backup`, `calendar`, `numbering`, `done`. All six are declared now so the TS type is
   stable; a step the build does not ship is **not available** and is never sent to the UI (hidden, not disabled).
2. **Step registry (core).** A static, ordered table of step definitions, one entry per step:
   `{ step, available: bool, settings_section: Option<SettingsSection>, satisfied: Option<fn> }`.
   - In this issue `welcome`, `firm_profile`, `done` are available; `backup` (#66), `calendar` (#102), `numbering`
     (#72) are declared unavailable. A later issue flips `available`, adds its payload variant and its handler, and
     touches nothing else.
   - `settings_section` links a step to where it lives later: `firm_profile` → `general`, `backup` → `backup`,
     `calendar` → `calendar`, `numbering` → `numbering`; `welcome` and `done` have none.
   - `satisfied` (optional) tells whether a skipped step was done meanwhile elsewhere: `firm_profile` is satisfied
     when the firm profile has a `name`. Later steps bring their own (folder set, access granted…).
   - `OnboardingService` takes the table as a parameter (production uses the static one), so tests run a table with
     a step available "in a later build". `back` proposes the exact shape in its plan (plan first); I approve it
     before code, since #66 / #72 / #102 extend it.
3. **State, persisted in the settings registry** (#37), `Scope::Shared` (DB, so it is restored with a backup) and
   `Exposure::Internal` (the webview changes it only through the onboarding commands, never `settings_update`):
   - `onboarding.steps`: map step → `{ state: completed | skipped, at: UtcInstant }`. A step absent from the map is
     `pending`. Default: empty map.
   - `onboarding.completed_at`: `Option<UtcInstant>`, set when `done` is completed the first time. Default `None`.
   - `onboarding.reminder_dismissed_at`: `Option<UtcInstant>` (decision 9). Default `None`.
   Writes go through `SettingsService::update_internal`, so each writes `change_log` (entity `settings`) and the
   poller emits `entity_changed`.
4. **Transitions.** `pending → completed | skipped`, `skipped → completed`, `completed → completed` (the user went
   back and continued again; keeps the first `at`). **Skip never downgrades**: skipping a completed step leaves it
   completed. `skipped → skipped` is a no-op that keeps the original `at`, so a re-skip after « Masquer » cannot bring
   the reminder back. Completing
   `done` sets `completed_at` (first time only) and marks every still-pending available step `skipped`, so nothing is
   left pending behind the user.
5. **Derived view** (`onboarding_state`, computed, never stored):
   - `mode`: `first_run` while `completed_at` is `None`; `new_steps` when it is set and some available step other
     than `done` is pending (only a step added by a later build can be); else `none`.
   - `steps`: the available steps in order, each with its state, its `settings_section` and `needs_attention`
     (= `skipped`, has a `settings_section`, and not `satisfied`; so a skipped `welcome` never needs attention).
   - `current`: the first pending available step, else `done`. On a restart mid-flow the user resumes there.
   - `filevault`: `active | inactive | unknown` (decision 10).
   - Per-step data, one optional field per step that needs some (like the dashboard's `DashboardCards`):
     `firm_profile: Option<FirmProfile>`, present when that step is available. The main window cannot call
     `firm_profile_get` (settings capability only, #43), so the profile comes through here.
   - `reminder`: the steps that need attention and were skipped after `reminder_dismissed_at` (decision 9).
6. **`onboarding_complete_step(step, payload)`**, payload a tagged enum:
   - `skip` — any available step except `done`.
   - `complete` — `welcome` and `done`.
   - `firm_profile { patch: FirmProfilePatch, expected_updated_at }` — `firm_profile` only. It calls
     `SettingsService::firm_profile_update` (same validation, `change_log`, `Conflict { conflict.stale }` as #43),
     then marks the step completed. An empty patch is a valid « Continuer » with nothing typed: it makes **no** `firm_profile_update` call and no
     stale check (no spurious `Conflict` if Settings edited the profile meanwhile), and only marks the step completed.
   - **A step with a `satisfied` check that still fails after its handler ran is recorded `skipped`, not
     `completed`** (whatever was typed is saved). So « Continuer » on a profile with no name (empty patch, or only an
     address) lists the step on done and in the reminder, like a skip. A step already `completed` stays completed
     (no downgrade).
   - Later issues add `numbering { preset }`, `backup { … }`, … with their handler.
   - Errors: an unavailable step → `Validation { field: "step", key: "onboarding.step_unavailable" }`; a payload the
     step does not take → `Validation { field: "payload", key: "onboarding.payload_mismatch" }`; the profile's own
     `Validation` / `Conflict` pass through unchanged, and then the step state is **not** written.
   - The profile write and the step write go in **one transaction** if `back` can do it cleanly (a tx-level variant
     of the two service calls); otherwise profile first, then state, and a retry after a failed state write must not
     conflict with itself (the response carries the new `updated_at`). `back` says which in its plan.
   - Returns the new `OnboardingState`, so the UI moves on without a second round trip.
   - App only (`ensure_app`), like every settings write.
7. **Commands**, specta-typed, `Result<T, AppError>`, thin adapters in `crates/harvey-app/src/commands/onboarding.rs`,
   listed in `COMMANDS` and granted in **`capabilities/main.json` only**: `onboarding_state`,
   `onboarding_complete_step`, `onboarding_dismiss_reminder` (decision 9; a §10 addition, named in the PR).
   `firm_profile_update` is **not** added to `main.json`: the capability checker keeps "one command, one file".
8. **Where it shows (UI).** `ui/src/features/onboarding/`:
   - An `OnboardingGate` under the `StartupGate`, around the router, reads `onboarding_state` once the app is ready.
     Until the mode is known it renders only the neutral window background (no shell, so the dashboard never flashes
     under the container, and **no onboarding skeleton**, so a returning user never sees one). The read is local and
     fast; the onboarding skeleton of `onboarding-ux.md` §2.4 is dropped.
     `first_run` → the full-window onboarding container instead of the shell (no sidebar, no toolbar actions).
     `new_steps` → the one-time « Nouvelles étapes de configuration » prompt (`ux` designs it: a dialog over the app or
     the same container with only the new steps). `none` → the app. A failed `onboarding_state` never blocks: it
     logs the kind and shows the app.
   - The container: progress indicator over the available steps, « Retour », « Passer cette étape », « Continuer »;
     `done` has a single primary action and no skip. « Retour » is UI-only (it shows the previous available step;
     completing it again is allowed). Keyboard operable end to end (`ux` sets the keys and focus order).
   - **UI step registry**, on `createRegistry`: `registerOnboardingStep({ id, titleKey, component, … })`, one file
     per step under `ui/src/features/onboarding/steps/`. The flow renders the server's available steps in the
     server's order; an available step with no registered component is skipped (logged), never a blank page.
   - Welcome: brand icon from `brand/icon/`, the short promise (local data, private) and the FileVault status
     (active: reassurance; inactive: warning with how to enable it, « Réglages Système › Confidentialité et sécurité ›
     FileVault »; unknown: neutral « Harvey n'a pas pu vérifier… »). `ux` may repeat an inactive warning on `done`.
   - Firm profile: `FirmProfileForm variant="onboarding"` (#43 D13): values reported through `onChange`, saved once
     on « Continuer » through `onboarding_complete_step`, `serverError` for validation errors (focus moves to the
     field). A `Conflict` refetches the state and keeps the typed values (#43 behaviour).
   - Done: summary of the skipped steps, each with a link that opens the settings window at its section
     (decision 11), and a « Commencer » primary action that completes `done` and shows the app (dashboard).
   - All strings in `fr.json` (*vouvoiement*), tokens only, light and dark, NFR-07.
9. **Persistent reminder** for skipped steps that still need attention: shown in the main window after onboarding
   (`ux` decides where; the dashboard `banner` region or a sidebar footer item are the candidates), light + dark. Each
   entry links to its Settings section. An entry disappears when its step becomes satisfied (the profile got a name
   in Settings › Général). Host (ux D17): a slim second banner in the dashboard `banner` region, section
   `onboarding_reminder`, fed by `onboarding_state.reminder` (not by `dashboard_get`). Confirmed framework change in
   `ui/src/features/dashboard/`: the `banner` region stacks several sections (`order` sorts them), and a registry
   entry may take its data from its own query hook instead of `select` over the dashboard payload; such an entry has
   no `DashboardSection` and no `failed` handling (it hides on error). Existing cards and tests stay unchanged. The
   user can dismiss the reminder (« Masquer ») with `onboarding_dismiss_reminder`, which
   sets `reminder_dismissed_at`; a step skipped later (a new step) brings it back. In M1 only `firm_profile` can
   appear in it.
10. **FileVault check** in `harvey-app` (`crates/harvey-app/src/filevault.rs`):
    - Real, behind `cfg(all(target_os = "macos", not(feature = "fake-platform")))`: runs `/usr/bin/fdesetup isactive`
      directly (absolute path, no shell, no environment-derived path), with a **2 s timeout** and kill on timeout.
      Exit 0 **and** stdout `true` → `active`; exit 1 **and** stdout `false` → `inactive` (stdout trimmed, read in
      memory, capped at a few bytes); anything else (other exit, other output, a signal, a spawn error, the timeout)
      → `unknown`. Output is never logged; `unknown` logs `filevault.check_failed` with a reason kind (`spawn`, `timeout`,
      `exit`) only.
    - The parser sits behind a small command-runner trait so it is unit-tested with a fake runner (active, inactive,
      other exit, spawn error, timeout).
    - Fake (`fake-platform`, and every non-macOS build): returns the value of `HARVEY_FAKE_FILEVAULT`
      (`active` | `inactive` | `unknown`, default `active`); `back` checks it fits the e2e config conventions.
    - The result is cached in `AppState` for 60 s: `onboarding_state` and the About command may be called often.
    - Shown in **Settings › À propos** as a status line: `AboutInfo` gains `filevault` (`settings_about` stays in the
      settings capability, so no command moves).
11. **Settings at a section.** `settings_window_open` gains an optional `section: SettingsSection` argument: Rust
    stores it in `ui.settings_section` and, if the window is already open, emits a `settings_navigate { section }`
    event to it; the settings window listens and selects that section. Existing callers pass `null`. The done step
    and the reminder use it.
12. **Restore (#65).** The onboarding keys are `Shared`, so a restored DB brings its own state: a restore of a DB
    whose onboarding is completed does not show it again (the `entity_changed` that follows a restore refetches
    `onboarding_state`). Nothing else to do here; a test simulates it (replace the settings rows, read the state).
13. **Logs.** Step names, states, modes and error kinds only; never a profile value (`FirmProfilePatch` already
    redacts its `Debug`).

## Tasks (after approval)

| # | Node | Title | Depends on |
|---|------|-------|------------|
| 1 | ux | Onboarding UX spec (`design/onboarding-ux.md`) | — |
| 2 | ui | Onboarding hi-fi frames in Harvey.figcraft, exports, token map | 1 |
| 3 | back | `OnboardingService`, step registry, settings keys, commands, FileVault check, `settings_window_open(section)`, `AboutInfo.filevault`, bindings (plan first) | — |
| 4 | front | Onboarding gate, container, step registry, welcome / firm-profile / done steps, new-steps prompt, reminder, À propos line, settings navigation, e2e smoke update | 2, 3 (design validated by you first) |

Module ownership, so the branches do not conflict:
- `back` owns `crates/**`, `capabilities/**` and the regenerated `ui/src/bindings.ts`.
- `front` owns `ui/**` (except `bindings.ts`), `fr.json` and `e2e/**`. Outside `ui/src/features/onboarding/` it touches
  only `main.tsx` (the gate), `ui/src/app/settingsWindow.ts`, `SettingsApp.tsx` (the navigate event), `About.tsx` (the
  FileVault line), the reminder's host (dashboard or sidebar, per `ux`) and the e2e smoke spec, which must now go
  through (or skip) the onboarding on a fresh install.
- `ux` and `ui` write only under this feature folder's `design/` and `brand/`.

## Acceptance criteria

- The design is produced in Harvey.figcraft and validated before task 4 starts.
- A fresh install opens the onboarding: welcome → firm profile → done; each step can be skipped; quitting mid-flow
  resumes at the first pending step.
- `onboarding_state`, `onboarding_complete_step`, `onboarding_dismiss_reminder` are typed in `bindings.ts` and granted
  in `main.json` only; the profile is saved through `SettingsService::firm_profile_update`; the capability checker
  and `COMMANDS` tests pass.
- A later step needs one Rust registration (table entry, payload variant, handler) and one `registerOnboardingStep`
  call; `api-contract.md` shows the recipe. A test with a fixture step proves it, including the one-time
  « Nouvelles étapes » prompt for a user who already completed onboarding.
- Unavailable steps are never shown.
- FileVault is detected on macOS and faked elsewhere; the welcome step warns when it is off, never blocks; À propos
  shows the status.
- The done step lists the skipped steps with links that open Settings at the right section; the reminder shows them
  afterwards and can be dismissed.
- After a simulated restore of a completed DB, `onboarding_state` is `mode: none`.
- No firm data in logs.
- Tests:
  - Rust: registry order and availability, every transition (skip, complete, skip-after-complete, done skips the
    pending ones), mode / current / needs_attention / reminder derivation, payload mismatch and unavailable step,
    profile validation and conflict pass-through with no state write, persistence across a new service, restore
    simulation; FileVault parser with the fake runner (active, inactive, other exit, spawn error, timeout); the
    command adapters; `settings_window_open` with a section.
  - Vitest: gate modes, flow navigation (continue, back, skip), progress, keyboard, profile validation errors and
    conflict, done summary and links, new-steps prompt, reminder and dismiss, À propos line, settings navigate event;
    IPC mocked.
- Coverage: `harvey-core` ≥ 90 %, `ui/` ≥ 90 %, `harvey-app` ≥ 70 %; CI `lint-rust`, `test-rust`, `lint-ui`,
  `test-ui` green. E2E path 1 itself is #68.

## Out of scope

- Backup step (#66), calendar step (#102), numbering step (#72): only declared, unavailable.
- Firm profile model and validation (#43).
- E2E path 1 (#68).
- Re-running the whole onboarding from Settings (each step lives in its Settings section instead).
