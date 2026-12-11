//! Temp files: plaintext only under a given local dir, ciphertext next to its
//! destination (FR-132: hidden temp name, `fsync`, rename). Dropped without
//! [`TempOutput::persist`] (any error), the file is deleted.

use std::fs::File;
use std::path::{Path, PathBuf};

use tempfile::NamedTempFile;

use crate::error::Result;

pub const RESTORE_PREFIX: &str = ".harvey-restore-";
pub const BACKUP_PREFIX: &str = ".harvey-backup-";

#[derive(Debug)]
pub struct TempOutput(NamedTempFile);

impl TempOutput {
    /// A hidden `<prefix>XXXX.tmp` file in `dir`, mode 0600 (tempfile's default).
    pub fn new_in(dir: &Path, prefix: &str) -> Result<Self> {
        Ok(Self(
            tempfile::Builder::new()
                .prefix(prefix)
                .suffix(".tmp")
                .tempfile_in(dir)?,
        ))
    }

    /// A temp file in `dest`'s directory, so the final rename stays on one volume.
    pub fn next_to(dest: &Path, prefix: &str) -> Result<Self> {
        Self::new_in(&parent_dir(dest), prefix)
    }

    pub fn file(&self) -> &File {
        self.0.as_file()
    }

    /// `fsync`, then rename to `dest`. `dest` must be on the same file system
    /// as the temp file: across volumes the rename fails (`CrossesDevices`).
    /// On failure the temp file is still deleted.
    pub fn persist(self, dest: &Path) -> Result<()> {
        self.0.as_file().sync_all()?;
        self.0.persist(dest).map_err(|e| e.error)?;
        Ok(())
    }
}

/// `path`'s directory, `.` for a bare file name.
pub fn parent_dir(path: &Path) -> PathBuf {
    match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.to_path_buf(),
        _ => PathBuf::from("."),
    }
}
