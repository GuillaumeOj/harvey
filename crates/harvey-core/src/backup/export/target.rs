//! Where an export goes.

use std::io::{self, ErrorKind};

use crate::CoreError;

/// A file of an export.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExportFile {
    /// The single file of a JSON export. The target chooses its name.
    Json,
    /// The CSV file of this table (a name made of `[A-Za-z0-9_]`).
    Table(String),
    /// The manifest of a CSV export.
    Manifest,
}

impl ExportFile {
    /// The name of the file in the CSV folder, or `None` for the JSON export.
    #[must_use]
    pub fn file_name(&self) -> Option<String> {
        match self {
            Self::Json => None,
            Self::Table(table) => Some(format!("{table}.csv")),
            Self::Manifest => Some("manifest.json".to_owned()),
        }
    }
}

/// Where an export is written: on disk in the app, in memory in the tests.
///
/// The calls come in order from one blocking thread, never from an async worker, so they may block. After the first
/// error nothing but [`abort`](Self::abort) is called.
///
/// Only the [`ErrorKind`] of an error is used: `StorageFull` and `QuotaExceeded` become `export.no_space`;
/// `PermissionDenied`, `ReadOnlyFilesystem` and `NotFound` become `export.not_writable`.
pub trait ExportTarget: Send + 'static {
    /// Starts `file`; the previous one is complete.
    ///
    /// # Errors
    ///
    /// The file cannot be created, or the previous one cannot be completed.
    fn create(&mut self, file: &ExportFile) -> io::Result<()>;

    /// Appends `chunk` to the file created last.
    ///
    /// # Errors
    ///
    /// The chunk cannot be written.
    fn write(&mut self, chunk: &[u8]) -> io::Result<()>;

    /// Makes the export final: every file is complete. The last call when it succeeds.
    ///
    /// The caller of the export may be gone by then (its future dropped): the export is complete all the same.
    ///
    /// # Errors
    ///
    /// The export cannot be made final; `abort` follows.
    fn commit(&mut self) -> io::Result<()>;

    /// Deletes everything written so far. The last call of an export that is not committed, whatever the reason: an
    /// error, a dropped export, a panic of another method.
    ///
    /// **It can come before any successful [`create`](Self::create)**, even as the only call: there may be nothing to
    /// delete. It cannot fail, and must not panic.
    fn abort(&mut self);
}

/// The service error for a failure of the target.
pub(super) fn map_error(e: &io::Error) -> CoreError {
    let key = match e.kind() {
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => "export.no_space",
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem | ErrorKind::NotFound => {
            "export.not_writable"
        }
        _ => return CoreError::Storage,
    };
    CoreError::Validation {
        field: "destination",
        key,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_map_by_kind() {
        for (kind, key) in [
            (ErrorKind::StorageFull, "export.no_space"),
            (ErrorKind::QuotaExceeded, "export.no_space"),
            (ErrorKind::PermissionDenied, "export.not_writable"),
            (ErrorKind::ReadOnlyFilesystem, "export.not_writable"),
            (ErrorKind::NotFound, "export.not_writable"),
        ] {
            assert_eq!(
                map_error(&kind.into()),
                CoreError::Validation {
                    field: "destination",
                    key
                }
            );
        }
        assert_eq!(map_error(&io::Error::other("x")), CoreError::Storage);
    }

    #[test]
    fn file_names() {
        assert_eq!(ExportFile::Json.file_name(), None);
        let table = ExportFile::Table("ref_value".to_owned());
        assert_eq!(table.file_name().as_deref(), Some("ref_value.csv"));
        let manifest = ExportFile::Manifest.file_name();
        assert_eq!(manifest.as_deref(), Some("manifest.json"));
    }
}
