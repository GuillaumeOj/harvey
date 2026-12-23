//! Mentions (#51, FR-42, FR-08): extracting the entities a document points at, resolving them to their current
//! label, and redacting them when the entity is hard-deleted.
//!
//! Each entity type has one [`MentionSource`], registered in a [`MentionRegistry`] (persons since #54; companies with
//! #55 and matters with #70). The registry groups a call's targets per entity and reads each source once. Nothing here
//! logs, and no `Debug` prints a label or an id (NFR-02).

use std::collections::{HashMap, HashSet};
use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use specta::Type;

use super::model::{Block, BlockKind, Document, InlineContent, MentionEntity};
use super::{RichText, text};
use crate::{CoreError, Ctx, Id};

/// The most targets one [`MentionResolver::resolve`] call accepts.
pub const MAX_RESOLVE_TARGETS: usize = 1_000;
/// The label a hard-deleted entity's mentions keep (FR-08).
pub const DELETED_MENTION_LABEL: &str = "élément supprimé";

/// The boxed future of the mention traits.
pub type MentionFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// The entity a mention points at.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
pub struct MentionTarget {
    /// The entity type.
    pub entity: MentionEntity,
    /// The entity id.
    pub id: Id,
}

impl fmt::Debug for MentionTarget {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MentionTarget")
            .field("entity", &self.entity)
            .finish_non_exhaustive()
    }
}

/// The current label of a found entity. `Debug` prints nothing of it.
#[derive(Clone, PartialEq, Eq)]
pub struct MentionLabel {
    /// The display label (person « Prénom Nom », company name, matter « reference · title »).
    pub label: String,
    /// Whether the entity is archived (FR-08).
    pub archived: bool,
}

impl fmt::Debug for MentionLabel {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MentionLabel")
            .field("archived", &self.archived)
            .finish_non_exhaustive()
    }
}

/// What a mention points at today.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Resolution {
    /// The entity exists; `label` is its current display label.
    #[serde(rename_all = "camelCase")]
    Present {
        /// The current display label.
        label: String,
        /// Whether the entity is archived.
        archived: bool,
    },
    /// A source is registered and the id is not found: hard-deleted (FR-08).
    Deleted,
    /// No source is registered for that entity type: the UI keeps the snapshot.
    Unknown,
}

impl fmt::Debug for Resolution {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Present { .. } => "Resolution::Present",
            Self::Deleted => "Resolution::Deleted",
            Self::Unknown => "Resolution::Unknown",
        })
    }
}

/// Looks entities of one type up. Implemented next to the entity's service and registered in `AppState`.
pub trait MentionSource: Send + Sync {
    /// The entity type this source serves.
    fn entity(&self) -> MentionEntity;

    /// One read for all `ids`. An id missing from the map is not found (→ [`Resolution::Deleted`]).
    fn lookup<'a>(
        &'a self,
        ctx: &'a Ctx,
        ids: &'a [Id],
    ) -> MentionFuture<'a, Result<HashMap<Id, MentionLabel>, CoreError>>;
}

/// Resolves mention targets.
pub trait MentionResolver: Send + Sync {
    /// The state of `targets`: same length and order, duplicates allowed.
    ///
    /// # Errors
    /// `Validation { field: "targets", key: "mention.too_many_targets" }` over [`MAX_RESOLVE_TARGETS`]; a source
    /// error is passed through and fails the whole call.
    fn resolve<'a>(
        &'a self,
        ctx: &'a Ctx,
        targets: &'a [MentionTarget],
    ) -> MentionFuture<'a, Result<Vec<Resolution>, CoreError>>;
}

/// The sources by entity type: at most one each. Empty by default.
#[derive(Default)]
pub struct MentionRegistry {
    sources: HashMap<MentionEntity, Arc<dyn MentionSource>>,
}

impl fmt::Debug for MentionRegistry {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MentionRegistry")
            .field("sources", &self.sources.len())
            .finish()
    }
}

impl MentionRegistry {
    /// Registers `source` for its entity type.
    ///
    /// # Panics
    /// When a source is already registered for that entity: a programming error, caught at startup.
    pub fn register(&mut self, source: Arc<dyn MentionSource>) {
        let entity = source.entity();
        assert!(
            self.sources.insert(entity, source).is_none(),
            "a mention source is already registered for `{}`",
            entity.name()
        );
    }

    /// Whether a source is registered for `entity`.
    pub fn has(&self, entity: MentionEntity) -> bool {
        self.sources.contains_key(&entity)
    }
}

impl MentionResolver for MentionRegistry {
    fn resolve<'a>(
        &'a self,
        ctx: &'a Ctx,
        targets: &'a [MentionTarget],
    ) -> MentionFuture<'a, Result<Vec<Resolution>, CoreError>> {
        Box::pin(async move {
            if targets.len() > MAX_RESOLVE_TARGETS {
                return Err(CoreError::Validation {
                    field: "targets",
                    key: "mention.too_many_targets",
                });
            }
            // The distinct ids per entity.
            let mut groups: HashMap<MentionEntity, Vec<Id>> = HashMap::new();
            for target in targets {
                let ids = groups.entry(target.entity).or_default();
                if !ids.contains(&target.id) {
                    ids.push(target.id);
                }
            }
            let mut found: HashMap<MentionEntity, HashMap<Id, MentionLabel>> = HashMap::new();
            for (entity, ids) in &groups {
                if let Some(source) = self.sources.get(entity) {
                    found.insert(*entity, source.lookup(ctx, ids).await?);
                }
            }
            Ok(targets
                .iter()
                .map(|t| match found.get(&t.entity) {
                    None => Resolution::Unknown,
                    Some(labels) => {
                        labels
                            .get(&t.id)
                            .map_or(Resolution::Deleted, |l| Resolution::Present {
                                label: l.label.clone(),
                                archived: l.archived,
                            })
                    }
                })
                .collect())
        })
    }
}

/// The mentions of `doc`: nested children, toggles and table cells included, each target once, in first-seen order.
///
/// A parsed document only holds canonical `Id`s. A hand-built [`Document`] can hold anything in `MentionProps::id`:
/// a mention whose id is not a canonical `Id` is skipped, never a panic.
pub fn mentions(doc: &Document) -> Vec<MentionTarget> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for_each_inline(&doc.0, &mut |item| {
        if let InlineContent::Mention { props } = item
            && let Ok(id) = props.id.parse::<Id>()
        {
            let target = MentionTarget {
                entity: props.entity,
                id,
            };
            if seen.insert(target) {
                out.push(target);
            }
        }
    });
    out
}

/// Calls `f` on every inline item of `blocks`, in document order.
fn for_each_inline(blocks: &[Block], f: &mut impl FnMut(&InlineContent)) {
    for block in blocks {
        match &block.kind {
            BlockKind::Table { content, .. } => content
                .rows
                .iter()
                .flat_map(|r| &r.cells)
                .flat_map(|c| &c.content)
                .for_each(&mut *f),
            kind => kind.inline().into_iter().flatten().for_each(&mut *f),
        }
        for_each_inline(&block.children, f);
    }
}

/// Calls `f` on every inline item of `blocks`, mutably.
fn for_each_inline_mut(blocks: &mut [Block], f: &mut impl FnMut(&mut InlineContent)) {
    for block in blocks {
        match &mut block.kind {
            BlockKind::Table { content, .. } => content
                .rows
                .iter_mut()
                .flat_map(|r| &mut r.cells)
                .flat_map(|c| &mut c.content)
                .for_each(&mut *f),
            kind => kind.inline_mut().into_iter().flatten().for_each(&mut *f),
        }
        for_each_inline_mut(&mut block.children, f);
    }
}

impl RichText {
    /// The mentions of this document: see [`mentions`].
    pub fn mentions(&self) -> Vec<MentionTarget> {
        mentions(&self.document)
    }

    /// The hard-delete hook (FR-08): every mention of `target` gets [`DELETED_MENTION_LABEL`] as its label
    /// snapshot, and the plain text is derived again. Returns whether anything changed.
    ///
    /// Whoever hard-deletes an entity calls it on each rich-text column that mentions it, inside the delete
    /// transaction (see `docs/architecture.md`, « Hard delete and mentions »). The document can grow by at most
    /// about 16 bytes per mention, which the 2× headroom of [`RichText::from_column`] absorbs: a hard delete never
    /// fails on size.
    pub fn redact_mention(&mut self, target: MentionTarget) -> bool {
        let mut changed = false;
        for_each_inline_mut(&mut self.document.0, &mut |item| {
            if let InlineContent::Mention { props } = item
                && props.entity == target.entity
                && props.id == target.id.to_string()
                && props.label != DELETED_MENTION_LABEL
            {
                DELETED_MENTION_LABEL.clone_into(&mut props.label);
                changed = true;
            }
        });
        if changed {
            self.text = text::plain_text(&self.document.0);
        }
        changed
    }
}

#[cfg(test)]
mod tests;
