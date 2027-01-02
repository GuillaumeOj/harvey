//! [`MatterService`] (spec #70). Its party part is in `party_service`.

use std::time::Duration;

use harvey_db::DbError;
use harvey_db::repos::matter::{self as repo, MatterQuery};
use harvey_db::repos::{client as client_repo, quick_matter, ref_value};
use sqlx::SqliteConnection;

use super::archive::{ArchiveHooks, MATTER_ARCHIVED_HOOKS, archive, restore};
use super::duplicate::{DuplicatedHooks, MATTER_DUPLICATED_HOOKS};
use super::matter::{merged, row_json, search_title};
use super::types::{Matter, MatterClient, MatterCreate, MatterListFilter, MatterPage, MatterPatch};
use super::{AreaTag, MATTER};
use crate::contacts::shared::{
    NOTHING_TO_DO, NotesPatch, contact_name, list_text, or_unchanged, parse_notes, search_words,
    stored_notes,
};
use crate::contacts::{CLIENT, ClientStage, kind_and_id};
use crate::fields::invalid;
use crate::numbering::{
    AllocateCtx, NumberingPreview, NumberingTarget, allocate, creation_date, preview_active,
};
use crate::reference::{self, MatterSemantic, in_tx};
use crate::{
    Action, Change, Clock, CoreError, Ctx, Id, LocalDate, UtcInstant, WriteTx, ensure_version,
};

pub(super) const NOT_FOUND: CoreError = CoreError::NotFound { entity: MATTER };

/// How long a read waits for its opening to be recorded. A write waits for the lock far longer, and the page with it.
const RECORDING_LIMIT: Duration = Duration::from_secs(1);

/// The matters, their parties and the pinned and recent ones. Every mutation runs in one write transaction and records a
/// change of each row it writes; a call that would change nothing writes nothing. A matter has no hard delete.
#[derive(Debug, Clone)]
pub struct MatterService {
    pub(super) ctx: Ctx,
    hooks: ArchiveHooks,
    pub(super) duplicated_hooks: DuplicatedHooks,
}

impl MatterService {
    /// The service over [`MATTER_ARCHIVED_HOOKS`] and [`MATTER_DUPLICATED_HOOKS`].
    #[must_use]
    pub fn new(ctx: Ctx) -> Self {
        Self {
            ctx,
            hooks: MATTER_ARCHIVED_HOOKS,
            duplicated_hooks: MATTER_DUPLICATED_HOOKS,
        }
    }

    /// The service over other archive hooks, for tests.
    #[cfg(any(test, feature = "test-util"))]
    #[must_use]
    pub fn with_archive_hooks(ctx: Ctx, hooks: ArchiveHooks) -> Self {
        Self {
            hooks,
            ..Self::new(ctx)
        }
    }

    /// The service over other duplication hooks, for tests: [`MATTER_DUPLICATED_HOOKS`] is still empty.
    #[cfg(any(test, feature = "test-util"))]
    #[must_use]
    pub fn with_duplicated_hooks(ctx: Ctx, duplicated_hooks: DuplicatedHooks) -> Self {
        Self {
            duplicated_hooks,
            ..Self::new(ctx)
        }
    }

    /// One page of matters, and how many match. Filters of different kinds add up.
    ///
    /// Every word of the query must be in the title or the reference, in any order, without case or accents.
    ///
    /// # Errors
    ///
    /// `Validation`: `query` (`matter.too_long`), `limit` (`matter.limit_invalid`). A database error.
    pub async fn list(&self, filter: &MatterListFilter) -> Result<MatterPage, CoreError> {
        let text = list_text(
            filter.query.as_deref(),
            filter.limit,
            "matter.too_long",
            "matter.limit_invalid",
        )?;
        let query = &MatterQuery {
            client_id: filter.client_id,
            words: search_words(text),
            status_ids: filter.status_ids.clone(),
            semantics: filter
                .semantics
                .iter()
                .map(|semantic| semantic.as_str().to_owned())
                .collect(),
            practice_area_ids: filter.practice_area_ids.clone(),
            archived: filter.archived.into(),
            sort: filter.sort.into(),
            direction: filter.direction.into(),
            offset: filter.offset,
            limit: filter.limit,
        };
        let page = self
            .ctx
            .read(|c| Box::pin(async move { Ok(repo::list(c, query).await?) }))
            .await?;
        Ok(MatterPage {
            rows: page
                .rows
                .into_iter()
                .map(TryInto::try_into)
                .collect::<Result<_, CoreError>>()?,
            total: u32::try_from(page.total).map_err(|_| CoreError::Internal)?,
        })
    }

    /// The matter `id`, archived or not. With `record_recent`, a live one is then recorded as opened now, in a write of
    /// its own: when that fails, or takes more than a second, a warning is logged and the matter is returned
    /// all the same.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "matter" }`; a database error of the read.
    pub async fn get(&self, id: Id, record_recent: bool) -> Result<Matter, CoreError> {
        let matter = self
            .ctx
            .read(|c| {
                Box::pin(async move {
                    let row = repo::get(c, id).await?.ok_or(NOT_FOUND)?;
                    complete(c, row).await
                })
            })
            .await?;
        if record_recent && matter.archived_at.is_none() {
            let recording = self.touch_recent(id, self.ctx.clock().now());
            // Given up, it is rolled back.
            let failure = match tokio::time::timeout(RECORDING_LIMIT, recording).await {
                Ok(done) => done.err().map(|error| error.kind()),
                Err(_) => Some("timeout"),
            };
            if let Some(kind) = failure {
                tracing::warn!(kind, "matter opening not recorded");
            }
        }
        Ok(matter)
    }

    /// Adds a matter: [`create_matter`] in its own transaction.
    ///
    /// # Errors
    ///
    /// Those of [`create_matter`].
    pub async fn create(&self, input: MatterCreate) -> Result<Matter, CoreError> {
        let client_id = input.client_id;
        let patch = &MatterPatch::from(input);
        let summary = &parse_notes(patch.summary.as_ref());
        let clock = self.ctx.clock().as_ref();
        self.ctx
            .write(|tx| {
                Box::pin(async move {
                    let row = create_matter(tx, clock, client_id, patch, summary, false).await?;
                    complete(tx.conn(), row).await
                })
            })
            .await
    }

    /// Applies `patch` to the matter `id`, archived or not, and returns the result. A patch that changes nothing writes
    /// nothing. Nothing but the patch ever changes the reference.
    ///
    /// # Errors
    ///
    /// `NotFound` for the matter or an unknown list value; `Conflict`: `conflict.stale` when `expected_updated_at` is not
    /// the stored version, `matter.reference_taken`; `Validation { field, key }`: see the table of `api-contract.md`.
    /// Nothing is written then. A database error.
    pub async fn update(
        &self,
        id: Id,
        patch: &MatterPatch,
        expected_updated_at: UtcInstant,
    ) -> Result<Matter, CoreError> {
        let summary = &parse_notes(patch.summary.as_ref());
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    ensure_version(before.updated_at, expected_updated_at)?;
                    let now = tx.now();
                    let after = merged(tx.conn(), &before, patch, summary, now).await?;
                    if after == before {
                        return Err(NOTHING_TO_DO);
                    }
                    let row = save(tx, &before, after, Action::UPDATE).await?;
                    complete(tx.conn(), row).await
                })
            })
            .await;
        or_unchanged(done, self.get(id, false)).await
    }

    /// Archives the matter `id` and runs the archive hooks; one already archived is returned as it is.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "matter" }`; the error of a hook, and then nothing is archived; a database error.
    pub async fn archive(&self, id: Id) -> Result<Matter, CoreError> {
        let hooks = self.hooks;
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    let row = archive(tx, &before, hooks).await?;
                    complete(tx.conn(), row).await
                })
            })
            .await;
        or_unchanged(done, self.get(id, false)).await
    }

    /// Restores the archived matter `id`, whether its client is archived or not; a live one is returned as it is.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "matter" }`; a database error.
    pub async fn restore(&self, id: Id) -> Result<Matter, CoreError> {
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let before = repo::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    let row = restore(tx, &before).await?;
                    complete(tx.conn(), row).await
                })
            })
            .await;
        or_unchanged(done, self.get(id, false)).await
    }

    /// The reference a matter created now for this client and this practice area would get, or what it lacks. It only
    /// reads, so another creation can take it first.
    ///
    /// # Errors
    ///
    /// `NotFound`: `client`, `ref_value`, or `numbering_scheme` without an active scheme.
    /// `Validation { practice_area_id, ref.wrong_list }` for a value of another list. A database error.
    pub async fn reference_preview(
        &self,
        client_id: Option<Id>,
        practice_area_id: Option<Id>,
    ) -> Result<NumberingPreview, CoreError> {
        let today = self.ctx.clock().today();
        self.ctx
            .read(|c| {
                Box::pin(async move {
                    let short_code = match client_id {
                        Some(id) => client(c, id).await?.short_code,
                        None => None,
                    };
                    let input = AllocateCtx {
                        local_date: today,
                        practice_area_id,
                        client_short_code: short_code.as_deref(),
                    };
                    preview_active(c, NumberingTarget::Matter, &input).await
                })
            })
            .await
    }
}

/// Writes the new matter of `client_id` that `patch` and its parsed `summary` describe in the caller's transaction,
/// with its `change_log` row: open unless a closed status is given, opened today unless a date is, and with the next
/// reference unless one is. A reference given by hand never moves the counter. `mcp_excluded` is written with the row.
///
/// # Errors
///
/// `NotFound` for an unknown client or list value; `Validation { field, key }`: see the table of `api-contract.md`;
/// `Conflict { key: "matter.reference_taken" }`. No number is lost once the caller's transaction rolls back. A database
/// error.
pub(super) async fn create_matter(
    tx: &mut WriteTx<'_>,
    clock: &dyn Clock,
    client_id: Id,
    patch: &MatterPatch,
    summary: &NotesPatch,
    mcp_excluded: bool,
) -> Result<repo::MatterRow, CoreError> {
    let (today, now) = (creation_date(tx, clock), tx.now());
    let client = client(tx.conn(), client_id).await?;
    if client.archived_at.is_some() {
        return Err(invalid("client_id", "matter.client_archived"));
    }
    let blank = blank_row(tx, client.id, today).await?;
    let mut row = merged(tx.conn(), &blank, patch, summary, now).await?;
    row.mcp_excluded = mcp_excluded;
    if patch.reference.is_none() {
        let ctx = AllocateCtx {
            local_date: today,
            practice_area_id: row.practice_area_id,
            client_short_code: client.short_code.as_deref(),
        };
        row.reference = allocate(tx, NumberingTarget::Matter, &ctx).await?;
        row.search_title = search_title(&row);
    }
    repo::insert(tx.conn(), &row).await.map_err(write_refused)?;
    tx.record(Change::create(MATTER, row.id, row_json(&row)).rich_text(&["summary"]))
        .await?;
    Ok(row)
}

/// The stored client `id`.
///
/// # Errors
///
/// `NotFound { entity: "client" }`; a database error.
pub(super) async fn client(
    conn: &mut SqliteConnection,
    id: Id,
) -> Result<client_repo::ClientRow, CoreError> {
    client_repo::get(conn, id)
        .await?
        .ok_or(CoreError::NotFound { entity: CLIENT })
}

/// The matter of `row` with its client, its list values and its pin.
pub(super) async fn complete(
    conn: &mut SqliteConnection,
    row: repo::MatterRow,
) -> Result<Matter, CoreError> {
    let client = client(conn, row.client_id).await?;
    let practice_area = match row.practice_area_id {
        Some(id) => Some(area_tag(conn, id).await?),
        None => None,
    };
    Ok(Matter {
        id: row.id,
        client: MatterClient {
            id: client.id,
            stage: ClientStage::parse(&client.stage)?,
            kind: kind_and_id(client.owner).0,
            display_name: contact_name(conn, client.owner).await?,
            archived_at: client.archived_at,
        },
        status: in_tx::tag_of(conn, row.status_id).await?,
        practice_area,
        summary: stored_notes(MATTER, row.id, row.summary_json.as_deref())?,
        reference: row.reference,
        title: row.title,
        opened_date: row.opened_date,
        closed_at: row.closed_at,
        mcp_excluded: row.mcp_excluded,
        pinned: row.archived_at.is_none() && quick_matter::is_pinned(conn, row.id).await?,
        archived_at: row.archived_at,
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

/// The practice area `id` as a matter shows it.
async fn area_tag(conn: &mut SqliteConnection, id: Id) -> Result<AreaTag, CoreError> {
    let row = ref_value::get(conn, id)
        .await?
        .ok_or(reference::NOT_FOUND)?;
    repo::AreaTagRow::from(row).try_into()
}

/// Writes `after` over `before` (stamping `updated_at` / `updated_by`) and records the change as `action`. Returns the
/// row written.
///
/// # Errors
///
/// `Conflict { key: "matter.reference_taken" }`; a database error.
pub(super) async fn save(
    tx: &mut WriteTx<'_>,
    before: &repo::MatterRow,
    mut after: repo::MatterRow,
    action: Action,
) -> Result<repo::MatterRow, CoreError> {
    after.updated_at = tx.touch(before.updated_at);
    after.updated_by = tx.actor().user_id;
    repo::update(tx.conn(), &after)
        .await
        .map_err(write_refused)?;
    tx.record(
        Change::update(MATTER, after.id, row_json(before), row_json(&after))
            .with_action(action)
            .rich_text(&["summary"]),
    )
    .await?;
    Ok(after)
}

/// The error of a refused `INSERT` or `UPDATE`: the unique index has a key of its own. It counts archived matters.
fn write_refused(error: DbError) -> CoreError {
    match CoreError::from(error) {
        CoreError::Conflict {
            key: "conflict.unique.matter.reference",
        } => CoreError::Conflict {
            key: "matter.reference_taken",
        },
        error => error,
    }
}

/// A new row of `client_id` with a new id, an open status, opened on `today`, and no title or reference yet: what a
/// creation patches.
///
/// # Errors
///
/// `NotFound { entity: "ref_value" }` when the status list is not seeded; a database error.
async fn blank_row(
    tx: &mut WriteTx<'_>,
    client_id: Id,
    today: LocalDate,
) -> Result<repo::MatterRow, CoreError> {
    let (now, user) = (tx.now(), tx.actor().user_id);
    let status_id = in_tx::default_with_semantic(tx.conn(), MatterSemantic::Open).await?;
    Ok(repo::MatterRow {
        id: Id::new(),
        reference: String::new(),
        client_id,
        title: String::new(),
        search_title: String::new(),
        practice_area_id: None,
        status_id,
        opened_date: today,
        closed_at: None,
        summary_json: None,
        summary_text: None,
        mcp_excluded: false,
        archived_at: None,
        created_at: now,
        updated_at: now,
        created_by: user,
        updated_by: user,
    })
}
