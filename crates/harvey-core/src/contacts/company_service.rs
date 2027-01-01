//! The company part of [`ContactService`] (spec #55).

use harvey_db::repos::company::{self as repo, CompanyQuery, MIN_IDENTIFIER_DIGITS};
use harvey_db::repos::contact_point::{self as point_repo, Owner};
use sqlx::SqliteConnection;

use super::affiliation::{affiliations_of, person_names};
use super::affiliation_service::redact_affiliations;
use super::client_service::link_of;
use super::company::{merged, row_json};
use super::company_types::{Company, CompanyCreate, CompanyListFilter, CompanyPage, CompanyPatch};
use super::service::ContactService;
use super::shared::{
    NOTHING_TO_DO, NotesPatch, list_text, or_unchanged, parse_notes, search_words,
};
use super::{COMPANY, points};
use crate::fields::clean;
use crate::fold::phone_query;
use crate::identifiers::compact;
use crate::linked_data::{delete_refused, finish_hard_delete, prepare_hard_delete};
use crate::matters::{party_roles_for, redact_matter_parties};
use crate::richtext::{MentionEntity, MentionTarget};
use crate::{Action, Change, CoreError, Id, LocalDate, UtcInstant, WriteTx, ensure_version};

const NOT_FOUND: CoreError = CoreError::NotFound { entity: COMPANY };

/// The conflict of a hard delete that other data prevents.
const HAS_LINKED_DATA: &str = "company.has_linked_data";

impl ContactService {
    /// One page of companies, and how many match. Never reads the notes.
    ///
    /// Every word of the query must be in the name, in an email or, from 3 digits, in the SIREN or the SIRET, in any
    /// order, without case or accents. A query that can only be a phone number also matches the phones, and one of
    /// digits and spaces the SIREN and the SIRET as a single number.
    ///
    /// # Errors
    ///
    /// `Validation`: `query` (`company.too_long`), `limit` (`company.limit_invalid`). A database error.
    pub async fn company_list(&self, filter: &CompanyListFilter) -> Result<CompanyPage, CoreError> {
        let text = list_text(
            filter.query.as_deref(),
            filter.limit,
            "company.too_long",
            "company.limit_invalid",
        )?;
        let query = &CompanyQuery {
            words: search_words(text),
            phone_digits: phone_query(text),
            number: number_query(text),
            legal_forms: filter.legal_forms.iter().filter_map(|f| clean(f)).collect(),
            archived: filter.archived.into(),
            sort: filter.sort.into(),
            direction: filter.direction.into(),
            offset: filter.offset,
            limit: filter.limit,
        };
        let today = self.ctx.clock().today();
        self.ctx
            .read(|c| {
                Box::pin(async move {
                    let page = repo::list(c, query).await?;
                    let ids: Vec<Id> = page.rows.iter().map(|row| row.id).collect();
                    let persons = person_names(c, &ids, today).await?;
                    CompanyPage::from_rows(page, persons)
                })
            })
            .await
    }

    /// The company `id`, archived or not.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "company" }`; a database error.
    pub async fn company_get(&self, id: Id) -> Result<Company, CoreError> {
        let today = self.ctx.clock().today();
        self.ctx.read(|c| Box::pin(load(c, id, today))).await
    }

    /// Adds a company and its contact points.
    ///
    /// # Errors
    ///
    /// `Validation { field, key }`: see the table of `api-contract.md`. `NotFound { entity: "contact_point" }` for a
    /// point with an `id`. A database error.
    pub async fn company_create(&self, input: CompanyCreate) -> Result<Company, CoreError> {
        let patch = &CompanyPatch::from(input);
        let notes = &parse_notes(patch.notes.as_ref());
        let today = self.ctx.clock().today();
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let row = create_company(tx, patch, notes).await?;
                    complete(tx.conn(), row, today).await
                })
            })
            .await
    }

    /// Applies `patch` to the company `id`, archived or not, and returns the result. `patch.contact_points` is the
    /// whole wanted list. Any effective change, one of the points alone included, gives the company a new `updated_at`;
    /// a patch that changes nothing writes nothing.
    ///
    /// # Errors
    ///
    /// `NotFound` for the company or for a point that is not its own; `Conflict { key: "conflict.stale" }` when
    /// `expected_updated_at` is not the stored version; `Validation { field, key }`: see the table of
    /// `api-contract.md`. Nothing is written then. A database error.
    pub async fn company_update(
        &self,
        id: Id,
        patch: &CompanyPatch,
        expected_updated_at: UtcInstant,
    ) -> Result<Company, CoreError> {
        let notes = &parse_notes(patch.notes.as_ref());
        let today = self.ctx.clock().today();
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    ensure_version(before.updated_at, expected_updated_at)?;
                    let after = merged(&before, patch, notes)?;
                    let wanted = patch.contact_points.as_deref();
                    let points = points::plan_change(tx, Owner::Company(id), wanted).await?;
                    if after == before && points.is_none() {
                        return Err(NOTHING_TO_DO);
                    }
                    let row = save(tx, &before, after, Action::UPDATE).await?;
                    if let Some(points) = points {
                        points.apply(tx).await?;
                    }
                    complete(tx.conn(), row, today).await
                })
            })
            .await;
        or_unchanged(done, self.company_get(id)).await
    }

    /// Archives the company `id`; one already archived is returned as it is.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "company" }`; a database error.
    pub async fn company_archive(&self, id: Id) -> Result<Company, CoreError> {
        self.set_company_archived(id, true).await
    }

    /// Restores the archived company `id`; a live one is returned as it is.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "company" }`; a database error.
    pub async fn company_restore(&self, id: Id) -> Result<Company, CoreError> {
        self.set_company_archived(id, false).await
    }

    /// Hard-deletes the company `id` (FR-08): the company and its points go, mentions of it read « élément
    /// supprimé », and no `change_log` diff of the company or of any point, affiliation or party it ever had keeps a value.
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource: "company" }` for an actor other than the app (FR-169); `NotFound`;
    /// `Conflict { key: "company.has_linked_data" }` when other data references the company. Nothing is changed then. A
    /// database error.
    pub async fn company_delete(&self, id: Id) -> Result<(), CoreError> {
        self.ctx.actor().require_app(COMPANY)?;
        let links = self.links;
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    let target = MentionTarget {
                        entity: MentionEntity::Company,
                        id,
                    };
                    prepare_hard_delete(tx, target, links, HAS_LINKED_DATA).await?;
                    points::hard_delete(tx, Owner::Company(id), HAS_LINKED_DATA).await?;
                    redact_affiliations(tx, Owner::Company(id)).await?;
                    redact_matter_parties(tx, Owner::Company(id)).await?;
                    repo::delete(tx.conn(), id)
                        .await
                        .map_err(|e| delete_refused(e, HAS_LINKED_DATA))?;
                    finish_hard_delete(tx, COMPANY, id).await
                })
            })
            .await
    }

    async fn set_company_archived(&self, id: Id, archived: bool) -> Result<Company, CoreError> {
        let today = self.ctx.clock().today();
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    if before.archived_at.is_some() == archived {
                        return Err(NOTHING_TO_DO);
                    }
                    let mut after = before.clone();
                    after.archived_at = archived.then(|| tx.now());
                    let action = if archived {
                        Action::ARCHIVE
                    } else {
                        Action::RESTORE
                    };
                    let row = save(tx, &before, after, action).await?;
                    complete(tx.conn(), row, today).await
                })
            })
            .await;
        or_unchanged(done, self.company_get(id)).await
    }
}

/// Writes the new company of `patch` and its contact points in the caller's transaction, with their `change_log` rows.
///
/// # Errors
///
/// Those of [`ContactService::company_create`].
pub(super) async fn create_company(
    tx: &mut WriteTx<'_>,
    patch: &CompanyPatch,
    notes: &NotesPatch,
) -> Result<repo::CompanyRow, CoreError> {
    let blank = blank_row(tx);
    let row = merged(&blank, patch, notes)?;
    let wanted = patch.contact_points.as_deref().unwrap_or_default();
    let points = points::plan(tx, Owner::Company(row.id), wanted).await?;
    repo::insert(tx.conn(), &row).await?;
    tx.record(Change::create(COMPANY, row.id, row_json(&row)).rich_text(&["notes"]))
        .await?;
    points.apply(tx).await?;
    Ok(row)
}

/// The company `id`, as [`complete`] returns it.
async fn load(conn: &mut SqliteConnection, id: Id, today: LocalDate) -> Result<Company, CoreError> {
    let row = repo::get(conn, id).await?.ok_or(NOT_FOUND)?;
    complete(conn, row, today).await
}

/// The company of `row` with its points, its affiliations, active or not on `today`, its client record and its
/// roles in matters.
async fn complete(
    conn: &mut SqliteConnection,
    row: repo::CompanyRow,
    today: LocalDate,
) -> Result<Company, CoreError> {
    let owner = Owner::Company(row.id);
    let points = point_repo::list(conn, owner).await?;
    let affiliations = affiliations_of(conn, owner, today).await?;
    let client = link_of(conn, owner).await?;
    let matter_roles = party_roles_for(conn, owner).await?;
    Company::from_rows(row, points, affiliations, client, matter_roles)
}

/// Writes `after` over `before` (stamping `updated_at` / `updated_by`) and records the change as `action`. Returns the
/// row written.
async fn save(
    tx: &mut WriteTx<'_>,
    before: &repo::CompanyRow,
    mut after: repo::CompanyRow,
    action: Action,
) -> Result<repo::CompanyRow, CoreError> {
    after.updated_at = tx.touch(before.updated_at);
    after.updated_by = tx.actor().user_id;
    repo::update(tx.conn(), &after).await?;
    tx.record(
        Change::update(COMPANY, after.id, row_json(before), row_json(&after))
            .with_action(action)
            .rich_text(&["notes"]),
    )
    .await?;
    Ok(after)
}

/// A new row with a new id and nothing filled in: what a creation patches.
fn blank_row(tx: &WriteTx<'_>) -> repo::CompanyRow {
    let (now, user) = (tx.now(), tx.actor().user_id);
    repo::CompanyRow {
        id: Id::new(),
        name: String::new(),
        legal_form: None,
        siren: None,
        siret: None,
        vat_number: None,
        website: None,
        notes_json: None,
        notes_text: None,
        search_name: String::new(),
        archived_at: None,
        created_at: now,
        updated_at: now,
        created_by: user,
        updated_by: user,
    }
}

/// A search query read as one SIREN or SIRET, or a part of one: digits and whitespace only, with enough digits.
fn number_query(query: &str) -> Option<String> {
    compact(query).filter(|number| {
        number.len() >= MIN_IDENTIFIER_DIGITS && number.bytes().all(|b| b.is_ascii_digit())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn number_queries() {
        for (query, want) in [
            ("732 829 320", Some("732829320")),
            (" 73\u{a0}2 ", Some("732")),
            ("7 3", None),
            ("73", None),
            ("", None),
            ("732-829", None),
            ("732a", None),
            ("７３２", None),
        ] {
            assert_eq!(number_query(query).as_deref(), want, "{query:?}");
        }
    }
}
