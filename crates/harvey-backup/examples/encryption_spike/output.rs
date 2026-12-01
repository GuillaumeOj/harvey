//! Temp files: plaintext only under a given local dir, ciphertext next to its
//! destination; both are deleted on drop unless persisted (renamed) on success.

use std::fs::File;
use std::path::Path;

use tempfile::NamedTempFile;

use crate::error::Result;

/// The restored database, written under the local temp dir. Dropped without
/// [`PlaintextSink::persist`] (any error), the file is deleted.
#[derive(Debug)]
pub struct PlaintextSink(NamedTempFile);

impl PlaintextSink {
    pub fn new_in(dir: &Path) -> Result<Self> {
        // tempfile creates the file with mode 0600.
        Ok(Self(
            tempfile::Builder::new()
                .prefix(".harvey-restore-")
                .suffix(".tmp")
                .tempfile_in(dir)?,
        ))
    }

    pub fn file_mut(&mut self) -> &mut File {
        self.0.as_file_mut()
    }

    /// `fsync`, then rename to `dest`. `dest` must be on the same file system
    /// as the temp dir: across volumes the rename fails (`CrossesDevices`)
    /// after the whole decryption. On failure the temp file is still deleted.
    pub fn persist(self, dest: &Path) -> Result<()> {
        self.0.as_file().sync_all()?;
        self.0.persist(dest).map_err(|e| e.error)?;
        Ok(())
    }
}

/// The encrypted backup while it is written: a hidden temp name in the
/// destination dir, `fsync`, then rename (FR-132).
#[derive(Debug)]
pub struct CiphertextFile(NamedTempFile);

impl CiphertextFile {
    pub fn next_to(dest: &Path) -> Result<Self> {
        let dir = match dest.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => parent,
            _ => Path::new("."),
        };
        Ok(Self(
            tempfile::Builder::new()
                .prefix(".harvey-backup-")
                .suffix(".tmp")
                .tempfile_in(dir)?,
        ))
    }

    /// A second handle on the temp file, for the encrypting writer.
    pub fn writer(&self) -> Result<File> {
        Ok(self.0.as_file().try_clone()?)
    }

    pub fn persist(self, dest: &Path) -> Result<()> {
        self.0.as_file().sync_all()?;
        self.0.persist(dest).map_err(|e| e.error)?;
        Ok(())
    }
}
