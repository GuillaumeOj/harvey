//! The duplicate check of [`ContactService`] (#60): it only reads, and nothing is logged.

use std::cmp::Reverse;
use std::collections::{BTreeSet, HashMap};

use harvey_db::repos::duplicate::{self as repo, OwnerKind};
use harvey_db::repos::{company, person};
use sqlx::SqliteConnection;

use super::client_types::ContactKind;
use super::duplicate::{Search, company_name, person_name};
use super::duplicate_types::{DuplicateCandidate, DuplicateCriterion, DuplicateDraft};
use super::service::ContactService;
use super::shared::display_name;
use crate::fold::fold;
use crate::{CoreError, Id};

/// The most candidates returned.
const MAX_CANDIDATES: usize = 5;

/// What the records found share with the draft.
type Found = HashMap<Id, BTreeSet<DuplicateCriterion>>;

impl ContactService {
    /// The records that may be the one being typed, archived ones included: a person with the same name and a shared
    /// email or phone; a company with a shared SIREN, or with the same name and a shared email or phone. At most
    /// [`MAX_CANDIDATES`]: the live ones first, then those with the most criteria, then by name.
    ///
    /// A half-typed draft is not an error: what cannot match is ignored, and a draft with nothing to compare does not
    /// read the database.
    ///
    /// # Errors
    ///
    /// A database error.
    pub async fn find_duplicates(
        &self,
        draft: &DuplicateDraft,
    ) -> Result<Vec<DuplicateCandidate>, CoreError> {
        let search = &Search::new(draft);
        if !search.can_match() {
            return Ok(Vec::new());
        }
        self.ctx
            .read(|c| Box::pin(async move { candidates(c, search).await }))
            .await
    }
}

async fn candidates(
    c: &mut SqliteConnection,
    search: &Search,
) -> Result<Vec<DuplicateCandidate>, CoreError> {
    let mut found = Found::new();
    let mut add = |ids: Vec<Id>, criterion| {
        for id in ids {
            found.entry(id).or_default().insert(criterion);
        }
    };
    let owner = match search.kind {
        ContactKind::Person => OwnerKind::Person,
        ContactKind::Company => OwnerKind::Company,
    };
    for siren in &search.sirens {
        let ids = repo::companies_with_siren(c, siren).await?;
        add(ids, DuplicateCriterion::Siren);
    }
    for (kind, keys, criterion) in [
        ("email", &search.emails, DuplicateCriterion::Email),
        ("phone", &search.phones, DuplicateCriterion::Phone),
    ] {
        let ids = repo::point_owners(c, owner, kind, keys).await?;
        add(ids, criterion);
    }
    if let Some(id) = search.exclude_id {
        found.remove(&id);
    }

    let ids: Vec<Id> = found.keys().copied().collect();
    // The id, the shown name, the compared words and whether it is archived.
    let names: Vec<(Id, String, Vec<String>, bool)> = match search.kind {
        ContactKind::Person => person::names(c, &ids)
            .await?
            .into_iter()
            .map(|n| {
                let first = n.first_name.as_deref();
                (
                    n.id,
                    display_name(first, &n.last_name),
                    person_name(first, &n.last_name),
                    n.archived_at.is_some(),
                )
            })
            .collect(),
        ContactKind::Company => company::names(c, &ids)
            .await?
            .into_iter()
            .map(|n| {
                let words = company_name(&n.name);
                (n.id, n.name, words, n.archived_at.is_some())
            })
            .collect(),
    };

    let mut candidates: Vec<DuplicateCandidate> = names
        .into_iter()
        .filter_map(|(id, display_name, words, archived)| {
            let criteria = found.remove(&id)?;
            // A SIREN is enough; an email or a phone needs the same name, and a blank one is not a name.
            let same_name = !search.name.is_empty() && words == search.name;
            (criteria.contains(&DuplicateCriterion::Siren) || same_name).then(|| {
                DuplicateCandidate {
                    kind: search.kind,
                    id,
                    display_name,
                    criteria: criteria.into_iter().collect(),
                    archived,
                }
            })
        })
        .collect();
    candidates.sort_by_cached_key(|c| {
        (
            c.archived,
            Reverse(c.criteria.len()),
            fold(&c.display_name),
            c.id,
        )
    });
    candidates.truncate(MAX_CANDIDATES);
    Ok(candidates)
}
