# API contract: onboarding (#46)

The contract between `back` (Rust, commands, `bindings.ts`) and `front` (onboarding UI). `spec.md` has the decisions;
this page has the shapes. Names are the TypeScript ones specta generates into `ui/src/bindings.ts`; `back` may adjust
a name in its plan, and then updates this page in the same branch.

## Types

```ts
export type OnboardingStep = "welcome" | "firm_profile" | "backup" | "calendar" | "numbering" | "done";
export type StepState = "pending" | "completed" | "skipped";
export type OnboardingMode = "first_run" | "new_steps" | "none";
export type FileVaultStatus = "active" | "inactive" | "unknown";

export type OnboardingStepInfo = {
  step: OnboardingStep;
  state: StepState;
  settings_section: SettingsSection | null; // where the step lives later; null for welcome / done
  needs_attention: boolean;                 // skipped, has a settings_section, not satisfied meanwhile
};

export type OnboardingState = {
  mode: OnboardingMode;
  steps: OnboardingStepInfo[];     // available steps only, FR-150 order; done is last
  current: OnboardingStep;         // first pending available step, else "done"
  filevault: FileVaultStatus;
  reminder: OnboardingStep[];      // steps the main-window reminder lists (empty → no reminder)
  firm_profile: FirmProfile | null; // present while the firm_profile step is available
  // later steps add their own optional field here (backup status, numbering presets…)
};

export type OnboardingPayload =
  | { kind: "skip" }
  | { kind: "complete" }
  | { kind: "firm_profile"; patch: FirmProfilePatch; expected_updated_at: string };
  // #72 adds { kind: "numbering"; preset: … }, #66 { kind: "backup"; … }, #102 { kind: "calendar"; … }
```

`FirmProfile` / `FirmProfilePatch` are the #43 types. `AboutInfo` gains `filevault: FileVaultStatus`.

## Commands

Main capability (`capabilities/main.json`) only:

```ts
commands.onboardingState(): Promise<Result<OnboardingState, AppError>>;
commands.onboardingCompleteStep(step: OnboardingStep, payload: OnboardingPayload): Promise<Result<OnboardingState, AppError>>;
commands.onboardingDismissReminder(): Promise<Result<OnboardingState, AppError>>;
```

Changed:

```ts
commands.settingsWindowOpen(section: SettingsSection | null): Promise<Result<null, AppError>>; // main capability, unchanged
commands.settingsAbout(): Promise<Result<AboutInfo, AppError>>;                                  // settings capability, + filevault
```

### `onboarding_complete_step` rules

| step | accepted payloads | effect |
|------|-------------------|--------|
| `welcome` | `complete`, `skip` | state completed / skipped |
| `firm_profile` | `firm_profile`, `skip` | `firm_profile`: `SettingsService::firm_profile_update(patch, expected_updated_at)`, then completed; empty patch = no profile call, no stale check, just completed |
| `done` | `complete` | `completed_at` set (first time), every pending available step → skipped, `done` completed |
| unavailable step | — | `Validation { field: "step", key: "onboarding.step_unavailable" }` |

- A payload not in the row → `Validation { field: "payload", key: "onboarding.payload_mismatch" }`.
- `skip` on a completed step: no change (skip never downgrades); `skip` on a skipped step: no change, original `at`
  kept. Both return the state.
- Profile errors pass through: `Validation { field: <profile field>, key: "firm.*" }`, `Conflict { key: "conflict.stale" }`.
  The step state is then unchanged.
- Other errors: `PermissionDenied { resource: "settings" }` (not the app; unreachable from the UI), `Maintenance`,
  `Storage`, `Internal`.

### `onboarding_dismiss_reminder`

Sets `onboarding.reminder_dismissed_at = now`; the returned `reminder` is empty until a step is skipped after that.

## Settings keys (Shared, Internal: not in `SettingsValues`)

| key | type | default |
|-----|------|---------|
| `onboarding.steps` | `{ [step]: { state: "completed" \| "skipped", at: UtcInstant } }` | `{}` |
| `onboarding.completed_at` | `UtcInstant \| null` | `null` |
| `onboarding.reminder_dismissed_at` | `UtcInstant \| null` | `null` |

Writes record `change_log` (entity `settings`); the poller then emits `entity_changed { entity: "settings" }`.

## Events

- `entity_changed` for `settings` or `firm_profile` → the UI invalidates `["onboarding"]` (`front` adds it to the
  derived map).
- New: `settings_navigate { section: SettingsSection }`, emitted to the settings window only, when
  `settings_window_open(section)` finds it already open.

## Adding a step later (recipe)

Rust (`harvey-core::onboarding`):
1. Set `available: true` on the step's registry entry (and its `satisfied` check if it has one).
2. Add its payload variant to `OnboardingPayload` and its handler (a call into the feature's service).
3. If the UI needs data, add one `Option<…>` field to `OnboardingState`.
4. Tests: the step appears in order, its payload, the `new_steps` mode for a completed onboarding.

UI:
1. `ui/src/features/onboarding/steps/<Step>.tsx` with `registerOnboardingStep({ id: "<step>", … })`, imported once by
   `steps/index.ts`.

## FileVault

`fdesetup isactive`: exit 0 + stdout `true` → `active`, exit 1 + stdout `false` → `inactive`; any other exit or
output, signal, spawn error, 2 s timeout → `unknown`. Cached 60 s. Fake: `HARVEY_FAKE_FILEVAULT=active|inactive|unknown` (default `active`).
