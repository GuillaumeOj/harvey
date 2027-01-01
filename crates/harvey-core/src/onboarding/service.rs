//! [`OnboardingService`]: the transitions, the derived state, one write transaction per call.

use harvey_db::repos::numbering as repo;
use harvey_db::time::SignedDuration;
use sqlx::SqliteConnection;

use super::{
    BackupSetup, DeviceFacts, FileVaultStatus, OnboardingMode, OnboardingNumbering,
    OnboardingPayload, OnboardingState, OnboardingStep, OnboardingStepInfo, RecordedState, STEPS,
    Snapshot, StepDef, StepRecord, StepRecords, StepState,
};
use crate::numbering::{
    self, NumberingTarget, PRESETS, SEEDED_MATTER_SCHEME_ID, apply_scheme, current_scheme, presets,
};
use crate::settings::{
    FirmProfilePatch, ONBOARDING_COMPLETED_AT, ONBOARDING_REMINDER_DISMISSED_AT, ONBOARDING_STEPS,
    ensure_app, firm_profile_apply, firm_profile_in, shared_get_in, shared_set_in,
};
use crate::{CoreError, Ctx, LocalDate, UtcInstant};

const STEP_UNAVAILABLE: CoreError = CoreError::Validation {
    field: "step",
    key: "onboarding.step_unavailable",
};

const PAYLOAD_MISMATCH: CoreError = CoreError::Validation {
    field: "payload",
    key: "onboarding.payload_mismatch",
};

/// Returned by a write closure that changed nothing, so the transaction rolls back instead of committing without a
/// `change_log` row. Never leaves this module.
const NOTHING_TO_DO: CoreError = CoreError::Conflict {
    key: "onboarding.nothing_to_do",
};

/// The scheme that the numbering step chooses.
const MATTER: NumberingTarget = NumberingTarget::Matter;

/// What a payload does to its step's state.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Outcome {
    Complete,
    Skip,
}

/// The onboarding (#46, FR-150) over a step registry: [`STEPS`] in production, a fixture table in tests.
///
/// The state lives in three `Shared`, `Internal` settings (`onboarding.steps`, `onboarding.completed_at`,
/// `onboarding.reminder_dismissed_at`): restored with a backup, written with a `change_log` row, never by the webview
/// directly.
#[derive(Debug, Clone, Copy)]
pub struct OnboardingService {
    steps: &'static [StepDef],
}

impl Default for OnboardingService {
    fn default() -> Self {
        Self::new(STEPS)
    }
}

impl OnboardingService {
    /// A service over `steps`, which must list every [`OnboardingStep`] once, in FR-150 order.
    #[must_use]
    pub const fn new(steps: &'static [StepDef]) -> Self {
        Self { steps }
    }

    /// The derived state, read on one snapshot. Any actor may read it.
    ///
    /// # Errors
    ///
    /// `NotFound`: `firm_profile`, or `numbering_scheme` without an active matter scheme (a corrupt database); a
    /// database error.
    pub async fn state(
        &self,
        ctx: &Ctx,
        device: DeviceFacts,
    ) -> Result<OnboardingState, CoreError> {
        let steps = self.steps;
        let today = ctx.clock().today();
        let (stored, snapshot, numbering) = ctx
            .read(|conn| {
                Box::pin(async move {
                    let stored = Stored::load(conn).await?;
                    let snapshot = load_snapshot(conn, steps, device.backup).await?;
                    let numbering = if is_available(steps, OnboardingStep::Numbering) {
                        Some(load_numbering(conn, today).await?)
                    } else {
                        None
                    };
                    Ok((stored, snapshot, numbering))
                })
            })
            .await?;
        Ok(OnboardingState {
            numbering,
            ..derive(steps, &stored, &snapshot, device.filevault)
        })
    }

    /// Applies `payload` to `step` and returns the new state. The step's own work (the firm profile or numbering
    /// scheme write) and the state change share one transaction: when the work fails, nothing is written.
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource: "settings" }` for an actor other than the app;
    /// `Validation { field: "step", key: "onboarding.step_unavailable" }`;
    /// `Validation { field: "payload", key: "onboarding.payload_mismatch" }`; the firm profile's own `Validation` and
    /// `Conflict { key: "conflict.stale" }`, unchanged; `NotFound { entity: "numbering_scheme" }` without an active
    /// matter scheme (on another step, possibly from the state read once the write has committed); a database error.
    pub async fn complete_step(
        &self,
        ctx: &Ctx,
        step: OnboardingStep,
        payload: &OnboardingPayload,
        device: DeviceFacts,
    ) -> Result<OnboardingState, CoreError> {
        ensure_app(ctx)?;
        if !is_available(self.steps, step) {
            return Err(STEP_UNAVAILABLE);
        }
        let outcome = outcome_of(step, payload).ok_or(PAYLOAD_MISMATCH)?;
        let steps = self.steps;
        let written = ctx
            .write(|tx| {
                Box::pin(async move {
                    // The step's handler: one arm per payload variant that carries work.
                    let mut changed = match payload {
                        // An empty patch is « Continuer » with nothing typed: no profile call, so no stale check
                        // against an edit made in Settings meanwhile.
                        OnboardingPayload::FirmProfile {
                            patch,
                            expected_updated_at,
                        } if *patch != FirmProfilePatch::default() => {
                            firm_profile_apply(tx, patch, *expected_updated_at)
                                .await?
                                .is_some()
                        }
                        OnboardingPayload::Numbering { preset: Some(id) } => {
                            let def = numbering::preset(*id);
                            apply_scheme(tx, MATTER, def.pattern, def.reset, def.scope).await?
                        }
                        // The scheme in force is kept: there must be one.
                        OnboardingPayload::Numbering { preset: None } => {
                            current_scheme(tx.conn(), MATTER).await?;
                            false
                        }
                        _ => false,
                    };
                    let now = tx.now();
                    // A step with a `satisfied` check that still fails after its handler ran was passed over, not
                    // done, unless `completes_unsatisfied`: it is recorded skipped (what the handler saved stays
                    // saved), so it shows on the done step and in the reminder. A completed step stays completed
                    // (`transition`).
                    let outcome = if outcome == Outcome::Complete
                        && !satisfied_after_handler(tx.conn(), steps, step, device.backup).await?
                    {
                        Outcome::Skip
                    } else {
                        outcome
                    };
                    let mut records = shared_get_in(tx.conn(), ONBOARDING_STEPS).await?;
                    transition(steps, &mut records, step, outcome, now);
                    changed |= shared_set_in(tx, ONBOARDING_STEPS, &records).await?;
                    if step == OnboardingStep::Done
                        && shared_get_in(tx.conn(), ONBOARDING_COMPLETED_AT)
                            .await?
                            .is_none()
                    {
                        changed |= shared_set_in(tx, ONBOARDING_COMPLETED_AT, &Some(now)).await?;
                    }
                    if changed { Ok(()) } else { Err(NOTHING_TO_DO) }
                })
            })
            .await;
        match changed_anything(written) {
            Ok(true) => tracing::info!(%step, payload = payload.kind(), "onboarding step recorded"),
            Ok(false) => {}
            Err(e) => {
                tracing::debug!(%step, payload = payload.kind(), kind = %e, "onboarding step refused");
                return Err(e);
            }
        }
        self.state(ctx, device).await
    }

    /// Hides the reminder until a step is skipped after now; returns the new state. A step that
    /// [`StepDef::remind_when`] keeps out of it was not on screen, so it is listed once that says so.
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource: "settings" }` for an actor other than the app; a database error.
    pub async fn dismiss_reminder(
        &self,
        ctx: &Ctx,
        device: DeviceFacts,
    ) -> Result<OnboardingState, CoreError> {
        ensure_app(ctx)?;
        let steps = self.steps;
        let written = ctx
            .write(|tx| {
                Box::pin(async move {
                    let now = tx.now();
                    let mut changed =
                        shared_set_in(tx, ONBOARDING_REMINDER_DISMISSED_AT, &Some(now)).await?;
                    let snapshot = load_snapshot(tx.conn(), steps, device.backup).await?;
                    let mut records = shared_get_in(tx.conn(), ONBOARDING_STEPS).await?;
                    keep_unlisted(steps, &mut records, &snapshot, now);
                    changed |= shared_set_in(tx, ONBOARDING_STEPS, &records).await?;
                    if changed { Ok(()) } else { Err(NOTHING_TO_DO) }
                })
            })
            .await;
        changed_anything(written)?;
        self.state(ctx, device).await
    }
}

/// Whether `step` passes its `satisfied` check on the data as the handler left it; a step with no check always does.
async fn satisfied_after_handler(
    conn: &mut SqliteConnection,
    steps: &[StepDef],
    step: OnboardingStep,
    backup: BackupSetup,
) -> Result<bool, CoreError> {
    let Some(satisfied) = steps
        .iter()
        .find(|d| d.step == step && !d.completes_unsatisfied)
        .and_then(|d| d.satisfied)
    else {
        return Ok(true);
    };
    Ok(satisfied(&load_snapshot(conn, steps, backup).await?))
}

fn is_available(steps: &[StepDef], step: OnboardingStep) -> bool {
    steps.iter().any(|d| d.step == step && d.available)
}

/// Whether the reminder may list `step`: [`StepDef::remind_when`].
fn is_reminded(steps: &[StepDef], step: OnboardingStep, snapshot: &Snapshot) -> bool {
    let def = steps.iter().find(|d| d.step == step);
    def.and_then(|d| d.remind_when)
        .is_none_or(|remind| remind(snapshot))
}

/// Dates the skip of each step that the reminder does not list just after `dismissed_at`: the dismissal is not about it.
fn keep_unlisted(
    steps: &[StepDef],
    records: &mut StepRecords,
    snapshot: &Snapshot,
    dismissed_at: UtcInstant,
) {
    let after = dismissed_at.checked_add(SignedDuration::from_millis(1));
    for def in steps {
        if !is_reminded(steps, def.step, snapshot)
            && let Some(record) = records.get_mut(def.step.as_str())
            && record.state == RecordedState::Skipped
        {
            record.at = after.unwrap_or(dismissed_at);
        }
    }
}

/// A write closure's result with [`NOTHING_TO_DO`] turned back into success: whether anything was written.
fn changed_anything(written: Result<(), CoreError>) -> Result<bool, CoreError> {
    match written {
        Ok(()) => Ok(true),
        Err(e) if e == NOTHING_TO_DO => Ok(false),
        Err(e) => Err(e),
    }
}

/// The payloads each step takes. A new payload variant adds its arm here.
fn outcome_of(step: OnboardingStep, payload: &OnboardingPayload) -> Option<Outcome> {
    use OnboardingStep::{Backup, Done, FirmProfile, Numbering, Welcome};
    match (payload, step) {
        (OnboardingPayload::Skip, step) if step != Done => Some(Outcome::Skip),
        (OnboardingPayload::Complete, Welcome | Backup | Done)
        | (OnboardingPayload::FirmProfile { .. }, FirmProfile)
        | (OnboardingPayload::Numbering { .. }, Numbering) => Some(Outcome::Complete),
        _ => None,
    }
}

/// `pending → completed | skipped`, `skipped → completed`; `completed → completed` and `skipped → skipped` keep their
/// first instant (a re-skip after « Masquer » does not bring the reminder back); a skip never downgrades. Completing
/// `done` skips every available step still pending.
fn transition(
    steps: &[StepDef],
    records: &mut StepRecords,
    step: OnboardingStep,
    outcome: Outcome,
    now: UtcInstant,
) {
    let current = records.get(step.as_str()).map(|r| r.state);
    let state = match (outcome, current) {
        (Outcome::Complete, Some(RecordedState::Completed)) | (Outcome::Skip, Some(_)) => None,
        (Outcome::Complete, _) => Some(RecordedState::Completed),
        (Outcome::Skip, None) => Some(RecordedState::Skipped),
    };
    if let Some(state) = state {
        records.insert(step.as_str().to_owned(), StepRecord { state, at: now });
    }
    if step == OnboardingStep::Done && outcome == Outcome::Complete {
        for def in steps
            .iter()
            .filter(|d| d.available && d.step != OnboardingStep::Done)
        {
            records
                .entry(def.step.as_str().to_owned())
                .or_insert(StepRecord {
                    state: RecordedState::Skipped,
                    at: now,
                });
        }
    }
}

/// The three onboarding settings.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Stored {
    records: StepRecords,
    completed_at: Option<UtcInstant>,
    dismissed_at: Option<UtcInstant>,
}

impl Stored {
    async fn load(conn: &mut SqliteConnection) -> Result<Self, CoreError> {
        Ok(Self {
            records: shared_get_in(&mut *conn, ONBOARDING_STEPS).await?,
            completed_at: shared_get_in(&mut *conn, ONBOARDING_COMPLETED_AT).await?,
            dismissed_at: shared_get_in(&mut *conn, ONBOARDING_REMINDER_DISMISSED_AT).await?,
        })
    }

    fn record(&self, step: OnboardingStep) -> Option<&StepRecord> {
        self.records.get(step.as_str())
    }
}

/// The data the available steps need. A later step loads its own field here.
async fn load_snapshot(
    conn: &mut SqliteConnection,
    steps: &[StepDef],
    backup: BackupSetup,
) -> Result<Snapshot, CoreError> {
    let firm_profile = if is_available(steps, OnboardingStep::FirmProfile) {
        Some(firm_profile_in(conn).await?)
    } else {
        None
    };
    let numbering_in_use = is_available(steps, OnboardingStep::Numbering)
        && (current_scheme(conn, MATTER).await?.id != SEEDED_MATTER_SCHEME_ID
            || repo::has_counter(conn, MATTER.as_str()).await?);
    Ok(Snapshot {
        firm_profile,
        backup,
        numbering_in_use,
    })
}

/// What the `numbering` step shows.
async fn load_numbering(
    conn: &mut SqliteConnection,
    today: LocalDate,
) -> Result<OnboardingNumbering, CoreError> {
    let scheme = current_scheme(conn, MATTER).await?;
    let current = PRESETS
        .iter()
        .find(|p| p.is(&scheme.pattern, scheme.reset, scheme.scope))
        .map(|p| p.id);
    Ok(OnboardingNumbering {
        presets: presets(today)?,
        current,
        pattern: scheme.pattern,
    })
}

/// The view `onboarding_state` returns (spec decision 5).
fn derive(
    steps: &[StepDef],
    stored: &Stored,
    snapshot: &Snapshot,
    filevault: FileVaultStatus,
) -> OnboardingState {
    let infos: Vec<OnboardingStepInfo> = steps
        .iter()
        .filter(|d| d.available)
        .map(|d| {
            let state = match stored.record(d.step).map(|r| r.state) {
                None => StepState::Pending,
                Some(RecordedState::Completed) => StepState::Completed,
                Some(RecordedState::Skipped) => StepState::Skipped,
            };
            OnboardingStepInfo {
                step: d.step,
                state,
                settings_section: d.settings_section,
                needs_attention: state == StepState::Skipped
                    && d.settings_section.is_some()
                    && !d.satisfied.is_some_and(|satisfied| satisfied(snapshot)),
            }
        })
        .collect();
    let current = infos
        .iter()
        .find(|i| i.state == StepState::Pending)
        .map_or(OnboardingStep::Done, |i| i.step);
    let new_pending = infos
        .iter()
        .any(|i| i.step != OnboardingStep::Done && i.state == StepState::Pending);
    let mode = match stored.completed_at {
        None => OnboardingMode::FirstRun,
        Some(_) if new_pending => OnboardingMode::NewSteps,
        Some(_) => OnboardingMode::None,
    };
    // The reminder belongs to the app after the onboarding, never to the flow itself.
    let reminder = if stored.completed_at.is_none() {
        Vec::new()
    } else {
        infos
            .iter()
            .filter(|i| i.needs_attention && is_reminded(steps, i.step, snapshot))
            .filter(|i| {
                stored
                    .dismissed_at
                    .is_none_or(|dismissed| stored.record(i.step).is_some_and(|r| r.at > dismissed))
            })
            .map(|i| i.step)
            .collect()
    };
    OnboardingState {
        mode,
        steps: infos,
        current,
        filevault,
        reminder,
        firm_profile: snapshot.firm_profile.clone(),
        numbering: None,
    }
}
