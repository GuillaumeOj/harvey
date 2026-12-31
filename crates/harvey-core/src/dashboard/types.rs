//! The `dashboard_get` payload.

use serde::{Deserialize, Serialize};

use crate::LocalDate;
use crate::reference::RefTag;

/// What `dashboard_get` returns.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct Dashboard {
    /// The day the payload describes, in the system time zone.
    pub today: LocalDate,
    /// One optional section per card.
    pub cards: DashboardCards,
    /// The sections whose query failed; their field in `cards` is `None`.
    pub failed: Vec<DashboardSection>,
}

/// The sections of the dashboard, one `Option` per card, in FR-120 order.
///
/// Adding a card: see the module docs.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(default)]
pub struct DashboardCards {
    /// `Some` while no row exists in `client` (archived ones included).
    pub welcome: Option<Welcome>,
    /// Live prospects per `open` status; an empty list when there is none.
    pub prospects_by_status: Option<ProspectsByStatus>,
}

/// The welcome card: no fields yet.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct Welcome {}

/// The active prospects by status: counts only, no name.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct ProspectsByStatus {
    /// The statuses that have a prospect, in the order of their list.
    pub statuses: Vec<ProspectStatusCount>,
}

/// One status and its live prospects.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct ProspectStatusCount {
    /// A status of semantic `open`, deactivated or not.
    pub status: RefTag,
    /// At least 1.
    pub count: u32,
}

/// Names a section, for [`Dashboard::failed`] and logs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum DashboardSection {
    /// [`DashboardCards::welcome`].
    Welcome,
    /// [`DashboardCards::prospects_by_status`].
    ProspectsByStatus,
}

impl DashboardSection {
    /// The snake_case name, as in the payload.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Welcome => "welcome",
            Self::ProspectsByStatus => "prospects_by_status",
        }
    }
}
