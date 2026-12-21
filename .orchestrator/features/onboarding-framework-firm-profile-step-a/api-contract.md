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

As generated (like `FirmProfile`): the command results are `OnboardingState_Serialize` (with
`OnboardingStepInfo_Serialize[]`), the argument is `OnboardingPayload_Deserialize`; `OnboardingState` /
`OnboardingPayload` are the unions of both. `reminder` is always empty while `mode` is `first_run`.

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

- A step whose `satisfied` check still fails after the handler (firm_profile: no name) is recorded `skipped`, not
  `completed`, unless it was already completed.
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
- New: `SettingsNavigate { section: SettingsSection }`, TS `events.settingsNavigate` (wire name `settings-navigate`),
  emitted to the `settings` window only, when `settings_window_open(section)` finds it already open. A window that
  was closed opens at `ui.settings_section`, which the command stores first; no event then.

## Adding a step later (recipe)

Rust (`crates/harvey-core/src/onboarding/`, also in the module docs):

```rust
// registry.rs — the step's entry already exists; flip it, add its check if any.
StepDef {
    step: OnboardingStep::Backup,
    available: true,                                  // was false
    settings_section: Some(SettingsSection::Backup),
    satisfied: Some(backup_folder_set),               // fn(&Snapshot) -> bool, optional
},
// registry.rs — the data the check (and the UI) reads, loaded once per state in service.rs `load_snapshot`.
pub struct Snapshot { pub firm_profile: Option<FirmProfile>, pub backup: Option<BackupStatus> }
```

1. **Table entry:** `available: true` (and `satisfied`, reading a new `Snapshot` field loaded in `load_snapshot`
   only when the step is available).
2. **Payload variant** in `OnboardingPayload` (e.g. `Backup { folder_token: … }`), its arm in `outcome_of` (which
   steps take it), and its **handler** arm in `OnboardingService::complete_step`: a call into the feature's
   transaction-level function, inside the same write transaction as the step state (so a refused payload writes
   nothing).
3. **UI data**, if any: one `Option<…>` field on `OnboardingState`, `Some` when the step is available.
4. **Tests:** the step in order, its payload and mismatch, `new_steps` for a completed onboarding (see the `LATER`
   fixture table in `onboarding/tests.rs`). Regenerate `ui/src/bindings.ts`.

Stored step keys are strings: a key this build does not know is ignored on read and kept on write.

UI:
1. `ui/src/features/onboarding/steps/<Step>.tsx` with `registerOnboardingStep({ id: "<step>", … })`, imported once by
   `steps/index.ts`.

## FileVault

`fdesetup isactive`: exit 0 + stdout `true` → `active`, exit 1 + stdout `false` → `inactive`; any other exit or
output, signal, spawn error, 2 s timeout → `unknown`. Cached 60 s. Fake: `HARVEY_FAKE_FILEVAULT=active|inactive|unknown` (default `active`).
