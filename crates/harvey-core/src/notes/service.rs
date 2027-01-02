//! [`NoteService`] (spec #77).

use harvey_db::DbError;
use harvey_db::repos::note::{self as repo, NoteQuery};
use harvey_db::time::start_of_day;
use sqlx::SqliteConnection;

use super::NOTE;
use super::note::{merged, row_json};
use super::types::{Note, NoteCreate, NoteListFilter, NotePage, NotePatch, NoteRow};
use crate::contacts::shared::{
    NOTHING_TO_DO, ensure_limit, or_unchanged, parse_notes, stored_notes,
};
use crate::linked_data::finish_hard_delete;
use crate::reference::{RefList, in_tx};
use crate::richtext::RichText;
use crate::{Change, CoreError, Ctx, Id, LocalDate, UtcInstant, WriteTx, ensure_version};

const NOT_FOUND: CoreError = CoreError::NotFound { entity: NOTE };

/// The notes of clients and matters. Every mutation runs in one write transaction and records a `note` change; a call
/// that would change nothing writes nothing. Writing a note never moves the version of its client or its matter.
#[derive(Debug, Clone)]
pub struct NoteService {
    ctx: Ctx,
}

impl NoteService {
    /// The service over `ctx`.
    #[must_use]
    pub fn new(ctx: Ctx) -> Self {
        Self { ctx }
    }

    /// One page of a timeline, the latest note first. Filters add up; the notes of archived owners are in it. The dates
    /// are days of the clock's time zone.
    ///
    /// # Errors
    ///
    /// `Validation { field: "limit", key: "note.limit_invalid" }`; a database error.
    pub async fn list(&self, filter: &NoteListFilter) -> Result<NotePage, CoreError> {
        ensure_limit(filter.limit, "note.limit_invalid")?;
        let tz = self.ctx.clock().time_zone();
        let query = &NoteQuery {
            client_id: filter.client_id,
            include_matter_notes: filter.include_matter_notes,
            matter_id: filter.matter_id,
            type_ids: filter.type_ids.clone(),
            from: filter.from_date.map(|date| start_of_day(date, &tz)),
            // A last day without a next one has no end to respect.
            before: filter
                .to_date
                .and_then(next_day)
                .map(|date| start_of_day(date, &tz)),
            cursor: filter.cursor.map(Into::into),
            limit: filter.limit,
        };
        self.ctx
            .read(|c| Box::pin(async move { Ok(repo::list(c, query).await?) }))
            .await?
            .try_into()
    }

    /// The note `id`.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "note" }`; a database error.
    pub async fn get(&self, id: Id) -> Result<Note, CoreError> {
        self.ctx
            .read(|c| {
                Box::pin(async move {
                    let row = repo::get(c, id).await?.ok_or(NOT_FOUND)?;
                    complete(c, row).await
                })
            })
            .await
    }

    /// Adds a note: of the default type and dated now, unless the input says otherwise. A date in the future is accepted.
    ///
    /// # Errors
    ///
    /// `NotFound` for an unknown client, matter or type; `Validation { field, key }`: see the table of
    /// `api-contract.md`. A database error.
    pub async fn create(&self, input: NoteCreate) -> Result<Note, CoreError> {
        let patch = &NotePatch::from(input);
        let body = &parse_notes(patch.body.as_ref());
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let blank = blank_row(tx).await?;
                    let row = merged(tx.conn(), &blank, patch, body).await?;
                    repo::insert(tx.conn(), &row).await?;
                    tx.record(Change::create(NOTE, row.id, row_json(&row)).rich_text(&["body"]))
                        .await?;
                    complete(tx.conn(), row).await
                })
            })
            .await
    }

    /// Applies `patch` to the note `id` and returns the result. A patch that changes nothing writes nothing. A note whose
    /// owner was archived since can be edited, but not moved to an archived owner.
    ///
    /// # Errors
    ///
    /// `NotFound` for the note, or an unknown client, matter or type; `Conflict { key: "conflict.stale" }` when
    /// `expected_updated_at` is not the stored version; `Validation { field, key }`: see the table of
    /// `api-contract.md`. Nothing is written then. A database error.
    pub async fn update(
        &self,
        id: Id,
        patch: &NotePatch,
        expected_updated_at: UtcInstant,
    ) -> Result<Note, CoreError> {
        let body = &parse_notes(patch.body.as_ref());
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = stored(tx, id, expected_updated_at).await?;
                    let after = merged(tx.conn(), &before, patch, body).await?;
                    if after == before {
                        return Err(NOTHING_TO_DO);
                    }
                    save(tx, &before, after).await
                })
            })
            .await;
        or_unchanged(done, self.get(id)).await
    }

    /// Adds `blocks` after the body of the note `id`, which stays as it is, and returns the result: what MCP's
    /// `append_to_note` (#113) calls. An empty document writes nothing. On `conflict.stale`, read the note again and
    /// retry.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "note" }`; `Conflict { key: "conflict.stale" }` when `base_updated_at` is not the stored
    /// version; `Validation { field: "body", key: "rich_text.too_large" }` when the result would be over the limits.
    /// Nothing is written then. A database error.
    pub async fn append_body(
        &self,
        id: Id,
        blocks: &RichText,
        base_updated_at: UtcInstant,
    ) -> Result<Note, CoreError> {
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = stored(tx, id, base_updated_at).await?;
                    if blocks.is_empty() {
                        return Err(NOTHING_TO_DO);
                    }
                    let mut body = RichText::from_stored(NOTE, id, before.body_json.as_deref())?;
                    body.append(blocks).map_err(|e| e.for_field("body"))?;
                    let columns = body.to_columns();
                    let after = repo::NoteRow {
                        body_json: columns.json,
                        body_text: columns.text,
                        ..before.clone()
                    };
                    save(tx, &before, after).await
                })
            })
            .await;
        or_unchanged(done, self.get(id)).await
    }

    /// Hard-deletes the note `id` (FR-08). No `change_log` diff of it keeps a value. Nothing refers to a note, so nothing
    /// prevents it.
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource: "note" }` for an actor other than the app (FR-169); `NotFound { entity: "note" }`.
    /// A database error.
    pub async fn delete(&self, id: Id) -> Result<(), CoreError> {
        self.ctx.actor().require_app(NOTE)?;
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    repo::delete(tx.conn(), id).await.map_err(|e| match e {
                        DbError::RowNotFound => NOT_FOUND,
                        e => e.into(),
                    })?;
                    finish_hard_delete(tx, NOTE, id).await
                })
            })
            .await
    }
}

/// The day after `date`; `None` after the last one.
fn next_day(date: LocalDate) -> Option<LocalDate> {
    let next = date.as_date().tomorrow().ok()?;
    LocalDate::from_date(next).ok()
}

/// The row `id`, which must still be at the version `expected_updated_at`.
///
/// # Errors
///
/// `NotFound { entity: "note" }`; `Conflict { key: "conflict.stale" }`; a database error.
async fn stored(
    tx: &mut WriteTx<'_>,
    id: Id,
    expected_updated_at: UtcInstant,
) -> Result<repo::NoteRow, CoreError> {
    let row = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
    ensure_version(row.updated_at, expected_updated_at)?;
    Ok(row)
}

/// Writes `after` over `before` (stamping `updated_at` / `updated_by`), records the change and returns the note.
async fn save(
    tx: &mut WriteTx<'_>,
    before: &repo::NoteRow,
    mut after: repo::NoteRow,
) -> Result<Note, CoreError> {
    after.updated_at = tx.touch(before.updated_at);
    after.updated_by = tx.actor().user_id;
    repo::update(tx.conn(), &after).await?;
    tx.record(
        Change::update(NOTE, after.id, row_json(before), row_json(&after)).rich_text(&["body"]),
    )
    .await?;
    complete(tx.conn(), after).await
}

/// The note of `row`, with its type and the names of what it is attached to.
async fn complete(conn: &mut SqliteConnection, row: repo::NoteRow) -> Result<Note, CoreError> {
    let listed = repo::get_listed(conn, row.id).await?.ok_or(NOT_FOUND)?;
    let listed = NoteRow::try_from(listed)?;
    Ok(Note {
        body: stored_notes(NOTE, row.id, row.body_json.as_deref())?,
        id: listed.id,
        note_type: listed.note_type,
        client: listed.client,
        matter: listed.matter,
        occurred_at: listed.occurred_at,
        duration_s: listed.duration_s,
        title: listed.title,
        created_at: row.created_at,
        updated_at: listed.updated_at,
    })
}

/// A new row with a new id, of the default type, dated now and attached to nothing yet: what a creation patches.
///
/// # Errors
///
/// `NotFound { entity: "ref_value" }` when the list of types is not seeded; a database error.
async fn blank_row(tx: &mut WriteTx<'_>) -> Result<repo::NoteRow, CoreError> {
    let (now, user) = (tx.now(), tx.actor().user_id);
    Ok(repo::NoteRow {
        id: Id::new(),
        client_id: None,
        matter_id: None,
        type_id: in_tx::default_for(tx.conn(), RefList::NoteType).await?,
        occurred_at: now,
        duration_s: None,
        title: String::new(),
        created_at: now,
        updated_at: now,
        created_by: user,
        updated_by: user,
        body_text: None,
        body_json: None,
    })
}
