//! The onboarding (FR-150, #46): welcome → firm profile → … → done, each step skippable and reachable later in
//! Settings.
//!
//! - [`STEPS`]: the step registry, one [`StepDef`] per [`OnboardingStep`] in FR-150 order: whether this build
//!   offers it, its Settings section, and whether a skipped step was done meanwhile ([`StepDef::satisfied`]).
//! - [`OnboardingService`]: the transitions and the derived [`OnboardingState`], over a registry passed in (tests use
//!   a fixture table with a step "added by a later build").
//! - The state is three `Shared`, `Internal` settings: [`ONBOARDING_STEPS`](crate::settings::ONBOARDING_STEPS),
//!   [`ONBOARDING_COMPLETED_AT`](crate::settings::ONBOARDING_COMPLETED_AT) and
//!   [`ONBOARDING_REMINDER_DISMISSED_AT`](crate::settings::ONBOARDING_REMINDER_DISMISSED_AT).
//!
//! Logs carry step names, payload kinds and error kinds only, never a profile value.
//!
//! # Adding a step
//!
//! 1. In [`STEPS`], set `available: true` on its entry (and its `satisfied` check, reading a field you add to
//!    [`Snapshot`] and load in the service's `load_snapshot`, or take from [`DeviceFacts`] when it is not in the database;
//!    `completes_unsatisfied` if completing it is a choice that stands although the check fails;
//!    `remind_when` if the reminder should not always list it).
//! 2. Add its payload variant to [`OnboardingPayload`], its arm in the service's `outcome_of`, and its handler arm
//!    in [`OnboardingService::complete_step`] (a call into the feature's transaction-level service function).
//! 3. If the UI needs data, add one `Option<…>` field to [`OnboardingState`], filled when the step is available.
//! 4. Tests: the step in order, its payload, `new_steps` for a completed onboarding. Regenerate `ui/src/bindings.ts`
//!    and register the UI step (`registerOnboardingStep`).

mod registry;
mod service;
mod types;

pub use registry::{BackupSetup, STEPS, Satisfied, Snapshot, StepDef};
pub use service::OnboardingService;
pub use types::{
    DeviceFacts, FileVaultStatus, OnboardingMode, OnboardingNumbering, OnboardingPayload,
    OnboardingState, OnboardingStep, OnboardingStepInfo, RecordedState, StepRecord, StepRecords,
    StepState,
};

#[cfg(test)]
mod tests;
