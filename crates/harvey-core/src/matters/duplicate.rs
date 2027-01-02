//! Duplicating a matter (#75): the part of [`MatterService`] that does it, and the hooks that run with it.

use std::fmt;

use harvey_db::repos::matter as repo;
use harvey_db::repos::matter_party::{self as party_repo, MatterPartyRow};

use super::archive::HookFuture;
use super::party_service::insert_party;
use super::service::{MatterService, NOT_FOUND, client, complete, create_matter};
use super::types::{Matter, MatterDuplicate, MatterPatch};
use crate::contacts::shared::parse_notes;
use crate::{CoreError, Id, WriteTx};

/// What a duplication was asked to copy. Every hook gets both, whatever they are.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DuplicateOptions {
    /// Whether the parties are copied.
    pub copy_parties: bool,
    /// Whether the fee agreement is copied. Nothing reads it before #91.
    pub copy_fee_agreement: bool,
}

/// What must be copied with a duplicated matter: its fee agreement (#91).
pub trait MatterDuplicatedHook: fmt::Debug + Send + Sync {
    /// Called on every duplication, so it must read `options`, after the new matter and its parties are written, in the
    /// same transaction. Its error rolls everything back.
    ///
    /// **Database work only, and it may run again**: see [`Repository::write`](crate::Repository::write).
    fn on_duplicated<'a>(
        &'a self,
        tx: &'a mut WriteTx<'_>,
        source_id: Id,
        new_id: Id,
        options: DuplicateOptions,
    ) -> HookFuture<'a>;
}

/// The hooks a service runs, in order.
pub type DuplicatedHooks = &'static [&'static dyn MatterDuplicatedHook];

/// Every hook. Empty until #91 appends its own.
pub const MATTER_DUPLICATED_HOOKS: DuplicatedHooks = &[];

impl MatterService {
    /// A new matter with the set-up of `source_id`: the title, client and practice area of `input`, with its parties if
    /// asked. Everything else is that of a new matter. The source, archived or closed included, is only read.
    ///
    /// The new matter is excluded from Claude when the source is, or when the source's client is and `input` names
    /// another client (FR-166).
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "matter" }` for the source; then those of [`MatterService::create`]; the error of a hook; a
    /// database error. Nothing is written then.
    pub async fn duplicate(
        &self,
        source_id: Id,
        input: MatterDuplicate,
    ) -> Result<Matter, CoreError> {
        let client_id = input.client_id;
        let options = DuplicateOptions {
            copy_parties: input.copy_parties,
            copy_fee_agreement: input.copy_fee_agreement,
        };
        let patch = &MatterPatch {
            client_id: Some(client_id),
            title: Some(input.title),
            practice_area_id: input.practice_area_id,
            ..MatterPatch::default()
        };
        let summary = &parse_notes(None);
        let clock = self.ctx.clock().as_ref();
        let hooks = self.duplicated_hooks;
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let source = repo::get(tx.conn(), source_id).await?.ok_or(NOT_FOUND)?;
                    // A client's exclusion covers its matters: another client would lose it.
                    let excluded = source.mcp_excluded
                        || (client_id != source.client_id
                            && client(tx.conn(), source.client_id).await?.mcp_excluded);
                    let row = create_matter(tx, clock, client_id, patch, summary, excluded).await?;
                    if options.copy_parties {
                        copy_parties(tx, source_id, row.id).await?;
                    }
                    for hook in hooks {
                        hook.on_duplicated(tx, source_id, row.id, options).await?;
                    }
                    complete(tx.conn(), row).await
                })
            })
            .await
    }
}

/// Copies the parties of `source_id` to `new_id`, by position then id, each at its position, with a new id and new audit
/// columns. It is no new choice: a deactivated role and an archived person or company are kept.
///
/// # Errors
///
/// A database error.
async fn copy_parties(tx: &mut WriteTx<'_>, source_id: Id, new_id: Id) -> Result<(), CoreError> {
    let (now, user) = (tx.now(), tx.actor().user_id);
    for detail in party_repo::details_of_matter(tx.conn(), source_id).await? {
        let row = MatterPartyRow {
            id: Id::new(),
            matter_id: new_id,
            created_at: now,
            updated_at: now,
            created_by: user,
            updated_by: user,
            ..detail.party
        };
        insert_party(tx, &row).await?;
    }
    Ok(())
}
