//! The IPC types of the duplicate check: `api-contract.md` of #60.

use std::fmt;

use serde::{Deserialize, Serialize};
use specta::Type;

use super::client_types::ContactKind;
use crate::{Id, redacted_debug};

/// What is being typed in a creation form, as typed. `Debug` shows the kind and the excluded id only.
#[derive(Clone, PartialEq, Eq, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[allow(missing_docs)] // the fields are those of `PersonCreate` and `CompanyCreate`
pub enum DuplicateDraft {
    /// A person.
    Person {
        /// The record being edited.
        #[serde(default)]
        exclude_id: Option<Id>,
        #[serde(default)]
        first_name: Option<String>,
        last_name: String,
        #[serde(default)]
        emails: Vec<String>,
        #[serde(default)]
        phones: Vec<String>,
    },
    /// A company.
    Company {
        /// The record being edited.
        #[serde(default)]
        exclude_id: Option<Id>,
        name: String,
        /// Spaces allowed.
        #[serde(default)]
        siren: Option<String>,
        /// Its first 9 digits count as a SIREN.
        #[serde(default)]
        siret: Option<String>,
        #[serde(default)]
        emails: Vec<String>,
        #[serde(default)]
        phones: Vec<String>,
    },
}

impl fmt::Debug for DuplicateDraft {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (kind, exclude_id) = match self {
            Self::Person { exclude_id, .. } => ("Person", exclude_id),
            Self::Company { exclude_id, .. } => ("Company", exclude_id),
        };
        f.debug_struct(kind)
            .field("exclude_id", exclude_id)
            .finish_non_exhaustive()
    }
}

/// What a candidate shares with the draft, in the order they are listed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum DuplicateCriterion {
    /// The SIREN, or the first 9 digits of a SIRET.
    Siren,
    /// An email.
    Email,
    /// A phone number.
    Phone,
}

/// A record that may be the one being typed. `Debug` shows the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct DuplicateCandidate {
    /// That of the draft.
    pub kind: ContactKind,
    /// Of the person or the company.
    pub id: Id,
    /// « Prénom Nom », or the company name.
    pub display_name: String,
    /// At least one.
    pub criteria: Vec<DuplicateCriterion>,
    /// Whether the record is archived.
    pub archived: bool,
}

redacted_debug!(DuplicateCandidate, id);
