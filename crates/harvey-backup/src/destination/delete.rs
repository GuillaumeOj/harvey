//! Deleting old backups, and never anything else (decision 7 of #64).

use std::collections::HashSet;
use std::fs::{self, File};
use std::io;
use std::path::Path;

use super::ListedBackup;
use super::name::BackupName;
use crate::sys::sync_file;

/// Deletes one file. The tests refuse some.
pub(super) type Remove<'a> = &'a (dyn Fn(&Path) -> io::Result<()> + Sync);

/// Deletes from `folder` those of `backups` that are still what was listed, and returns their names. Runs inside the
/// coordinated write.
pub(super) fn delete(
    folder: &Path,
    backups: &[ListedBackup],
    remove: Remove<'_>,
) -> Vec<BackupName> {
    // The names as the volume has them: one that ignores case would open a near miss. No answer: no name, no deletion.
    let present: HashSet<BackupName> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| BackupName::from_os(&entry.file_name()))
        .collect();
    let deleted: Vec<BackupName> = backups
        .iter()
        .filter(|backup| present.contains(&backup.name))
        .filter(|backup| {
            let path = folder.join(backup.name.file_name());
            is_as_listed(&path, backup.size) && remove(&path).is_ok()
        })
        .map(|backup| backup.name.clone())
        .collect();
    if !deleted.is_empty() {
        // Best effort: a file that a power cut brings back is only one too many.
        let _ = File::open(folder).and_then(|folder| sync_file(&folder));
    }
    deleted
}

/// A regular file of that size. It asks for the attributes of the file itself, not of what a link leads to, and never
/// opens it: that is what would download it.
fn is_as_listed(path: &Path, size: u64) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file() && meta.len() == size)
}
