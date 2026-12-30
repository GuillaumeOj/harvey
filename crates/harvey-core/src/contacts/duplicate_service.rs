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
use super::types::ContactPointKind;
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
        (
            ContactPointKind::Email,
            &search.emails,
            DuplicateCriterion::Email,
        ),
        (
            ContactPointKind::Phone,
            &search.phones,
            DuplicateCriterion::Phone,
        ),
    ] {
        let ids = repo::point_owners(c, owner, kind.as_str(), keys).await?;
        add(ids, criterion);
    }
    if let Some(id) = search.exclude_id {
        found.remove(&id);
    }
    // Without a name, only a SIREN can make a candidate: the other names are not worth reading.
    if search.name.is_empty() {
        found.retain(|_, criteria| criteria.contains(&DuplicateCriterion::Siren));
    }

    let ids: Vec<Id> = found.keys().copied().collect();
    // The id, the first and last names (a company has its name as the last) and whether it is archived.
    let names: Vec<(Id, Option<String>, String, bool)> = match search.kind {
        ContactKind::Person => person::names(c, &ids)
            .await?
            .into_iter()
            .map(|n| (n.id, n.first_name, n.last_name, n.archived_at.is_some()))
            .collect(),
        ContactKind::Company => company::names(c, &ids)
            .await?
            .into_iter()
            .map(|n| (n.id, None, n.name, n.archived_at.is_some()))
            .collect(),
    };

    let mut candidates: Vec<DuplicateCandidate> = names
        .into_iter()
        .filter_map(|(id, first_name, last_name, archived)| {
            let criteria = found.remove(&id)?;
            let first_name = first_name.as_deref();
            // A SIREN is enough; an email or a phone needs the same name.
            let matches = criteria.contains(&DuplicateCriterion::Siren)
                || search.name
                    == match search.kind {
                        ContactKind::Person => person_name(first_name, &last_name),
                        ContactKind::Company => company_name(&last_name),
                    };
            matches.then(|| DuplicateCandidate {
                kind: search.kind,
                id,
                display_name: display_name(first_name, &last_name),
                criteria: criteria.into_iter().collect(),
                archived,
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
