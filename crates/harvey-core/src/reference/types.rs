//! The typed vocabulary of reference lists: lists, semantics, colours, and the DTOs the app exchanges.

use std::fmt;

use serde::{Deserialize, Serialize};

use crate::Id;
use crate::privacy::Redacted;

/// Implements `as_str`, `ALL` and `parse` for a fieldless enum, from one `Variant => "text"` table. The texts are
/// the serde `snake_case` names (a test checks it), the stored values and the `CHECK` sets of `0002_ref_value.sql`.
macro_rules! text_enum {
    ($ty:ident { $($variant:ident => $text:literal),+ $(,)? }) => {
        impl $ty {
            /// Every variant, in declaration order.
            pub const ALL: &'static [Self] = &[$(Self::$variant),+];

            /// The stored text, which is also the serde name.
            #[must_use]
            pub const fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $text),+
                }
            }

            /// The variant whose stored text is `text`.
            #[must_use]
            pub fn parse(text: &str) -> Option<Self> {
                match text {
                    $($text => Some(Self::$variant),)+
                    _ => None,
                }
            }
        }

        impl fmt::Display for $ty {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(self.as_str())
            }
        }
    };
}

/// A configurable reference list (SPEC §3.2). The first five are status lists: each value carries a
/// [`RefSemantic`] from [`RefList::semantics`].
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, specta::Type,
)]
#[serde(rename_all = "snake_case")]
pub enum RefList {
    /// Prospect pipeline status.
    ProspectStatus,
    /// Client status.
    ClientStatus,
    /// Matter status.
    MatterStatus,
    /// Invoice status.
    InvoiceStatus,
    /// Retainer (provision) status.
    ProvisionStatus,
    /// Practice area; the only list whose codes can be edited.
    PracticeArea,
    /// Note type.
    NoteType,
    /// Role of a party in a matter.
    PartyRole,
    /// Role of a person in an organisation.
    AffiliationRole,
    /// Calendar event type.
    EventType,
    /// Where a prospect came from.
    ProspectSource,
    /// Time-entry activity.
    Activity,
    /// Payment method; its codes are fixed.
    PaymentMethod,
}

text_enum!(RefList {
    ProspectStatus => "prospect_status",
    ClientStatus => "client_status",
    MatterStatus => "matter_status",
    InvoiceStatus => "invoice_status",
    ProvisionStatus => "provision_status",
    PracticeArea => "practice_area",
    NoteType => "note_type",
    PartyRole => "party_role",
    AffiliationRole => "affiliation_role",
    EventType => "event_type",
    ProspectSource => "prospect_source",
    Activity => "activity",
    PaymentMethod => "payment_method",
});

impl RefList {
    /// The semantics a value of this list may carry: empty for a non-status list.
    #[must_use]
    pub const fn semantics(self) -> &'static [RefSemantic] {
        use RefSemantic as S;
        match self {
            Self::ProspectStatus => &[S::Open, S::Converted, S::Lost],
            Self::ClientStatus => &[S::Active, S::Inactive, S::Former],
            Self::MatterStatus => &[S::Open, S::Closed],
            Self::InvoiceStatus => &[S::Draft, S::Issued, S::PartiallyPaid, S::Paid, S::Cancelled],
            Self::ProvisionStatus => &[S::Requested, S::Partial, S::Received, S::Cancelled],
            _ => &[],
        }
    }

    /// Whether this is a status list: its values carry a semantic, required and immutable.
    #[must_use]
    pub const fn is_status(self) -> bool {
        !self.semantics().is_empty()
    }

    /// Whether codes can be set on this list (only `practice_area`).
    #[must_use]
    pub const fn has_editable_code(self) -> bool {
        matches!(self, Self::PracticeArea)
    }
}

/// What a status value means to the business rules, whatever its label. One flat set for every status list; the
/// typed per-list enums ([`ProspectSemantic`], …) convert into it.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, specta::Type,
)]
#[serde(rename_all = "snake_case")]
pub enum RefSemantic {
    /// Open (prospect, matter).
    Open,
    /// Converted into a client (prospect).
    Converted,
    /// Lost (prospect).
    Lost,
    /// Active (client).
    Active,
    /// Inactive (client).
    Inactive,
    /// Former client.
    Former,
    /// Closed (matter).
    Closed,
    /// Draft (invoice).
    Draft,
    /// Issued (invoice).
    Issued,
    /// Partially paid (invoice).
    PartiallyPaid,
    /// Paid (invoice).
    Paid,
    /// Cancelled (invoice by credit note, provision).
    Cancelled,
    /// Requested (provision).
    Requested,
    /// Partially received (provision).
    Partial,
    /// Received (provision).
    Received,
}

text_enum!(RefSemantic {
    Open => "open",
    Converted => "converted",
    Lost => "lost",
    Active => "active",
    Inactive => "inactive",
    Former => "former",
    Closed => "closed",
    Draft => "draft",
    Issued => "issued",
    PartiallyPaid => "partially_paid",
    Paid => "paid",
    Cancelled => "cancelled",
    Requested => "requested",
    Partial => "partial",
    Received => "received",
});

/// The semantics of one status list, typed, for the business rules of its feature.
pub trait StatusSemantic: Copy + Into<RefSemantic> + TryFrom<RefSemantic> {
    /// The list these semantics belong to.
    const LIST: RefList;
}

/// Declares a per-list semantic enum, its conversions to and from [`RefSemantic`], and its [`StatusSemantic`] list.
macro_rules! status_semantic {
    ($(#[$doc:meta])* $ty:ident for $list:ident { $($(#[$vdoc:meta])* $variant:ident),+ $(,)? }) => {
        $(#[$doc])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        pub enum $ty {
            $($(#[$vdoc])* $variant),+
        }

        impl $ty {
            /// Every variant, in [`RefList::semantics`] order.
            pub const ALL: &'static [Self] = &[$(Self::$variant),+];
        }

        impl From<$ty> for RefSemantic {
            fn from(value: $ty) -> Self {
                match value {
                    $($ty::$variant => Self::$variant),+
                }
            }
        }

        impl TryFrom<RefSemantic> for $ty {
            type Error = crate::CoreError;

            /// # Errors
            ///
            /// `Validation { field: "semantic", key: "ref.semantic_invalid" }` for a semantic of another list.
            fn try_from(value: RefSemantic) -> Result<Self, Self::Error> {
                match value {
                    $(RefSemantic::$variant => Ok(Self::$variant),)+
                    _ => Err(super::helpers::semantic_invalid()),
                }
            }
        }

        impl StatusSemantic for $ty {
            const LIST: RefList = RefList::$list;
        }
    };
}

status_semantic!(
    /// The semantics of `prospect_status`.
    ProspectSemantic for ProspectStatus {
        /// Still being worked.
        Open,
        /// Became a client.
        Converted,
        /// Did not become a client.
        Lost,
    }
);

status_semantic!(
    /// The semantics of `client_status`.
    ClientSemantic for ClientStatus {
        /// A current client.
        Active,
        /// A client with no current matter.
        Inactive,
        /// A former client.
        Former,
    }
);

status_semantic!(
    /// The semantics of `matter_status`.
    MatterSemantic for MatterStatus {
        /// In progress.
        Open,
        /// Closed.
        Closed,
    }
);

status_semantic!(
    /// The semantics of `invoice_status`.
    InvoiceSemantic for InvoiceStatus {
        /// Not issued yet.
        Draft,
        /// Issued, unpaid.
        Issued,
        /// Issued, partly paid.
        PartiallyPaid,
        /// Fully paid.
        Paid,
        /// Cancelled by a credit note.
        Cancelled,
    }
);

status_semantic!(
    /// The semantics of `provision_status`.
    ProvisionSemantic for ProvisionStatus {
        /// Asked for.
        Requested,
        /// Partly received.
        Partial,
        /// Received in full.
        Received,
        /// Cancelled.
        Cancelled,
    }
);

/// The colour of a value: one of the 10 `liste` tokens of the design system, in palette order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum RefColor {
    /// `liste-bordeaux`.
    Bordeaux,
    /// `liste-rouille`.
    Rouille,
    /// `liste-ocre`.
    Ocre,
    /// `liste-olive`.
    Olive,
    /// `liste-sauge`.
    Sauge,
    /// `liste-pin`.
    Pin,
    /// `liste-ardoise`.
    Ardoise,
    /// `liste-indigo`.
    Indigo,
    /// `liste-prune`.
    Prune,
    /// `liste-taupe`.
    Taupe,
}

text_enum!(RefColor {
    Bordeaux => "bordeaux",
    Rouille => "rouille",
    Ocre => "ocre",
    Olive => "olive",
    Sauge => "sauge",
    Pin => "pin",
    Ardoise => "ardoise",
    Indigo => "indigo",
    Prune => "prune",
    Taupe => "taupe",
});

impl RefColor {
    /// The colour of position `position` when none is given: the palette in order, round and round.
    #[must_use]
    pub const fn rotation(position: usize) -> Self {
        Self::ALL[position % Self::ALL.len()]
    }
}

/// One value of a reference list, as the app shows it. `Debug` names the id only: the label is user content.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct RefValue {
    /// UUIDv7.
    pub id: Id,
    /// The list it belongs to.
    pub list: RefList,
    /// The label shown to the user, trimmed, 1 to 100 characters.
    pub label: String,
    /// `practice_area` (editable) and `payment_method` (fixed) only.
    pub code: Option<String>,
    /// The colour of its badge.
    pub color: RefColor,
    /// 0-based rank in the list.
    pub position: u32,
    /// Set exactly on the values of a status list.
    pub semantic: Option<RefSemantic>,
    /// The list's default value (exactly one per list).
    pub is_default: bool,
    /// Inactive values stay on the records that use them but are not offered for new ones.
    pub active: bool,
    /// Whether a record references it (computed from the usage registry); an in-use value cannot be deleted.
    pub in_use: bool,
}

crate::redacted_debug!(RefValue, id);

/// A reference-list value as a record that uses it shows it, active or not. `Debug` names the id only.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct RefTag {
    /// The id of the value.
    pub id: Id,
    /// Its label.
    pub label: String,
    /// The colour of its badge.
    pub color: RefColor,
    /// Set exactly on the values of a status list.
    pub semantic: Option<RefSemantic>,
    /// Whether it is still offered for other records.
    pub active: bool,
}

crate::redacted_debug!(RefTag, id);

/// The input of `ReferenceService::create`. `Debug` hides the label and the code.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct RefCreate {
    /// The list to add to.
    pub list: RefList,
    /// The label; trimmed by the service.
    pub label: String,
    /// The colour.
    pub color: RefColor,
    /// Required on a status list, refused elsewhere.
    pub semantic: Option<RefSemantic>,
    /// `practice_area` only: `^[A-Z0-9]{1,10}$`; empty means none.
    pub code: Option<String>,
}

impl fmt::Debug for RefCreate {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RefCreate")
            .field("list", &self.list)
            .field("color", &self.color)
            .field("semantic", &self.semantic)
            .finish_non_exhaustive()
    }
}

/// The input of `ReferenceService::update`: `None` leaves a field unchanged. The semantic is immutable, so it has
/// no field. `Debug` hides the label and the code.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct RefPatch {
    /// A new label; trimmed by the service.
    pub label: Option<String>,
    /// A new colour.
    pub color: Option<RefColor>,
    /// `practice_area` only: a new code, or `""` to clear it.
    pub code: Option<String>,
    /// `true` makes the value the list's default (clearing the previous one); `false` is refused on the default.
    pub is_default: Option<bool>,
}

impl fmt::Debug for RefPatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RefPatch")
            .field("label", &self.label.as_ref().map(Redacted))
            .field("color", &self.color)
            .field("code", &self.code.as_ref().map(Redacted))
            .field("is_default", &self.is_default)
            .finish()
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn stored_text_is_the_serde_name() {
        for list in RefList::ALL {
            assert_eq!(serde_json::to_value(list).unwrap(), json!(list.as_str()));
            assert_eq!(RefList::parse(list.as_str()), Some(*list));
            assert_eq!(list.to_string(), list.as_str());
        }
        for s in RefSemantic::ALL {
            assert_eq!(serde_json::to_value(s).unwrap(), json!(s.as_str()));
            assert_eq!(RefSemantic::parse(s.as_str()), Some(*s));
        }
        for c in RefColor::ALL {
            assert_eq!(serde_json::to_value(c).unwrap(), json!(c.as_str()));
            assert_eq!(RefColor::parse(c.as_str()), Some(*c));
        }
        assert_eq!(RefList::ALL.len(), 13);
        assert_eq!(RefSemantic::ALL.len(), 15);
        assert_eq!(RefColor::ALL.len(), 10);
        assert_eq!(RefList::parse("Prospect_status"), None);
        assert_eq!(RefSemantic::parse(""), None);
        assert_eq!(RefColor::parse("rouge"), None);
    }

    #[test]
    fn status_lists_and_their_semantics() {
        let status: Vec<RefList> = RefList::ALL
            .iter()
            .copied()
            .filter(|l| l.is_status())
            .collect();
        assert_eq!(
            status,
            [
                RefList::ProspectStatus,
                RefList::ClientStatus,
                RefList::MatterStatus,
                RefList::InvoiceStatus,
                RefList::ProvisionStatus
            ]
        );
        // Every semantic belongs to some list.
        for s in RefSemantic::ALL {
            assert!(status.iter().any(|l| l.semantics().contains(s)), "{s}");
        }
        assert!(RefList::PracticeArea.has_editable_code());
        assert!(!RefList::PaymentMethod.has_editable_code());
    }

    fn typed<S: StatusSemantic + PartialEq + fmt::Debug>(all: &[S])
    where
        <S as TryFrom<RefSemantic>>::Error: fmt::Debug,
    {
        let flat: Vec<RefSemantic> = all.iter().map(|s| (*s).into()).collect();
        assert_eq!(flat, S::LIST.semantics(), "{}", S::LIST);
        for s in RefSemantic::ALL {
            assert_eq!(
                S::try_from(*s).is_ok(),
                S::LIST.semantics().contains(s),
                "{s}"
            );
        }
        for s in all {
            assert_eq!(S::try_from((*s).into()).unwrap(), *s);
        }
    }

    #[test]
    fn typed_semantics_match_the_lists() {
        typed(ProspectSemantic::ALL);
        typed(ClientSemantic::ALL);
        typed(MatterSemantic::ALL);
        typed(InvoiceSemantic::ALL);
        typed(ProvisionSemantic::ALL);
        assert_eq!(
            MatterSemantic::try_from(RefSemantic::Paid),
            Err(crate::CoreError::Validation {
                field: "semantic",
                key: "ref.semantic_invalid"
            })
        );
    }

    #[test]
    fn colour_rotation_follows_the_palette() {
        assert_eq!(RefColor::rotation(0), RefColor::Bordeaux);
        assert_eq!(RefColor::rotation(9), RefColor::Taupe);
        assert_eq!(RefColor::rotation(10), RefColor::Bordeaux);
        assert_eq!(RefColor::rotation(16), RefColor::Ardoise);
    }

    #[test]
    fn dto_serde_is_snake_case_and_debug_is_redacted() {
        let v = RefValue {
            id: Id::new(),
            list: RefList::PracticeArea,
            label: "Jeanne Dupont".into(),
            code: Some("FAM".into()),
            color: RefColor::Sauge,
            position: 3,
            semantic: None,
            is_default: false,
            active: true,
            in_use: false,
        };
        let j = serde_json::to_value(&v).unwrap();
        assert_eq!(j["list"], "practice_area");
        assert_eq!(j["is_default"], false);
        assert_eq!(j["in_use"], false);
        assert_eq!(j["semantic"], serde_json::Value::Null);
        assert!(!format!("{v:?}").contains("Jeanne"));

        let create: RefCreate = serde_json::from_value(json!({
            "list": "matter_status", "label": "Jeanne Dupont", "color": "ocre", "semantic": "open", "code": null
        }))
        .unwrap();
        assert_eq!(create.semantic, Some(RefSemantic::Open));
        assert!(!format!("{create:?}").contains("Jeanne"));

        let patch: RefPatch = serde_json::from_value(json!({
            "label": "Jeanne Dupont", "color": null, "code": "SECRET", "is_default": null
        }))
        .unwrap();
        let shown = format!("{patch:?}");
        assert!(
            !shown.contains("Jeanne") && !shown.contains("SECRET"),
            "{shown}"
        );
        assert_eq!(RefPatch::default().label, None);
    }
}
