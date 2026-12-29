//! The person mention source (#51, FR-42): what `@` chips that point at a person show today.

use std::collections::HashMap;

use harvey_db::repos::person as repo;

use crate::richtext::{MentionEntity, MentionFuture, MentionLabel, MentionSource};
use crate::{CoreError, Ctx, Id};

/// Resolves mentions of persons: the label is « Prénom Nom », the last name alone without a first name.
#[derive(Debug, Clone, Copy, Default)]
pub struct PersonMentionSource;

impl MentionSource for PersonMentionSource {
    fn entity(&self) -> MentionEntity {
        MentionEntity::Person
    }

    fn lookup<'a>(
        &'a self,
        ctx: &'a Ctx,
        ids: &'a [Id],
    ) -> MentionFuture<'a, Result<HashMap<Id, MentionLabel>, CoreError>> {
        Box::pin(async move {
            let names = ctx
                .read(|c| Box::pin(async move { Ok(repo::names(c, ids).await?) }))
                .await?;
            Ok(names
                .into_iter()
                .map(|name| {
                    let label = match name.first_name {
                        Some(first_name) => format!("{first_name} {}", name.last_name),
                        None => name.last_name,
                    };
                    let archived = name.archived_at.is_some();
                    (name.id, MentionLabel { label, archived })
                })
                .collect())
        })
    }
}
