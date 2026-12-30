//! The affiliation part of [`ContactService`] (spec #56). `affiliation` has the rules and what persons and companies
//! read.
//!
//! A link has its own version: writing one never moves the `updated_at` of the person or of the company.

use harvey_db::repos::person_company::{self as repo, Owner, PersonCompanyRow};
use harvey_db::repos::{company, person};

use super::affiliation::{ensure_no_conflict, merged, row_json};
use super::affiliation_types::{Affiliation, AffiliationCreate, AffiliationPatch};
use super::service::ContactService;
use super::shared::NOTHING_TO_DO;
use super::{COMPANY, PERSON, PERSON_COMPANY};
use crate::reference::{RefList, in_tx};
use crate::{
    Change, CoreError, Id, LocalDate, UtcInstant, WriteTx, ensure_version, redact_change_log,
};

const NOT_FOUND: CoreError = CoreError::NotFound {
    entity: PERSON_COMPANY,
};

impl ContactService {
    /// Links a person to a company, archived or not. As the primary contact, it takes the place of the company's
    /// previous one, which is written and recorded too.
    ///
    /// # Errors
    ///
    /// In this order: `NotFound` for the person, the company or the role (`ref_value`); `Validation { field, key }`:
    /// see the table of `api-contract.md`; `Conflict`: `affiliation.duplicate`, `affiliation.overlap`. Nothing is
    /// written then. A database error.
    pub async fn affiliation_create(
        &self,
        input: AffiliationCreate,
    ) -> Result<Affiliation, CoreError> {
        let AffiliationCreate {
            person_id,
            company_id,
            role_id,
            start_date,
            end_date,
            is_primary_contact,
        } = input;
        let patch = &AffiliationPatch {
            role_id: None, // set on the blank row
            start_date,
            end_date,
            is_primary_contact: Some(is_primary_contact),
        };
        let today = self.ctx.clock().today();
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let not_found = |entity| CoreError::NotFound { entity };
                    person::get(tx.conn(), person_id)
                        .await?
                        .ok_or(not_found(PERSON))?;
                    company::get(tx.conn(), company_id)
                        .await?
                        .ok_or(not_found(COMPANY))?;
                    ensure_role(tx, role_id, None).await?;
                    let blank = blank_row(tx, person_id, company_id, role_id);
                    let row = merged(&blank, patch)?;
                    ensure_free(tx, &row).await?;
                    if row.is_primary_contact {
                        clear_primary_contact(tx, company_id).await?;
                    }
                    repo::insert(tx.conn(), &row).await?;
                    tx.record(Change::create(PERSON_COMPANY, row.id, row_json(&row)))
                        .await?;
                    detail(tx, row.id, today).await
                })
            })
            .await
    }

    /// Applies `patch` to the affiliation `id` and returns the result; a patch that changes nothing writes nothing.
    /// The role it already has is accepted even when it is deactivated. The primary contact is as in
    /// [`affiliation_create`](Self::affiliation_create).
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "person_company" }`; `Conflict { key: "conflict.stale" }` when `expected_updated_at` is not
    /// the stored version; then those of [`affiliation_create`](Self::affiliation_create), on the merged result.
    /// Nothing is written then. A database error.
    pub async fn affiliation_update(
        &self,
        id: Id,
        patch: &AffiliationPatch,
        expected_updated_at: UtcInstant,
    ) -> Result<Affiliation, CoreError> {
        let today = self.ctx.clock().today();
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    ensure_version(before.updated_at, expected_updated_at)?;
                    let role_id = patch.role_id.unwrap_or(before.role_id);
                    ensure_role(tx, role_id, Some(before.role_id)).await?;
                    let after = PersonCompanyRow {
                        role_id,
                        ..merged(&before, patch)?
                    };
                    if after == before {
                        return Err(NOTHING_TO_DO);
                    }
                    ensure_free(tx, &after).await?;
                    if after.is_primary_contact && !before.is_primary_contact {
                        clear_primary_contact(tx, after.company_id).await?;
                    }
                    save(tx, &before, after).await?;
                    detail(tx, id, today).await
                })
            })
            .await;
        match done {
            Err(e) if e == NOTHING_TO_DO => self.affiliation(id, today).await,
            done => done,
        }
    }

    /// Removes the affiliation `id`. It is an ordinary `delete`: the `change_log` keeps what the link was until one of
    /// its two sides is hard-deleted.
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource: "person_company" }` for an actor other than the app (FR-169); `NotFound`; a
    /// database error.
    pub async fn affiliation_delete(&self, id: Id) -> Result<(), CoreError> {
        self.ctx.actor().require_app(PERSON_COMPANY)?;
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let row = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    repo::delete(tx.conn(), id).await?;
                    tx.record(Change::delete(PERSON_COMPANY, id, row_json(&row)))
                        .await
                })
            })
            .await
    }

    /// The stored affiliation `id`.
    async fn affiliation(&self, id: Id, today: LocalDate) -> Result<Affiliation, CoreError> {
        self.ctx
            .read(|c| {
                Box::pin(async move {
                    let row = repo::detail(c, id).await?.ok_or(NOT_FOUND)?;
                    Affiliation::from_row(row, today)
                })
            })
            .await
    }
}

/// The affiliation part of the hard delete of `owner` (FR-08): nulls the diffs of every link they ever had, since who
/// was « gérant » of which company, and when, can name a person. The links themselves are gone by then: one that is
/// left refuses the delete.
///
/// # Errors
///
/// A database error.
pub(super) async fn redact_affiliations(
    tx: &mut WriteTx<'_>,
    owner: Owner,
) -> Result<(), CoreError> {
    // All read before the first diff is nulled: they are found by the ids those diffs hold.
    for id in repo::logged_ids(tx.conn(), owner).await? {
        redact_change_log(tx, PERSON_COMPANY, id).await?;
    }
    Ok(())
}

/// Checks that `role_id` can be the role of a link that has the role `stored` today.
async fn ensure_role(
    tx: &mut WriteTx<'_>,
    role_id: Id,
    stored: Option<Id>,
) -> Result<(), CoreError> {
    in_tx::ensure_selectable(
        tx.conn(),
        role_id,
        RefList::AffiliationRole,
        "role_id",
        stored,
    )
    .await
}

/// Checks `row` against the other links of its person, company and role.
async fn ensure_free(tx: &mut WriteTx<'_>, row: &PersonCompanyRow) -> Result<(), CoreError> {
    ensure_no_conflict(row, &repo::siblings(tx.conn(), row).await?)
}

/// Takes the flag from the primary contact of `company_id`, if it has one. To call before another link gets it: the
/// unique index is checked at each statement.
async fn clear_primary_contact(tx: &mut WriteTx<'_>, company_id: Id) -> Result<(), CoreError> {
    if let Some(before) = repo::primary_contact(tx.conn(), company_id).await? {
        let after = PersonCompanyRow {
            is_primary_contact: false,
            ..before.clone()
        };
        save(tx, &before, after).await?;
    }
    Ok(())
}

/// Writes `after` over `before` (stamping `updated_at` / `updated_by`) and records the change.
async fn save(
    tx: &mut WriteTx<'_>,
    before: &PersonCompanyRow,
    mut after: PersonCompanyRow,
) -> Result<(), CoreError> {
    after.updated_at = tx.touch(before.updated_at);
    after.updated_by = tx.actor().user_id;
    repo::update(tx.conn(), &after).await?;
    tx.record(Change::update(
        PERSON_COMPANY,
        after.id,
        row_json(before),
        row_json(&after),
    ))
    .await
}

/// The affiliation `id` this transaction has just written.
async fn detail(tx: &mut WriteTx<'_>, id: Id, today: LocalDate) -> Result<Affiliation, CoreError> {
    let row = repo::detail(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
    Affiliation::from_row(row, today)
}

/// A new row with a new id, these ids and nothing else filled in.
fn blank_row(tx: &WriteTx<'_>, person_id: Id, company_id: Id, role_id: Id) -> PersonCompanyRow {
    let (now, user) = (tx.now(), tx.actor().user_id);
    PersonCompanyRow {
        id: Id::new(),
        person_id,
        company_id,
        role_id,
        start_date: None,
        end_date: None,
        is_primary_contact: false,
        created_at: now,
        updated_at: now,
        created_by: user,
        updated_by: user,
    }
}
