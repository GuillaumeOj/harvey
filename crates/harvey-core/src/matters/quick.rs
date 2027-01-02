//! The pinned and the recent matters (#74): what the dashboard, the timer, the menu bar and the widget offer first.
//!
//! Neither table ever holds an archived matter: the writes check it and [`QuickAccessHook`] keeps it. None of these
//! writes moves the `updated_at` of the matter. A call that would change nothing writes nothing.

use harvey_db::repos::matter;
use harvey_db::repos::quick_matter::{
    self as repo, PinnedMatterRow, QuickMatterRow, RecentMatterRow,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use specta::Type;
use sqlx::SqliteConnection;

use super::archive::{HookFuture, MatterArchivedHook};
use super::service::{MatterService, NOT_FOUND, complete};
use super::{Matter, PINNED_MATTER, RECENT_MATTER};
use crate::contacts::shared::{NOTHING_TO_DO, display_name, or_unchanged};
use crate::fields::invalid;
use crate::{Action, Change, CoreError, Id, UtcInstant, WriteTx, redacted_debug};

/// How many recent matters are kept.
const MAX_RECENT: usize = 20;
/// An opening or a timer start.
const TOUCH: Action = Action::custom("touch");

/// What a list of matters shows outside the main window (FR-84).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DisplayPrivacy {
    /// The reference, the title and the client.
    Full,
    /// The reference only.
    ReferenceOnly,
}

impl DisplayPrivacy {
    /// The privacy that the setting `display.reference_only` asks for.
    #[must_use]
    pub const fn from_reference_only(on: bool) -> Self {
        if on { Self::ReferenceOnly } else { Self::Full }
    }
}

/// A pinned or a recent matter. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct QuickMatter {
    /// The id of the matter.
    pub matter_id: Id,
    /// Its reference.
    pub reference: String,
    /// `None` with [`DisplayPrivacy::ReferenceOnly`] only.
    pub title: Option<String>,
    /// « Prénom Nom », or the company name. `None` with [`DisplayPrivacy::ReferenceOnly`] only.
    pub client_name: Option<String>,
    /// Pinned, whether it is recent too or not.
    pub pinned: bool,
    /// `None` for a pinned matter that was never opened, or that is no longer among the recent ones.
    pub last_used_at: Option<UtcInstant>,
}

redacted_debug!(QuickMatter, matter_id);

impl QuickMatter {
    fn new(row: QuickMatterRow, privacy: DisplayPrivacy) -> Self {
        let (title, client_name) = match privacy {
            DisplayPrivacy::Full => {
                let name = display_name(row.client_first_name.as_deref(), &row.client_name);
                (Some(row.title), Some(name))
            }
            DisplayPrivacy::ReferenceOnly => (None, None),
        };
        Self {
            matter_id: row.matter_id,
            reference: row.reference,
            title,
            client_name,
            pinned: row.pinned,
            last_used_at: row.last_used_at,
        }
    }
}

impl MatterService {
    /// Pins the matter `id`, after the other pins; one already pinned stays where it is.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "matter" }`; `Validation { field: "matter_id", key: "matter.archived" }`; a database error.
    pub async fn pin(&self, id: Id) -> Result<Matter, CoreError> {
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let row = matter::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    if row.archived_at.is_some() {
                        return Err(invalid("matter_id", "matter.archived"));
                    }
                    let pins = repo::pins(tx.conn()).await?;
                    if pins.iter().any(|pin| pin.matter_id == id) {
                        return Err(NOTHING_TO_DO);
                    }
                    let (now, user) = (tx.now(), tx.actor().user_id);
                    let pin = PinnedMatterRow {
                        matter_id: id,
                        position: pins.last().map_or(0, |last| last.position + 1),
                        created_at: now,
                        updated_at: now,
                        created_by: user,
                        updated_by: user,
                    };
                    repo::insert_pin(tx.conn(), &pin).await?;
                    tx.record(Change::create(PINNED_MATTER, id, pin_json(&pin)))
                        .await?;
                    complete(tx.conn(), row).await
                })
            })
            .await;
        or_unchanged(done, self.get(id, false)).await
    }

    /// Unpins the matter `id` and closes the gap it leaves; one that is not pinned is returned as it is.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "matter" }`; a database error.
    pub async fn unpin(&self, id: Id) -> Result<Matter, CoreError> {
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let row = matter::get(tx.conn(), id).await?.ok_or(NOT_FOUND)?;
                    if !remove_pin(tx, id).await? {
                        return Err(NOTHING_TO_DO);
                    }
                    complete(tx.conn(), row).await
                })
            })
            .await;
        or_unchanged(done, self.get(id, false)).await
    }

    /// Puts the pins in the order of `ids`, which holds every pinned matter exactly once.
    ///
    /// # Errors
    ///
    /// `Validation { field: "ids", key: "matter.pins_mismatch" }` when an id is missing, repeated or not pinned; a
    /// database error.
    pub async fn reorder_pins(&self, ids: &[Id]) -> Result<(), CoreError> {
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    let pins = repo::pins(tx.conn()).await?;
                    let pins = in_order(&pins, ids)
                        .ok_or_else(|| invalid("ids", "matter.pins_mismatch"))?;
                    if renumber(tx, pins).await? {
                        Ok(())
                    } else {
                        Err(NOTHING_TO_DO)
                    }
                })
            })
            .await;
        or_unchanged(done, async { Ok(()) }).await
    }

    /// Records that the matter `id` was used at `at`: [`touch_recent`] in its own transaction.
    ///
    /// # Errors
    ///
    /// Those of [`touch_recent`].
    pub async fn touch_recent(&self, id: Id, at: UtcInstant) -> Result<(), CoreError> {
        let done = self
            .ctx
            .write(|tx| {
                Box::pin(async move {
                    if touch_recent(tx, id, at).await? {
                        Ok(())
                    } else {
                        Err(NOTHING_TO_DO)
                    }
                })
            })
            .await;
        or_unchanged(done, async { Ok(()) }).await
    }

    /// The pinned matters in their order, then the recent ones that are not pinned, the latest used first: `limit` in
    /// all. A closed matter is there, an archived one is not.
    ///
    /// # Errors
    ///
    /// A database error.
    pub async fn quick_matters(
        &self,
        limit: u32,
        privacy: DisplayPrivacy,
    ) -> Result<Vec<QuickMatter>, CoreError> {
        self.ctx
            .read(|c| Box::pin(quick_matters(c, limit, privacy)))
            .await
    }
}

/// [`MatterService::quick_matters`] in the caller's transaction: one query.
///
/// # Errors
///
/// A database error.
pub(crate) async fn quick_matters(
    conn: &mut SqliteConnection,
    limit: u32,
    privacy: DisplayPrivacy,
) -> Result<Vec<QuickMatter>, CoreError> {
    let rows = repo::list(conn, limit).await?;
    Ok(rows
        .into_iter()
        .map(|row| QuickMatter::new(row, privacy))
        .collect())
}

/// Records in the caller's transaction that the matter `id` was used at `at`, and drops what is beyond the
/// [`MAX_RECENT`] latest. Returns whether it wrote: not for an archived matter, nor for an instant that is not later than
/// the stored one or that is older than all those of a full list. `timer_start` (#84) calls it too.
///
/// # Errors
///
/// `NotFound { entity: "matter" }`; a database error.
pub(crate) async fn touch_recent(
    tx: &mut WriteTx<'_>,
    id: Id,
    at: UtcInstant,
) -> Result<bool, CoreError> {
    // Not `matter::get`, which reads the summary.
    let found = matter::names(tx.conn(), &[id]).await?;
    if found.first().ok_or(NOT_FOUND)?.archived_at.is_some() {
        return Ok(false);
    }
    let mut recents = repo::recents(tx.conn()).await?;
    let stored = recents
        .iter()
        .position(|recent| recent.matter_id == id)
        .map(|index| recents.remove(index));
    if stored.as_ref().is_some_and(|row| row.last_used_at >= at) {
        return Ok(false);
    }
    // In the order of `repo::recents`.
    let index = recents.partition_point(|row| (row.last_used_at, row.matter_id) > (at, id));
    if index >= MAX_RECENT {
        return Ok(false);
    }

    let (now, user) = (tx.now(), tx.actor().user_id);
    let (row, change) = match stored {
        Some(before) => {
            let row = RecentMatterRow {
                last_used_at: at,
                updated_at: tx.touch(before.updated_at),
                updated_by: user,
                ..before.clone()
            };
            let (before, after) = (recent_json(&before), recent_json(&row));
            (row, Change::update(RECENT_MATTER, id, before, after))
        }
        None => {
            let row = RecentMatterRow {
                matter_id: id,
                last_used_at: at,
                created_at: now,
                updated_at: now,
                created_by: user,
                updated_by: user,
            };
            let after = recent_json(&row);
            (row, Change::create(RECENT_MATTER, id, after))
        }
    };
    repo::upsert_recent(tx.conn(), &row).await?;
    tx.record(change.with_action(TOUCH)).await?;
    for dropped in recents.iter().skip(MAX_RECENT - 1) {
        remove_recent(tx, dropped).await?;
    }
    Ok(true)
}

/// Unpins an archived matter and takes it out of the recent ones.
#[derive(Debug)]
pub(super) struct QuickAccessHook;

impl MatterArchivedHook for QuickAccessHook {
    fn on_archived<'a>(&'a self, tx: &'a mut WriteTx<'_>, matter_id: Id) -> HookFuture<'a> {
        Box::pin(async move {
            remove_pin(tx, matter_id).await?;
            let recents = repo::recents(tx.conn()).await?;
            if let Some(recent) = recents.iter().find(|recent| recent.matter_id == matter_id) {
                remove_recent(tx, recent).await?;
            }
            Ok(())
        })
    }
}

/// Deletes the pin of the matter `id` and renumbers the others from 0. Returns whether there was one.
async fn remove_pin(tx: &mut WriteTx<'_>, id: Id) -> Result<bool, CoreError> {
    let mut pins = repo::pins(tx.conn()).await?;
    let Some(index) = pins.iter().position(|pin| pin.matter_id == id) else {
        return Ok(false);
    };
    let pin = pins.remove(index);
    repo::delete_pin(tx.conn(), id).await?;
    tx.record(Change::delete(PINNED_MATTER, id, pin_json(&pin)))
        .await?;
    renumber(tx, pins).await?;
    Ok(true)
}

/// Gives each pin its index in `pins` as its position. Returns whether one of them moved.
async fn renumber(tx: &mut WriteTx<'_>, pins: Vec<PinnedMatterRow>) -> Result<bool, CoreError> {
    let mut moved = false;
    for (before, position) in pins.into_iter().zip(0..) {
        if before.position == position {
            continue;
        }
        let after = PinnedMatterRow {
            position,
            updated_at: tx.touch(before.updated_at),
            updated_by: tx.actor().user_id,
            ..before.clone()
        };
        repo::update_pin(tx.conn(), &after).await?;
        tx.record(Change::update(
            PINNED_MATTER,
            after.matter_id,
            pin_json(&before),
            pin_json(&after),
        ))
        .await?;
        moved = true;
    }
    Ok(moved)
}

/// `pins` in the order of `ids`; `None` unless `ids` holds each of them exactly once.
fn in_order(pins: &[PinnedMatterRow], ids: &[Id]) -> Option<Vec<PinnedMatterRow>> {
    // Of one length, and every pin is in `ids`: no id is left for a repeated or a foreign one.
    if ids.len() != pins.len() || !pins.iter().all(|pin| ids.contains(&pin.matter_id)) {
        return None;
    }
    ids.iter()
        .map(|id| pins.iter().find(|pin| pin.matter_id == *id).cloned())
        .collect()
}

/// Takes `recent` out of the recent matters.
async fn remove_recent(tx: &mut WriteTx<'_>, recent: &RecentMatterRow) -> Result<(), CoreError> {
    repo::delete_recent(tx.conn(), recent.matter_id).await?;
    tx.record(Change::delete(
        RECENT_MATTER,
        recent.matter_id,
        recent_json(recent),
    ))
    .await
}

/// A pin as a `change_log` side: every column.
fn pin_json(row: &PinnedMatterRow) -> Value {
    json!({
        "matter_id": row.matter_id.to_string(),
        "position": row.position,
        "created_at": row.created_at.to_string(),
        "updated_at": row.updated_at.to_string(),
        "created_by": row.created_by.to_string(),
        "updated_by": row.updated_by.to_string(),
    })
}

/// A recent matter as a `change_log` side: every column.
fn recent_json(row: &RecentMatterRow) -> Value {
    json!({
        "matter_id": row.matter_id.to_string(),
        "last_used_at": row.last_used_at.to_string(),
        "created_at": row.created_at.to_string(),
        "updated_at": row.updated_at.to_string(),
        "created_by": row.created_by.to_string(),
        "updated_by": row.updated_by.to_string(),
    })
}
