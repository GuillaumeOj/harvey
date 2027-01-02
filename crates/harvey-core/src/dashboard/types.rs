//! The `dashboard_get` payload.

use serde::{Deserialize, Serialize};

use crate::matters::QuickMatter;
use crate::reference::RefTag;
use crate::{LocalDate, UtcInstant};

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
    /// The state of the backups (#66). `None` where the build has no backup, or when the section failed.
    pub backup: Option<BackupSection>,
    /// Live prospects per `open` status; an empty list when there is none.
    pub prospects_by_status: Option<ProspectsByStatus>,
    /// The pinned and the recent matters (#74); an empty list when there is none.
    pub recent_matters: Option<RecentMatters>,
}

/// The « Sauvegarde » chip. Built without looking at the folder, which may take seconds: a folder that does not answer is
/// for `backup_status` to say.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct BackupSection {
    /// The most serious problem.
    pub alert: Option<DashboardBackupAlert>,
    /// The end of the last attempt that wrote a file.
    pub last_success_at: Option<UtcInstant>,
    /// The last attempt that ended failed.
    pub last_attempt_failed: bool,
    /// The user confirmed that the recovery key is saved.
    pub recovery_key_saved: bool,
    /// Always true: there is no other kind of backup.
    pub encrypted: bool,
}

/// The `alert` of `backup_status`, without the folder that does not answer. Declared here: this module is built without
/// the `backup` feature too.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum DashboardBackupAlert {
    /// The live database is damaged.
    IntegrityFailed,
    /// The user chose no folder yet.
    FolderNotSet,
    /// Nothing covered the data for too long.
    Stale,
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

/// The pinned matters, then the recent ones, with their titles and clients: the card is in the main window.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct RecentMatters {
    /// At most 8. Pins come first and count, so from 8 pins on no recent matter is left.
    pub matters: Vec<QuickMatter>,
}

/// Names a section, for [`Dashboard::failed`] and logs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum DashboardSection {
    /// [`DashboardCards::welcome`].
    Welcome,
    /// [`DashboardCards::backup`].
    Backup,
    /// [`DashboardCards::prospects_by_status`].
    ProspectsByStatus,
    /// [`DashboardCards::recent_matters`].
    RecentMatters,
}

impl DashboardSection {
    /// The snake_case name, as in the payload.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Welcome => "welcome",
            Self::Backup => "backup",
            Self::ProspectsByStatus => "prospects_by_status",
            Self::RecentMatters => "recent_matters",
        }
    }
}
