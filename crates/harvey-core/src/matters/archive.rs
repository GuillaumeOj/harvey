//! Archiving and restoring a matter: the one function that does each, and the hooks that run with an archive.

use std::fmt;
use std::pin::Pin;

use harvey_db::repos::matter::{self as repo, MatterRow};

use super::quick::QuickAccessHook;
use super::service::{NOT_FOUND, save};
use crate::contacts::shared::NOTHING_TO_DO;
use crate::reference::{MatterSemantic, RefSemantic};
use crate::{Action, CoreError, Id, WriteTx};

/// The boxed future of a matter hook: a [`MatterArchivedHook`] or a `MatterDuplicatedHook`.
pub type HookFuture<'a> = Pin<Box<dyn Future<Output = Result<(), CoreError>> + Send + 'a>>;

/// What must happen with the archiving of a matter: unpin it (#74), stop its timer (#84).
pub trait MatterArchivedHook: fmt::Debug + Send + Sync {
    /// Called once per archived matter, after its row and its `change_log` row are written, in the same transaction. Its
    /// error rolls everything back, a cascade from the client included.
    ///
    /// **Database work only, and it may run again**: see [`Repository::write`](crate::Repository::write).
    fn on_archived<'a>(&'a self, tx: &'a mut WriteTx<'_>, matter_id: Id) -> HookFuture<'a>;
}

/// The hooks a service runs, in order.
pub type ArchiveHooks = &'static [&'static dyn MatterArchivedHook];

/// Every hook. `MatterService` and `ContactService` both read it, so no process forgets one. #84
/// appends its own.
pub const MATTER_ARCHIVED_HOOKS: ArchiveHooks = &[&QuickAccessHook];

/// Archives the matter `before` in the caller's transaction: its row, its `change_log` row, then the `hooks`. The one
/// place that does it.
///
/// # Errors
///
/// [`NOTHING_TO_DO`] when it is archived already, and then no hook runs; the error of a hook; a database error.
pub(super) async fn archive(
    tx: &mut WriteTx<'_>,
    before: &MatterRow,
    hooks: ArchiveHooks,
) -> Result<MatterRow, CoreError> {
    if before.archived_at.is_some() {
        return Err(NOTHING_TO_DO);
    }
    let after = MatterRow {
        archived_at: Some(tx.now()),
        ..before.clone()
    };
    let row = save(tx, before, after, Action::ARCHIVE).await?;
    for hook in hooks {
        hook.on_archived(tx, row.id).await?;
    }
    Ok(row)
}

/// Archives the live matters of `client_id` whose status is `open`, oldest first, and returns their ids.
///
/// # Errors
///
/// The error of a hook; a database error.
pub(crate) async fn archive_open_matters(
    tx: &mut WriteTx<'_>,
    client_id: Id,
    hooks: ArchiveHooks,
) -> Result<Vec<Id>, CoreError> {
    let open = RefSemantic::from(MatterSemantic::Open);
    let matters = repo::live_of_client(tx.conn(), client_id, open.as_str()).await?;
    for matter in &matters {
        archive(tx, matter, hooks).await?;
    }
    Ok(matters.iter().map(|matter| matter.id).collect())
}

/// Restores the matter `before` in the caller's transaction: its row and its `change_log` row. The one place that does
/// it. No hook runs.
///
/// # Errors
///
/// [`NOTHING_TO_DO`] when it is live already; a database error.
pub(super) async fn restore(
    tx: &mut WriteTx<'_>,
    before: &MatterRow,
) -> Result<MatterRow, CoreError> {
    if before.archived_at.is_none() {
        return Err(NOTHING_TO_DO);
    }
    let after = MatterRow {
        archived_at: None,
        ..before.clone()
    };
    save(tx, before, after, Action::RESTORE).await
}

/// Restores the matters `ids` of `client_id`, in their order, and returns how many were archived. A live one, or an id
/// given before, is left as it is.
///
/// # Errors
///
/// `NotFound { entity: "matter" }` for an unknown id or a matter of another client; a database error.
pub(crate) async fn restore_client_matters(
    tx: &mut WriteTx<'_>,
    client_id: Id,
    ids: &[Id],
) -> Result<usize, CoreError> {
    let mut restored = 0;
    for &id in ids {
        let matter = repo::get(tx.conn(), id)
            .await?
            .filter(|matter| matter.client_id == client_id)
            .ok_or(NOT_FOUND)?;
        if matter.archived_at.is_some() {
            restore(tx, &matter).await?;
            restored += 1;
        }
    }
    Ok(restored)
}
