//! Writing one file so that a half-written one never looks like a backup (decision 8 of #63).

use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, ErrorKind, Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

use super::DestinationError;
use super::name::{BackupName, is_partial_name, random_partial_name};
use super::platform::{DestinationPlatform, Renamer};
use crate::hash::Hashing;
use crate::sys::{bypass_cache, rename_exclusive, sync_file};

const BUFFER: usize = 256 * 1024;
/// Names tried for one backup. Two in the same second are rare: so many taken names mean that something is wrong.
const MAX_NAMES: usize = 1000;

/// The encrypted file on the local disk.
pub(super) struct Source<'a> {
    pub(super) path: &'a Path,
    pub(super) size: u64,
    /// Lower-case hex.
    pub(super) sha256: &'a str,
}

/// A point where the tests look at the folder, or damage it. The path is the file written so far.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Step {
    /// The partial is complete and on disk.
    Copied,
    /// It has its final name.
    Renamed,
}

pub(super) type Observer<'a> = &'a (dyn Fn(Step, &Path) + Sync);

/// Writes `source` to `folder` under `name`, or the next free one, and returns the name used. Runs inside the
/// coordinated write.
pub(super) fn write(
    folder: &Path,
    source: &Source<'_>,
    name: &BackupName,
    platform: &dyn DestinationPlatform,
    renamer: &dyn Renamer,
    observer: Observer<'_>,
) -> Result<BackupName, DestinationError> {
    delete_leftovers(folder);
    // After the leftovers: they may be what filled the disk.
    if platform
        .available_space(folder)
        .is_some_and(|available| available < source.size)
    {
        return Err(DestinationError::DiskFull);
    }
    let failed = |e: io::Error| classify(&e, folder);

    let mut input = File::open(source.path).map_err(|_| DestinationError::SourceUnreadable)?;
    let partial = folder.join(random_partial_name());
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&partial)
        .map_err(failed)?;
    let mut written = DeleteOnDrop(Some(partial.clone()));
    // Else `read_back` would compare what is still in memory, not what the volume holds.
    bypass_cache(&output);
    copy(&mut input, &mut output, folder)?;
    sync_file(&output).map_err(failed)?;
    drop(output);
    observer(Step::Copied, &partial);

    let (name, path) = rename(&partial, folder, name, renamer).map_err(failed)?;
    written.0 = Some(path.clone());
    File::open(folder)
        .and_then(|f| sync_file(&f))
        .map_err(failed)?;
    observer(Step::Renamed, &path);

    match read_back(&path) {
        Ok((sha256, size)) if sha256 == source.sha256 && size == source.size => {
            written.0 = None;
            Ok(name)
        }
        Err(_) if !folder.is_dir() => Err(DestinationError::FolderUnreachable),
        _ => Err(DestinationError::VerificationFailed),
    }
}

/// Deletes the file of a write that did not reach its end, whatever stopped it.
struct DeleteOnDrop(Option<PathBuf>);

impl Drop for DeleteOnDrop {
    fn drop(&mut self) {
        if let Some(path) = &self.0 {
            let _ = fs::remove_file(path);
        }
    }
}

/// Deletes what interrupted writes left: regular files with the exact name of a partial, nothing else. A failure is no
/// reason to skip a backup, and the next steps meet the same trouble if it matters.
///
/// The partial may be one that another Mac is writing to the same folder right now. That is accepted: both must write
/// within the same seconds, no finished backup is lost, and that Mac's next interval makes up for it. Waiting for a
/// partial to be old would instead leave a full-size file behind each crash.
pub(super) fn delete_leftovers(folder: &Path) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    for entry in entries.flatten() {
        if is_partial_name(&entry.file_name()) && entry.file_type().is_ok_and(|kind| kind.is_file())
        {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Like `io::copy`, but tells which side failed.
fn copy(input: &mut File, output: &mut File, folder: &Path) -> Result<(), DestinationError> {
    let mut buffer = vec![0; BUFFER];
    loop {
        match input.read(&mut buffer) {
            Ok(0) => return Ok(()),
            Ok(n) => output
                .write_all(&buffer[..n])
                .map_err(|e| classify(&e, folder))?,
            Err(e) if e.kind() == ErrorKind::Interrupted => {}
            Err(_) => return Err(DestinationError::SourceUnreadable),
        }
    }
}

fn rename(
    partial: &Path,
    folder: &Path,
    first: &BackupName,
    renamer: &dyn Renamer,
) -> io::Result<(BackupName, PathBuf)> {
    let names = std::iter::successors(Some(first.clone()), |name| Some(name.next()));
    for name in names.take(MAX_NAMES) {
        let path = folder.join(name.file_name());
        match renamer.rename(partial, &path, &mut || rename_exclusive(partial, &path)) {
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
            Ok(()) => return Ok((name, path)),
        }
    }
    Err(ErrorKind::AlreadyExists.into())
}

fn read_back(path: &Path) -> io::Result<(String, u64)> {
    let file = File::open(path)?;
    bypass_cache(&file);
    let mut hashing = Hashing::new(file);
    // Large reads: without the cache, each one goes to the volume.
    io::copy(
        &mut BufReader::with_capacity(BUFFER, &mut hashing),
        &mut io::sink(),
    )?;
    Ok(hashing.finish())
}

fn classify(e: &io::Error, folder: &Path) -> DestinationError {
    // First: an unplugged disk fails in many ways.
    if !folder.is_dir() {
        return DestinationError::FolderUnreachable;
    }
    match e.kind() {
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => DestinationError::DiskFull,
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => {
            DestinationError::FolderNotWritable
        }
        _ => DestinationError::WriteFailed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_errors_have_a_kind() {
        let folder = tempfile::tempdir().unwrap();
        for (code, want) in [
            (libc::ENOSPC, DestinationError::DiskFull),
            (libc::EDQUOT, DestinationError::DiskFull),
            (libc::EACCES, DestinationError::FolderNotWritable),
            (libc::EPERM, DestinationError::FolderNotWritable),
            (libc::EROFS, DestinationError::FolderNotWritable),
            (libc::EIO, DestinationError::WriteFailed),
        ] {
            let e = io::Error::from_raw_os_error(code);
            assert_eq!(classify(&e, folder.path()), want, "{code}");
            let gone = classify(&e, &folder.path().join("gone"));
            assert_eq!(gone, DestinationError::FolderUnreachable);
        }
    }

    struct Direct;

    impl Renamer for Direct {
        fn rename(
            &self,
            _: &Path,
            _: &Path,
            rename: &mut dyn FnMut() -> io::Result<()>,
        ) -> io::Result<()> {
            rename()
        }
    }

    #[test]
    fn the_names_run_out() {
        let folder = tempfile::tempdir().unwrap();
        let partial = folder.path().join("partial");
        fs::write(&partial, "x").unwrap();
        let first: BackupName = "Harvey-20261202-003045.harvey-backup".parse().unwrap();
        let mut name = first.clone();
        for _ in 0..MAX_NAMES {
            File::create(folder.path().join(name.file_name())).unwrap();
            name = name.next();
        }
        let e = rename(&partial, folder.path(), &first, &Direct).unwrap_err();
        assert_eq!(e.kind(), ErrorKind::AlreadyExists);
        assert!(partial.exists());
    }
}
