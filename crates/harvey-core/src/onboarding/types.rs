//! The onboarding's IPC types (exported to TypeScript) and its stored records (Rust only).

use std::collections::BTreeMap;
use std::fmt;

use serde::{Deserialize, Serialize};

use super::BackupSetup;
use crate::UtcInstant;
use crate::numbering::{NumberingPreset, NumberingPresetId};
use crate::settings::{FirmProfile, FirmProfilePatch, SettingsSection};

/// An onboarding step (FR-150), in FR-150 order. Every step is declared, shipped or not; [`super::STEPS`] says which
/// ones this build offers.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, specta::Type,
)]
#[serde(rename_all = "snake_case")]
pub enum OnboardingStep {
    /// Welcome, with the FileVault status.
    Welcome,
    /// The firm profile (#43).
    FirmProfile,
    /// The backup folder (#66).
    Backup,
    /// Calendar access (#102).
    Calendar,
    /// The numbering preset (#72).
    Numbering,
    /// The summary; completing it ends the onboarding.
    Done,
}

impl OnboardingStep {
    /// Every step, in FR-150 order.
    pub const ALL: [Self; 6] = [
        Self::Welcome,
        Self::FirmProfile,
        Self::Backup,
        Self::Calendar,
        Self::Numbering,
        Self::Done,
    ];

    /// The serde name: the key of the step in `onboarding.steps`, and what logs carry.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Welcome => "welcome",
            Self::FirmProfile => "firm_profile",
            Self::Backup => "backup",
            Self::Calendar => "calendar",
            Self::Numbering => "numbering",
            Self::Done => "done",
        }
    }

    /// The step named `name`, if this build knows it.
    #[must_use]
    pub fn parse(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|step| step.as_str() == name)
    }
}

impl fmt::Display for OnboardingStep {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Where a step stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum StepState {
    /// Not done yet (absent from `onboarding.steps`).
    Pending,
    /// Done.
    Completed,
    /// Passed over; it may still need attention.
    Skipped,
}

/// What the main window shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum OnboardingMode {
    /// The onboarding was never finished: the full-window flow.
    FirstRun,
    /// It was finished, and a later build added a step: the one-time « Nouvelles étapes » prompt.
    NewSteps,
    /// Nothing: the app.
    None,
}

/// Whether FileVault protects the startup disk (NFR-02). Checked by the app; a warning when off, never a blocker.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum FileVaultStatus {
    /// On.
    Active,
    /// Off.
    Inactive,
    /// The check failed or timed out.
    Unknown,
}

/// What the app reads outside the database, and passes to every call of the [`OnboardingService`](super::OnboardingService).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DeviceFacts {
    /// For the welcome step.
    pub filevault: FileVaultStatus,
    /// For the backup step.
    pub backup: BackupSetup,
}

/// One available step, as the UI shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct OnboardingStepInfo {
    /// The step.
    pub step: OnboardingStep,
    /// Its state.
    pub state: StepState,
    /// Where the step lives later; `None` for welcome and done.
    pub settings_section: Option<SettingsSection>,
    /// Skipped, and not done elsewhere meanwhile.
    pub needs_attention: bool,
}

/// What `onboarding_state` returns: derived on every call, never stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct OnboardingState {
    /// What the main window shows.
    pub mode: OnboardingMode,
    /// The available steps, in FR-150 order; `done` is last.
    pub steps: Vec<OnboardingStepInfo>,
    /// The first pending available step, else `done`.
    pub current: OnboardingStep,
    /// FileVault, for the welcome step.
    pub filevault: FileVaultStatus,
    /// The steps the main-window reminder lists (empty: no reminder).
    pub reminder: Vec<OnboardingStep>,
    /// The firm profile, while the `firm_profile` step is available (the main window cannot call
    /// `firm_profile_get`).
    pub firm_profile: Option<FirmProfile>,
    /// What the `numbering` step shows, while it is available (the main window cannot call `numbering_get`).
    pub numbering: Option<OnboardingNumbering>,
}

/// The presets and the matter scheme in force. `Debug` shows no pattern of the user's.
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct OnboardingNumbering {
    /// The presets, the default one first.
    pub presets: Vec<NumberingPreset>,
    /// The preset in force; `None` for a custom scheme.
    pub current: Option<NumberingPresetId>,
    /// The pattern in force.
    pub pattern: String,
}

impl fmt::Debug for OnboardingNumbering {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OnboardingNumbering")
            .field("current", &self.current)
            .finish_non_exhaustive()
    }
}

/// What `onboarding_complete_step` does with its step. `Debug` prints no profile value (the patch redacts its own).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[allow(
    clippy::large_enum_variant,
    reason = "one payload per IPC call, never stored in bulk: a box would only add noise to the handlers"
)]
pub enum OnboardingPayload {
    /// Pass the step over. Any available step except `done`.
    Skip,
    /// Complete a step that takes no data: `welcome`, `done`.
    Complete,
    /// Save the firm profile, then complete `firm_profile`. An empty patch is a valid « Continuer ».
    FirmProfile {
        /// The fields typed (#43).
        patch: FirmProfilePatch,
        /// The `updated_at` of the profile the form was filled from.
        expected_updated_at: UtcInstant,
    },
    /// Make a preset the matter scheme, then complete `numbering`.
    Numbering {
        /// `None` keeps the scheme in force: a custom one.
        preset: Option<NumberingPresetId>,
    },
}

impl OnboardingPayload {
    /// The tag, for logs.
    #[must_use]
    pub const fn kind(&self) -> &'static str {
        match self {
            Self::Skip => "skip",
            Self::Complete => "complete",
            Self::FirmProfile { .. } => "firm_profile",
            Self::Numbering { .. } => "numbering",
        }
    }
}

/// A finished step, as stored in `onboarding.steps`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum RecordedState {
    /// Done.
    Completed,
    /// Passed over.
    Skipped,
}

/// One entry of `onboarding.steps`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct StepRecord {
    /// Completed or skipped.
    pub state: RecordedState,
    /// When it became so. « Masquer » moves the skip of a step that the reminder did not list past itself.
    pub at: UtcInstant,
}

/// `onboarding.steps`: step name → record. Keys are strings, not [`OnboardingStep`], so a name this build does not
/// know (a database restored from a newer build) is kept on write instead of making the whole value invalid.
pub type StepRecords = BTreeMap<String, StepRecord>;
