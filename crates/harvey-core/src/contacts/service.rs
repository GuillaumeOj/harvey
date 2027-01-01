//! [`ContactService`] and its person part (spec #54). The company part is in `company_service`, the affiliations in
//! `affiliation_service`, the client part in `client_service`.

use harvey_db::repos::contact_point::{self as point_repo, Owner};
use harvey_db::repos::person::{self as repo, PersonQuery};
use sqlx::SqliteConnection;

use super::affiliation::{affiliations_of, company_names};
use super::affiliation_service::redact_affiliations;
use super::client_service::link_of;
use super::last_activity::LAST_ACTIVITY_SOURCES;
use super::person::{merged, row_json};
use super::shared::{
    NOTHING_TO_DO, NotesPatch, list_text, or_unchanged, parse_notes, search_words,
};
use super::types::{Person, PersonCreate, PersonListFilter, PersonPage, PersonPatch};
use super::{PERSON, points};
use crate::fold::phone_query;
use crate::linked_data::{
    LINKED_DATA, LinkedData, delete_refused, finish_hard_delete, prepare_hard_delete,
};
use crate::matters::{ArchiveHooks, MATTER_ARCHIVED_HOOKS, party_roles_for, redact_matter_parties};
use crate::richtext::{MentionEntity, MentionTarget};
use crate::{Action, Change, CoreError, Ctx, Id, LocalDate, UtcInstant, WriteTx, ensure_version};

const NOT_FOUND: CoreError = CoreError::NotFound { entity: PERSON };

/// The conflict of a hard delete that other data prevents.
const HAS_LINKED_DATA: &str = "person.has_linked_data";

/// Persons, companies, their contact points, their affiliations and their client records. Every mutation runs in one
/// write transaction and records a `person`, `company`, `person_company` or `client` change, plus one `contact_point`
/// change per point it touches; a call that would change nothing writes nothing.
#[derive(Debug, Clone)]
pub struct ContactService {
    pub(super) ctx: Ctx,
    pub(super) links: &'static [LinkedData],
    pub(super) activity_sources: &'static [&'static str],
    pub(super) archive_hooks: ArchiveHooks,
}

impl ContactService {
    /// The service over [`LINKED_DATA`], [`LAST_ACTIVITY_SOURCES`] and [`MATTER_ARCHIVED_HOOKS`].
    #[must_use]
    pub fn new(ctx: Ctx) -> Self {
        Self {
            ctx,
            links: LINKED_DATA,
            activity_sources: LAST_ACTIVITY_SOURCES,
            archive_hooks: MATTER_ARCHIVED_HOOKS,
        }
    }

    /// The service over another linked-data registry, for tests that add referencing columns of their own.
    #[cfg(any(test, feature = "test-util"))]
    #[must_use]
    pub fn with_links(ctx: Ctx, links: &'static [LinkedData]) -> Self {
        Self {
            links,
            ..Self::new(ctx)
        }
    }

    /// The service over other last-activity sources, for tests: [`LAST_ACTIVITY_SOURCES`] is still empty.
    #[cfg(any(test, feature = "test-util"))]
    #[must_use]
    pub fn with_activity_sources(ctx: Ctx, activity_sources: &'static [&'static str]) -> Self {
        Self {
            activity_sources,
            ..Self::new(ctx)
        }
    }

    /// The service over other matter-archive hooks, for tests: [`MATTER_ARCHIVED_HOOKS`] is still empty.
    #[cfg(any(test, feature = "test-util"))]
    #[must_use]
    pub fn with_archive_hooks(ctx: Ctx, archive_hooks: ArchiveHooks) -> Self {
        Self {
            archive_hooks,
            ..Self::new(ctx)
        }
    }

    /// One page of persons, and how many match. Never reads the notes.
    ///
    /// Every word of the query must be in the name or in an email, in any order, without case or accents; a query that
    /// can only be a phone number also matches the phones.
    ///
    /// # Errors
    ///
    /// `Validation`: `query` (`person.too_long`), `limit` (`person.limit_invalid`). A database error.
    pub async fn person_list(&self, filter: &PersonListFilter) -> Result<PersonPage, CoreError> {
        let text = list_text(
            filter.query.as_deref(),
            filter.limit,
            "person.too_long",
            "person.limit_invalid",
        )?;
        let query = &PersonQuery {
            words: search_words(text),
            phone_digits: phone_query(text),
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
                    let companies = company_names(c, &ids, today).await?;
                    PersonPage::from_rows(page, companies)
                })
            })
            .await
    }

    /// The person `id`, archived or not.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "person" }`; a database error.
    pub async fn person_get(&self, id: Id) -> Result<Person, CoreError> {
        let today = self.ctx.clock().today();
        self.ctx.read(|c| Box::pin(load(c, id, today))).await
    }

    /// Adds a person and their contact points.
    ///
    /// # Errors
    ///
    /// `Validation { field, key }`: see the table of `api-contract.md`. `NotFound { entity: "contact_point" }` for a
    /// point with an `id`. A database error.
    pub async fn person_create(&self, input: PersonCreate) -> Result<Person, CoreError> {
        let patch = &PersonPatch::from(input);
        let notes = &parse_notes(patch.notes.as_ref());
        let today = self.ctx.clock().today();
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let row = create_person(tx, patch, notes, today).await?;
                    complete(tx.conn(), row, today).await
                })
            })
            .await
    }

    /// Applies `patch` to the person `id`, archived or not, and returns the result. `patch.contact_points` is the
    /// whole wanted list. Any effective change, one of the points alone included, gives the person a new `updated_at`;
    /// a patch that changes nothing writes nothing.
    ///
    /// # Errors
    ///
    /// `NotFound` for the person or for a point that is not theirs; `Conflict { key: "conflict.stale" }` when
    /// `expected_updated_at` is not the stored version; `Validation { field, key }`: see the table of
    /// `api-contract.md`. Nothing is written then. A database error.
    pub async fn person_update(
        &self,
        id: Id,
        patch: &PersonPatch,
        expected_updated_at: UtcInstant,
    ) -> Result<Person, CoreError> {
        let notes = &parse_notes(patch.notes.as_ref());
        let today = self.ctx.clock().today();
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    ensure_version(before.updated_at, expected_updated_at)?;
                    let after = merged(&before, patch, notes, today)?;
                    let wanted = patch.contact_points.as_deref();
                    let points = points::plan_change(tx, Owner::Person(id), wanted).await?;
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
        or_unchanged(done, self.person_get(id)).await
    }

    /// Archives the person `id`; one already archived is returned as it is.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "person" }`; a database error.
    pub async fn person_archive(&self, id: Id) -> Result<Person, CoreError> {
        self.set_archived(id, true).await
    }

    /// Restores the archived person `id`; a live one is returned as it is.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "person" }`; a database error.
    pub async fn person_restore(&self, id: Id) -> Result<Person, CoreError> {
        self.set_archived(id, false).await
    }

    /// Hard-deletes the person `id` (FR-08): the person and their points go, mentions of them read « élément
    /// supprimé », and no `change_log` diff of the person or of any point, affiliation or party they ever had keeps a value.
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource: "person" }` for an actor other than the app (FR-169); `NotFound`;
    /// `Conflict { key: "person.has_linked_data" }` when other data references the person. Nothing is changed then. A
    /// database error.
    pub async fn person_delete(&self, id: Id) -> Result<(), CoreError> {
        self.ctx.actor().require_app(PERSON)?;
        let links = self.links;
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    let target = MentionTarget {
                        entity: MentionEntity::Person,
                        id,
                    };
                    prepare_hard_delete(tx, target, links, HAS_LINKED_DATA).await?;
                    points::hard_delete(tx, Owner::Person(id), HAS_LINKED_DATA).await?;
                    redact_affiliations(tx, Owner::Person(id)).await?;
                    redact_matter_parties(tx, Owner::Person(id)).await?;
                    repo::delete(tx.conn(), id)
                        .await
                        .map_err(|e| delete_refused(e, HAS_LINKED_DATA))?;
                    finish_hard_delete(tx, PERSON, id).await
                })
            })
            .await
    }

    async fn set_archived(&self, id: Id, archived: bool) -> Result<Person, CoreError> {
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
        or_unchanged(done, self.person_get(id)).await
    }
}

/// Writes the new person of `patch` and their contact points in the caller's transaction, with their `change_log` rows.
///
/// # Errors
///
/// Those of [`ContactService::person_create`].
pub(super) async fn create_person(
    tx: &mut WriteTx<'_>,
    patch: &PersonPatch,
    notes: &NotesPatch,
    today: LocalDate,
) -> Result<repo::PersonRow, CoreError> {
    let blank = blank_row(tx);
    let row = merged(&blank, patch, notes, today)?;
    let wanted = patch.contact_points.as_deref().unwrap_or_default();
    let points = points::plan(tx, Owner::Person(row.id), wanted).await?;
    repo::insert(tx.conn(), &row).await?;
    tx.record(Change::create(PERSON, row.id, row_json(&row)).rich_text(&["notes"]))
        .await?;
    points.apply(tx).await?;
    Ok(row)
}

/// The person `id`, as [`complete`] returns it.
async fn load(conn: &mut SqliteConnection, id: Id, today: LocalDate) -> Result<Person, CoreError> {
    let row = repo::get(conn, id).await?.ok_or(NOT_FOUND)?;
    complete(conn, row, today).await
}

/// The person of `row` with their points, their affiliations, active or not on `today`, their client record and
/// their roles in matters.
async fn complete(
    conn: &mut SqliteConnection,
    row: repo::PersonRow,
    today: LocalDate,
) -> Result<Person, CoreError> {
    let owner = Owner::Person(row.id);
    let points = point_repo::list(conn, owner).await?;
    let affiliations = affiliations_of(conn, owner, today).await?;
    let client = link_of(conn, owner).await?;
    let matter_roles = party_roles_for(conn, owner).await?;
    Person::from_rows(row, points, affiliations, client, matter_roles)
}

/// Writes `after` over `before` (stamping `updated_at` / `updated_by`) and records the change as `action`. Returns the
/// row written.
async fn save(
    tx: &mut WriteTx<'_>,
    before: &repo::PersonRow,
    mut after: repo::PersonRow,
    action: Action,
) -> Result<repo::PersonRow, CoreError> {
    after.updated_at = tx.touch(before.updated_at);
    after.updated_by = tx.actor().user_id;
    repo::update(tx.conn(), &after).await?;
    tx.record(
        Change::update(PERSON, after.id, row_json(before), row_json(&after))
            .with_action(action)
            .rich_text(&["notes"]),
    )
    .await?;
    Ok(after)
}

/// A new row with a new id and nothing filled in: what a creation patches.
fn blank_row(tx: &WriteTx<'_>) -> repo::PersonRow {
    let (now, user) = (tx.now(), tx.actor().user_id);
    repo::PersonRow {
        id: Id::new(),
        civility: None,
        first_name: None,
        last_name: String::new(),
        birth_date: None,
        birth_place: None,
        nationality: None,
        profession: None,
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
