//! What a restore takes and shows (`api-contract.md` of #65).

use std::fmt;

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::{Id, UtcInstant};

/// Which backup to restore.
#[derive(Clone, PartialEq, Eq, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RestoreSource {
    /// One of the backup folder (`backup_list`).
    Listed {
        /// Its id in the list.
        id: String,
    },
    /// The file picked in the open panel.
    Picked {
        /// From [`PickSlot::picked`](super::PickSlot::picked).
        token: String,
    },
}

/// The kind only: an id may be a file name.
impl fmt::Debug for RestoreSource {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Listed { .. } => "RestoreSource::Listed",
            Self::Picked { .. } => "RestoreSource::Picked",
        })
    }
}

/// What a prepared restore would put in place of the live data.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct RestorePreview {
    /// For [`RestoreService::commit`](super::RestoreService::commit).
    pub prepared_id: Id,
    /// When the prepared copy is deleted.
    pub expires_at: UtcInstant,
    /// When the backup was made.
    pub created_at: UtcInstant,
    /// The Harvey version that wrote it.
    pub app_version: String,
    /// The schema version of the backup.
    pub schema_version: u32,
    /// The schema was older: the prepared copy is already migrated.
    pub will_migrate: bool,
    /// Rows per table of the prepared copy, sorted by table name.
    pub record_counts: Vec<RecordCount>,
    /// What the user would lose or have to redo.
    pub warnings: Vec<RestoreWarning>,
}

/// The rows of one table.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct RecordCount {
    /// The table.
    pub table: String,
    /// Its rows.
    pub count: u32,
}

/// Something in the live data that the backup does not know about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct RestoreWarning {
    /// What it is about.
    pub kind: RestoreWarningKind,
    /// How many there are.
    pub count: u32,
    /// Some or all of them; may be empty.
    pub items: Vec<RestoreWarningItem>,
}

/// The kinds of [`RestoreWarning`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum RestoreWarningKind {
    /// Invoices issued since the backup (#99).
    InvoicesAfterBackup,
    /// Calendar items created since the backup (#108).
    CalendarItemsAfterBackup,
}

/// One item of a [`RestoreWarning`].
#[derive(Clone, PartialEq, Eq, Serialize, Type)]
pub struct RestoreWarningItem {
    /// Its number or reference.
    pub reference: String,
    /// Its date.
    pub date: Option<String>,
    /// What to show next to it.
    pub label: Option<String>,
}

/// No value (NFR-02).
impl fmt::Debug for RestoreWarningItem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RestoreWarningItem").finish_non_exhaustive()
    }
}

/// How far a prepare is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
pub struct RestoreProgress {
    /// The step.
    pub phase: RestorePhase,
    /// `None` when it is not known.
    pub pct: Option<u8>,
}

/// The steps of a prepare, in this order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum RestorePhase {
    /// iCloud brings the file back. Only when it is not on this Mac.
    Download,
    /// Decrypting and checking the checksum.
    Decrypt,
    /// Checking the database.
    Check,
    /// Migrating the copy. Only for an older schema.
    Migrate,
}
