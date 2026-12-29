//! The mention sources of contacts (#51, FR-42): what `@` chips that point at a person or a company show today.

use std::collections::HashMap;

use harvey_db::repos::{company, person};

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
                .read(|c| Box::pin(async move { Ok(person::names(c, ids).await?) }))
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

/// Resolves mentions of companies: the label is the name.
#[derive(Debug, Clone, Copy, Default)]
pub struct CompanyMentionSource;

impl MentionSource for CompanyMentionSource {
    fn entity(&self) -> MentionEntity {
        MentionEntity::Company
    }

    fn lookup<'a>(
        &'a self,
        ctx: &'a Ctx,
        ids: &'a [Id],
    ) -> MentionFuture<'a, Result<HashMap<Id, MentionLabel>, CoreError>> {
        Box::pin(async move {
            let names = ctx
                .read(|c| Box::pin(async move { Ok(company::names(c, ids).await?) }))
                .await?;
            Ok(names
                .into_iter()
                .map(|company| {
                    let archived = company.archived_at.is_some();
                    let label = company.name;
                    (company.id, MentionLabel { label, archived })
                })
                .collect())
        })
    }
}
