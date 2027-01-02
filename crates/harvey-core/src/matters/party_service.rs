//! The party part of [`MatterService`] (spec #71). `party` has the rules and what persons and companies read.
//!
//! A party has its own version: writing one never moves the `updated_at` of the matter, the person or the company.

use harvey_db::repos::matter;
use harvey_db::repos::matter_party::{self as repo, MatterPartyRow, Owner, PartyOwner};
use sqlx::SqliteConnection;

use super::party::{OWNER_REQUIRED, given_owner, merged, row_json};
use super::party_types::{MatterParty, MatterPartyCreate, MatterPartyPatch};
use super::service::MatterService;
use super::{MATTER, MATTER_PARTY};
use crate::contacts::shared::{NOTHING_TO_DO, NotesPatch, or_unchanged, parse_notes};
use crate::{Change, CoreError, Id, UtcInstant, WriteTx, ensure_version, redact_change_log};

const NOT_FOUND: CoreError = CoreError::NotFound {
    entity: MATTER_PARTY,
};
const DUPLICATE: CoreError = CoreError::Conflict {
    key: "party.duplicate",
};

impl MatterService {
    /// The parties of the matter `matter_id`, archived or not, by position.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "matter" }`; a database error.
    pub async fn party_list(&self, matter_id: Id) -> Result<Vec<MatterParty>, CoreError> {
        self.ctx
            .read(|c| {
                Box::pin(async move {
                    ensure_matter(c, matter_id).await?;
                    repo::details_of_matter(c, matter_id)
                        .await?
                        .into_iter()
                        .map(TryInto::try_into)
                        .collect()
                })
            })
            .await
    }

    /// Adds a party to the matter `matter_id`: [`add_party`] in its own transaction.
    ///
    /// # Errors
    ///
    /// Those of [`add_party`].
    pub async fn party_add(
        &self,
        matter_id: Id,
        input: MatterPartyCreate,
    ) -> Result<MatterParty, CoreError> {
        let role_id = input.role_id;
        let patch = &MatterPartyPatch::from(input);
        let notes = &parse_notes(patch.notes.as_ref());
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let id = add_party(tx, matter_id, role_id, patch, notes).await?;
                    load(tx.conn(), id).await
                })
            })
            .await
    }

    /// Applies `patch` to the party `id`, whether its matter is archived or not, and returns the result. A person, a
    /// company or a free name replaces the stored one, whatever its kind. A patch that changes nothing writes nothing.
    /// The role it already has is accepted even when it is deactivated.
    ///
    /// # Errors
    ///
    /// In this order: `NotFound { entity: "matter_party" }`; `Conflict { key: "conflict.stale" }` when
    /// `expected_updated_at` is not the stored version; then those of [`add_party`], on the merged result. Nothing is
    /// written then. A database error.
    pub async fn party_update(
        &self,
        id: Id,
        patch: &MatterPartyPatch,
        expected_updated_at: UtcInstant,
    ) -> Result<MatterParty, CoreError> {
        let notes = &parse_notes(patch.notes.as_ref());
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    ensure_version(before.updated_at, expected_updated_at)?;
                    let stored_role = Some(before.role_id);
                    let after = merged(tx.conn(), &before, stored_role, patch, notes).await?;
                    if after == before {
                        return Err(NOTHING_TO_DO);
                    }
                    ensure_free(tx, &after).await?;
                    save(tx, &before, after).await?;
                    load(tx.conn(), id).await
                })
            })
            .await;
        or_unchanged(done, self.ctx.read(|c| Box::pin(load(c, id)))).await
    }

    /// Removes the party `id`; the others keep their positions. It is an ordinary `delete`: the `change_log` keeps what
    /// the party was until its person or company is hard-deleted.
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource: "matter_party" }` for an actor other than the app (FR-169); `NotFound`; a database
    /// error.
    pub async fn party_remove(&self, id: Id) -> Result<(), CoreError> {
        self.ctx.actor().require_app(MATTER_PARTY)?;
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let row = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    repo::delete(tx.conn(), id).await?;
                    tx.record(
                        Change::delete(MATTER_PARTY, id, row_json(&row)).rich_text(&["notes"]),
                    )
                    .await
                })
            })
            .await
    }
}

/// Writes the new party of `matter_id` that `role_id`, `patch` and its parsed `notes` describe in the caller's
/// transaction, after the others, with its `change_log` row. Returns its id.
///
/// # Errors
///
/// In this order: `NotFound { entity: "matter" }`; `Validation { field, key }` and `NotFound` for the person, the company
/// or the role (`ref_value`): see the table of `api-contract.md`; `Conflict { key: "party.duplicate" }`. Nothing is
/// written then. A database error.
pub(super) async fn add_party(
    tx: &mut WriteTx<'_>,
    matter_id: Id,
    role_id: Id,
    patch: &MatterPartyPatch,
    notes: &NotesPatch,
) -> Result<Id, CoreError> {
    ensure_matter(tx.conn(), matter_id).await?;
    let owner = given_owner(patch)?.ok_or(OWNER_REQUIRED)?;
    let position = repo::next_position(tx.conn(), matter_id).await?;
    let blank = blank_row(tx, matter_id, owner, role_id, position);
    let row = merged(tx.conn(), &blank, None, patch, notes).await?;
    ensure_free(tx, &row).await?;
    insert_party(tx, &row).await?;
    Ok(row.id)
}

/// Writes `row`, a new party, with its `change_log` row, and checks nothing: the caller has, or copies a stored party.
///
/// # Errors
///
/// A database error.
async fn insert_party(tx: &mut WriteTx<'_>, row: &MatterPartyRow) -> Result<(), CoreError> {
    repo::insert(tx.conn(), row).await?;
    tx.record(Change::create(MATTER_PARTY, row.id, row_json(row)).rich_text(&["notes"]))
        .await
}

/// Copies the parties of `source_id` to `new_id`, by position then id, each at its position, with a new id and new audit
/// columns. It is no new choice: a deactivated role and an archived person or company are kept.
///
/// # Errors
///
/// A database error.
pub(super) async fn copy_parties(
    tx: &mut WriteTx<'_>,
    source_id: Id,
    new_id: Id,
) -> Result<(), CoreError> {
    let (now, user) = (tx.now(), tx.actor().user_id);
    for detail in repo::details_of_matter(tx.conn(), source_id).await? {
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

/// The party part of the hard delete of `owner` (FR-08): nulls the diffs of every party they ever were, since who was
/// « prévenu » in which matter can name a person. They are no party any more by then: one that is left refuses the
/// delete. A party that has another owner today loses its history too.
///
/// # Errors
///
/// A database error.
pub(crate) async fn redact_matter_parties(
    tx: &mut WriteTx<'_>,
    owner: Owner,
) -> Result<(), CoreError> {
    // All read before the first diff is nulled: they are found by the ids those diffs hold.
    for id in repo::logged_ids(tx.conn(), owner).await? {
        redact_change_log(tx, MATTER_PARTY, id).await?;
    }
    Ok(())
}

/// Refuses an unknown matter.
async fn ensure_matter(conn: &mut SqliteConnection, id: Id) -> Result<(), CoreError> {
    // Not `matter::get`, which reads the summary.
    if matter::names(conn, &[id]).await?.is_empty() {
        return Err(CoreError::NotFound { entity: MATTER });
    }
    Ok(())
}

/// Refuses a person or a company that already has this role on this matter. Two equal free names are two parties.
async fn ensure_free(tx: &mut WriteTx<'_>, row: &MatterPartyRow) -> Result<(), CoreError> {
    if repo::has_duplicate(tx.conn(), row).await? {
        return Err(DUPLICATE);
    }
    Ok(())
}

/// Writes `after` over `before` (stamping `updated_at` / `updated_by`) and records the change.
async fn save(
    tx: &mut WriteTx<'_>,
    before: &MatterPartyRow,
    mut after: MatterPartyRow,
) -> Result<(), CoreError> {
    after.updated_at = tx.touch(before.updated_at);
    after.updated_by = tx.actor().user_id;
    repo::update(tx.conn(), &after).await?;
    tx.record(
        Change::update(MATTER_PARTY, after.id, row_json(before), row_json(&after))
            .rich_text(&["notes"]),
    )
    .await
}

/// The party `id` with its name and its role.
async fn load(conn: &mut SqliteConnection, id: Id) -> Result<MatterParty, CoreError> {
    repo::detail(conn, id).await?.ok_or(NOT_FOUND)?.try_into()
}

/// A new row with a new id, these values and nothing else filled in: what a creation patches.
fn blank_row(
    tx: &WriteTx<'_>,
    matter_id: Id,
    owner: PartyOwner,
    role_id: Id,
    position: i64,
) -> MatterPartyRow {
    let (now, user) = (tx.now(), tx.actor().user_id);
    MatterPartyRow {
        id: Id::new(),
        matter_id,
        owner,
        role_id,
        court: None,
        chamber: None,
        case_number: None,
        other_references: None,
        notes_json: None,
        notes_text: None,
        position,
        created_at: now,
        updated_at: now,
        created_by: user,
        updated_by: user,
    }
}
