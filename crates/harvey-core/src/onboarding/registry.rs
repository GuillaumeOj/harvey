//! The step registry: one [`StepDef`] per [`OnboardingStep`], in FR-150 order.

use super::OnboardingStep;
use crate::settings::{FirmProfile, SettingsSection};

/// What the `satisfied` checks read, loaded once per state computation and only for available steps. A later step
/// that needs data (its folder, its permission…) adds a field here, filled in `OnboardingService`'s `load_snapshot`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Snapshot {
    /// The firm profile, when the `firm_profile` step is available.
    pub firm_profile: Option<FirmProfile>,
}

/// Whether a skipped step was done meanwhile, elsewhere (in Settings).
pub type Satisfied = fn(&Snapshot) -> bool;

/// One step of the registry.
#[derive(Debug, Clone, Copy)]
pub struct StepDef {
    /// The step.
    pub step: OnboardingStep,
    /// Whether this build offers it. An unavailable step is never sent to the UI and refused by
    /// `onboarding_complete_step`.
    pub available: bool,
    /// Where the step lives once onboarding is over.
    pub settings_section: Option<SettingsSection>,
    /// Whether a skipped step was done meanwhile; `None`: never (a skipped step keeps needing attention).
    pub satisfied: Option<Satisfied>,
}

/// The production registry. A later step flips `available` (and sets `satisfied`), adds its payload variant and its
/// handler in the service, and touches nothing else (see the module docs).
pub static STEPS: &[StepDef] = &[
    StepDef {
        step: OnboardingStep::Welcome,
        available: true,
        settings_section: None,
        satisfied: Some(nothing_to_catch_up),
    },
    StepDef {
        step: OnboardingStep::FirmProfile,
        available: true,
        settings_section: Some(SettingsSection::General),
        satisfied: Some(firm_has_name),
    },
    StepDef {
        step: OnboardingStep::Backup,
        available: false,
        settings_section: Some(SettingsSection::Backup),
        satisfied: None,
    },
    StepDef {
        step: OnboardingStep::Calendar,
        available: false,
        settings_section: Some(SettingsSection::Calendar),
        satisfied: None,
    },
    StepDef {
        step: OnboardingStep::Numbering,
        available: false,
        settings_section: Some(SettingsSection::Numbering),
        satisfied: None,
    },
    StepDef {
        step: OnboardingStep::Done,
        available: true,
        settings_section: None,
        satisfied: None,
    },
];

/// Welcome has nothing to do later: a skipped welcome never needs attention.
const fn nothing_to_catch_up(_: &Snapshot) -> bool {
    true
}

/// The firm profile step is satisfied once the profile has a name.
fn firm_has_name(snapshot: &Snapshot) -> bool {
    snapshot
        .firm_profile
        .as_ref()
        .and_then(|p| p.name.as_deref())
        .is_some_and(|name| !name.trim().is_empty())
}
