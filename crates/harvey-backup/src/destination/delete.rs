//! Deleting old backups, and never anything else (decision 7 of #64).

use std::collections::HashSet;
use std::io;
use std::path::Path;

use super::name::BackupName;
use super::{ListedBackup, backup_entries};
use crate::sys::{is_file_of_size, sync_dir};

/// Deletes one file. The tests refuse some.
pub(super) type Remove<'a> = &'a (dyn Fn(&Path) -> io::Result<()> + Sync);

/// Deletes from `folder` those of `backups` that are still what was listed, and returns their names. Runs inside the
/// coordinated write. An error: the folder cannot be read, and nothing was deleted.
pub(super) fn delete(
    folder: &Path,
    backups: &[ListedBackup],
    remove: Remove<'_>,
) -> io::Result<Vec<BackupName>> {
    // The names as the volume has them: one that ignores case would open a near miss.
    let present = backup_entries(folder)?
        .map(|entry| entry.map(|(name, _)| name))
        .collect::<io::Result<HashSet<_>>>()?;
    let deleted: Vec<BackupName> = backups
        .iter()
        .filter(|backup| present.contains(&backup.name))
        .filter(|backup| {
            let path = folder.join(backup.name.file_name());
            is_file_of_size(&path, backup.size) && remove(&path).is_ok()
        })
        .map(|backup| backup.name.clone())
        .collect();
    if !deleted.is_empty() {
        // Best effort. Without it, a power cut could bring back files that the log then holds for deleted.
        let _ = sync_dir(folder);
    }
    Ok(deleted)
}
