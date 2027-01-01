//! The mention source of matters (#51, FR-42): what an `@` chip that points at a matter shows today.

use std::collections::HashMap;

use harvey_db::repos::matter;

use crate::richtext::{MentionEntity, MentionFuture, MentionLabel, MentionSource};
use crate::{CoreError, Ctx, Id};

/// Resolves mentions of matters: the label is « reference · title ».
#[derive(Debug, Clone, Copy, Default)]
pub struct MatterMentionSource;

impl MentionSource for MatterMentionSource {
    fn entity(&self) -> MentionEntity {
        MentionEntity::Matter
    }

    fn lookup<'a>(
        &'a self,
        ctx: &'a Ctx,
        ids: &'a [Id],
    ) -> MentionFuture<'a, Result<HashMap<Id, MentionLabel>, CoreError>> {
        Box::pin(async move {
            let names = ctx
                .read(|c| Box::pin(async move { Ok(matter::names(c, ids).await?) }))
                .await?;
            Ok(names
                .into_iter()
                .map(|matter| {
                    let label = format!("{} · {}", matter.reference, matter.title);
                    let archived = matter.archived_at.is_some();
                    (matter.id, MentionLabel { label, archived })
                })
                .collect())
        })
    }
}
