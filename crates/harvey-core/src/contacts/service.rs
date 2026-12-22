//! [`ContactService`]: persons and their contact points (spec #54).

use harvey_db::repos::contact_point::{self as point_repo, Owner};
use harvey_db::repos::person::{self as repo, PersonQuery};
use harvey_db::repos::ref_value::is_referenced;
use sqlx::SqliteConnection;

use super::person::{merged, parse_notes, row_json};
use super::types::{Person, PersonCreate, PersonListFilter, PersonPage, PersonPatch};
use super::{PERSON, delete_refused, invalid, points};
use crate::fold::{fold, phone_query};
use crate::linked_data::{LINKED_DATA, LinkedData, columns_of};
use crate::richtext::{MentionEntity, MentionTarget, redact_mentions};
use crate::settings::SortDirection;
use crate::{
    Action, Change, CoreError, Ctx, Id, Source, UtcInstant, WriteTx, ensure_version,
    redact_change_log,
};

/// The longest search, in characters.
const MAX_QUERY: usize = 200;
/// The largest page.
const MAX_LIMIT: u32 = 500;

/// Returned by a write closure that finds nothing to change: the caller turns it back into a read. Never leaves this
/// module.
const NOTHING_TO_DO: CoreError = CoreError::Conflict {
    key: "person.nothing_to_do",
};

const NOT_FOUND: CoreError = CoreError::NotFound { entity: PERSON };

const DENIED: CoreError = CoreError::PermissionDenied { resource: PERSON };

/// The conflict of a hard delete that other data prevents.
const HAS_LINKED_DATA: &str = "person.has_linked_data";

/// Persons and their contact points. Every mutation runs in one write transaction and records a `person` change, plus
/// one `contact_point` change per point it touches; a call that would change nothing writes nothing.
#[derive(Debug, Clone)]
pub struct ContactService {
    ctx: Ctx,
    links: &'static [LinkedData],
}

impl ContactService {
    /// The service over [`LINKED_DATA`].
    #[must_use]
    pub fn new(ctx: Ctx) -> Self {
        Self {
            ctx,
            links: LINKED_DATA,
        }
    }

    /// The service over another linked-data registry, for tests that add referencing columns of their own.
    #[cfg(any(test, feature = "test-util"))]
    #[must_use]
    pub fn with_links(ctx: Ctx, links: &'static [LinkedData]) -> Self {
        Self { ctx, links }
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
        let text = filter.query.as_deref().unwrap_or_default().trim();
        if text.chars().count() > MAX_QUERY {
            return Err(invalid("query", "person.too_long"));
        }
        if !(1..=MAX_LIMIT).contains(&filter.limit) {
            return Err(invalid("limit", "person.limit_invalid"));
        }
        let query = &PersonQuery {
            words: fold(text).split_whitespace().map(str::to_owned).collect(),
            phone_digits: phone_query(text),
            archived: filter.archived.into(),
            sort: filter.sort.into(),
            direction: match filter.direction {
                SortDirection::Asc => repo::Direction::Asc,
                SortDirection::Desc => repo::Direction::Desc,
            },
            offset: filter.offset,
            limit: filter.limit,
        };
        self.ctx
            .read(|c| Box::pin(async move { repo::list(c, query).await?.try_into() }))
            .await
    }

    /// The person `id`, archived or not.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "person" }`; a database error.
    pub async fn person_get(&self, id: Id) -> Result<Person, CoreError> {
        self.ctx.read(|c| Box::pin(load(c, id))).await
    }

    /// Adds a person and their contact points.
    ///
    /// # Errors
    ///
    /// `Validation { field, key }`: see the table of `api-contract.md`. `NotFound { entity: "contact_point" }` for a
    /// point with an `id`. A database error.
    pub async fn person_create(&self, input: PersonCreate) -> Result<Person, CoreError> {
        let patch = &PersonPatch::from(input);
        let notes = &parse_notes(patch);
        let today = self.ctx.clock().today();
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let blank = blank_row(tx);
                    let row = merged(&blank, patch, notes, today)?;
                    let wanted = patch.contact_points.as_deref().unwrap_or_default();
                    let points = points::plan(tx.conn(), Owner::Person(row.id), wanted).await?;
                    repo::insert(tx.conn(), &row).await?;
                    tx.record(Change::create(PERSON, row.id, row_json(&row)).rich_text(&["notes"]))
                        .await?;
                    points.apply(tx).await?;
                    load(tx.conn(), row.id).await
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
        let notes = &parse_notes(patch);
        let today = self.ctx.clock().today();
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    ensure_version(before.updated_at, expected_updated_at)?;
                    let after = merged(&before, patch, notes, today)?;
                    let points = match &patch.contact_points {
                        Some(wanted) => {
                            Some(points::plan(tx.conn(), Owner::Person(id), wanted).await?)
                        }
                        None => None,
                    }
                    .filter(|plan| !plan.is_empty());
                    if after == before && points.is_none() {
                        return Err(NOTHING_TO_DO);
                    }
                    save(tx, &before, after, Action::UPDATE).await?;
                    if let Some(points) = points {
                        points.apply(tx).await?;
                    }
                    load(tx.conn(), id).await
                })
            })
            .await;
        self.or_unchanged(id, done).await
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
    /// supprimé », and no `change_log` diff of the person or of any point they ever had keeps a value.
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource: "person" }` for an actor other than the app (FR-169); `NotFound`;
    /// `Conflict { key: "person.has_linked_data" }` when other data references the person. Nothing is changed then. A
    /// database error.
    pub async fn person_delete(&self, id: Id) -> Result<(), CoreError> {
        if self.ctx.actor().source != Source::App {
            return Err(DENIED);
        }
        let links = &columns_of(self.links, PERSON);
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    if is_referenced(tx.conn(), id, links).await? {
                        return Err(CoreError::Conflict {
                            key: HAS_LINKED_DATA,
                        });
                    }
                    let target = MentionTarget {
                        entity: MentionEntity::Person,
                        id,
                    };
                    redact_mentions(tx, target).await?;
                    points::hard_delete(tx, Owner::Person(id), HAS_LINKED_DATA).await?;
                    repo::delete(tx.conn(), id)
                        .await
                        .map_err(|e| delete_refused(e, HAS_LINKED_DATA))?;
                    redact_change_log(tx, PERSON, id).await?;
                    tx.record(Change::hard_delete(PERSON, id)).await
                })
            })
            .await
    }

    async fn set_archived(&self, id: Id, archived: bool) -> Result<Person, CoreError> {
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
                    save(tx, &before, after, action).await?;
                    load(tx.conn(), id).await
                })
            })
            .await;
        self.or_unchanged(id, done).await
    }

    /// `done`, or the stored person when the write found nothing to change.
    async fn or_unchanged(
        &self,
        id: Id,
        done: Result<Person, CoreError>,
    ) -> Result<Person, CoreError> {
        match done {
            Err(e) if e == NOTHING_TO_DO => self.person_get(id).await,
            done => done,
        }
    }
}

/// The person `id` with their points.
async fn load(conn: &mut SqliteConnection, id: Id) -> Result<Person, CoreError> {
    let row = repo::get(conn, id).await?.ok_or(NOT_FOUND)?;
    let points = point_repo::list(conn, Owner::Person(id)).await?;
    Person::from_rows(row, points)
}

/// Writes `after` over `before` (stamping `updated_at` / `updated_by`) and records the change as `action`.
async fn save(
    tx: &mut WriteTx<'_>,
    before: &repo::PersonRow,
    mut after: repo::PersonRow,
    action: Action,
) -> Result<(), CoreError> {
    after.updated_at = tx.touch(before.updated_at);
    after.updated_by = tx.actor().user_id;
    repo::update(tx.conn(), &after).await?;
    tx.record(
        Change::update(PERSON, after.id, row_json(before), row_json(&after))
            .with_action(action)
            .rich_text(&["notes"]),
    )
    .await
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
