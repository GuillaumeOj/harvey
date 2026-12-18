//! The `dashboard_get` payload.

use serde::{Deserialize, Serialize};

use crate::LocalDate;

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
}

/// The welcome card: no fields yet.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct Welcome {}

/// Names a section, for [`Dashboard::failed`] and logs.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, specta::Type,
)]
#[serde(rename_all = "snake_case")]
pub enum DashboardSection {
    /// [`DashboardCards::welcome`].
    Welcome,
}

impl DashboardSection {
    /// The snake_case name, as in the payload.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Welcome => "welcome",
        }
    }
}
