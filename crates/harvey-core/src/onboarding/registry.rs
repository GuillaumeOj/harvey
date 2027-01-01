//! The step registry: one [`StepDef`] per [`OnboardingStep`], in FR-150 order.

use super::OnboardingStep;
use crate::numbering::NumberingScheme;
use crate::settings::{FirmProfile, SettingsSection};

/// What the `satisfied` checks read, loaded once per state computation and only for available steps. A later step
/// that needs data (its folder, its permission…) adds a field here, filled in `OnboardingService`'s `load_snapshot`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Snapshot {
    /// The firm profile, when the `firm_profile` step is available.
    pub firm_profile: Option<FirmProfile>,
    /// What the `backup` step has to set up.
    pub backup: BackupSetup,
    /// The matter numbering, when the `numbering` step is available.
    pub numbering: Option<MatterNumbering>,
}

/// The matter numbering as the `numbering` step sees it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MatterNumbering {
    /// The scheme in force.
    pub scheme: NumberingScheme,
    /// Whether the scheme was changed or a matter counter exists.
    pub in_use: bool,
}

/// Where the backup is set up (#66). Kept on the device, not in the database: the app reads it, without looking at the
/// folder, and passes it in [`DeviceFacts`](super::DeviceFacts).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct BackupSetup {
    /// The user chose a folder.
    pub folder_set: bool,
    /// The user confirmed that the recovery key is saved.
    pub key_saved: bool,
}

/// A check of a [`StepDef`] on the [`Snapshot`].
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
    /// Whether a skipped step was done meanwhile; `None`: never. Only a step with a `settings_section` can need
    /// attention (welcome and done have nothing to catch up on).
    pub satisfied: Option<Satisfied>,
    /// What must hold for a completion to stand, else it is recorded as a skip; `None`: completing is enough
    /// (keeping a default is a choice).
    pub completes_when: Option<Satisfied>,
    /// When the reminder lists the step while it needs attention; `None`: always.
    pub remind_when: Option<Satisfied>,
}

/// The production registry. A later step flips `available` (and sets `satisfied`), adds its payload variant and its
/// handler in the service, and touches nothing else (see the module docs).
pub static STEPS: &[StepDef] = &[
    StepDef {
        step: OnboardingStep::Welcome,
        available: true,
        settings_section: None,
        satisfied: None,
        completes_when: None,
        remind_when: None,
    },
    StepDef {
        step: OnboardingStep::FirmProfile,
        available: true,
        settings_section: Some(SettingsSection::General),
        satisfied: Some(firm_has_name),
        completes_when: Some(firm_has_name),
        remind_when: None,
    },
    StepDef {
        step: OnboardingStep::Backup,
        available: true,
        settings_section: Some(SettingsSection::Backup),
        satisfied: Some(backup_set_up),
        completes_when: Some(backup_set_up),
        remind_when: Some(backup_folder_set),
    },
    StepDef {
        step: OnboardingStep::Calendar,
        available: false,
        settings_section: Some(SettingsSection::Calendar),
        satisfied: None,
        completes_when: None,
        remind_when: None,
    },
    StepDef {
        step: OnboardingStep::Numbering,
        available: true,
        settings_section: Some(SettingsSection::Numbering),
        satisfied: Some(numbering_in_use),
        completes_when: None,
        remind_when: None,
    },
    StepDef {
        step: OnboardingStep::Done,
        available: true,
        settings_section: None,
        satisfied: None,
        completes_when: None,
        remind_when: None,
    },
];

/// The firm profile step is satisfied once the profile has a name.
fn firm_has_name(snapshot: &Snapshot) -> bool {
    snapshot
        .firm_profile
        .as_ref()
        .and_then(|p| p.name.as_deref())
        .is_some_and(|name| !name.trim().is_empty())
}

fn backup_set_up(snapshot: &Snapshot) -> bool {
    snapshot.backup.folder_set && snapshot.backup.key_saved
}

/// Without a folder, the banner of the main window already says so.
fn backup_folder_set(snapshot: &Snapshot) -> bool {
    snapshot.backup.folder_set
}

/// The numbering step needs no more attention once the scheme was changed or a matter was numbered.
fn numbering_in_use(snapshot: &Snapshot) -> bool {
    snapshot.numbering.as_ref().is_some_and(|n| n.in_use)
}
