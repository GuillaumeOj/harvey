//! The export on disk: written next to its final name as `<name>.partial`, renamed once complete.

use std::fmt;
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};

use harvey_core::backup::export::{ExportFile, ExportFormat, ExportTarget};

use super::picker::Destination;

/// How many names are tried (`-2`, `-3`, …) before giving up.
const MAX_NAMES: u32 = 1000;

/// Writes an export to a [`Destination`].
///
/// JSON: the final name is the one the user picked. A file that the panel asked to replace stays untouched until the new
/// one is complete. CSV: a new folder. Nothing else is ever replaced: `-2`, `-3`, … is appended when the name is taken.
/// An existing `.partial` (left by a crash) is never written to.
pub struct DiskTarget {
    destination: Destination,
    /// The final path, set by `commit`.
    written: Arc<OnceLock<PathBuf>>,
    /// What this target created and has not renamed yet.
    partial: Option<PathBuf>,
    /// The file being written.
    file: Option<File>,
}

impl fmt::Debug for DiskTarget {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("DiskTarget").finish_non_exhaustive()
    }
}

impl DiskTarget {
    /// The target, and where to read the final path once the export is complete.
    pub fn new(destination: Destination) -> (Self, Arc<OnceLock<PathBuf>>) {
        let written = Arc::new(OnceLock::new());
        let target = Self {
            destination,
            written: Arc::clone(&written),
            partial: None,
            file: None,
        };
        (target, written)
    }

    fn path(&self, name: &str) -> PathBuf {
        self.destination.folder.join(name)
    }

    /// The partial JSON file.
    fn create_file(&mut self) -> io::Result<()> {
        for n in 1..=MAX_NAMES {
            let path = self.path(&partial(&numbered(&self.destination.name, n)));
            match new_file(&path) {
                Ok(file) => {
                    self.partial = Some(path);
                    self.file = Some(file);
                    return Ok(());
                }
                Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
                Err(e) => return Err(e),
            }
        }
        Err(ErrorKind::AlreadyExists.into())
    }

    /// The partial CSV folder, at the first name that is free with and without `.partial`.
    fn create_folder(&self) -> io::Result<PathBuf> {
        for n in 1..=MAX_NAMES {
            let name = numbered(&self.destination.name, n);
            if exists(&self.path(&name))? {
                continue;
            }
            let path = self.path(&partial(&name));
            match DirBuilder::new().mode(0o700).create(&path) {
                Ok(()) => return Ok(path),
                Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
                Err(e) => return Err(e),
            }
        }
        Err(ErrorKind::AlreadyExists.into())
    }

    fn complete_file(&mut self) -> io::Result<()> {
        self.file.take().map_or(Ok(()), |file| sync(&file))
    }

    /// Gives the partial its final name.
    fn publish(&self, partial: &Path) -> io::Result<PathBuf> {
        if self.destination.replace {
            let path = self.path(&self.destination.name);
            fs::rename(partial, &path)?;
            return Ok(path);
        }
        // The name was free when it was picked, or when the export started: look again.
        for n in 1..=MAX_NAMES {
            let path = self.path(&numbered(&self.destination.name, n));
            if !exists(&path)? {
                fs::rename(partial, &path)?;
                return Ok(path);
            }
        }
        Err(ErrorKind::AlreadyExists.into())
    }
}

impl ExportTarget for DiskTarget {
    fn create(&mut self, file: &ExportFile) -> io::Result<()> {
        self.complete_file()?;
        let Some(name) = file.file_name() else {
            return self.create_file();
        };
        let folder = match &self.partial {
            Some(folder) => folder,
            None => self.partial.insert(self.create_folder()?),
        };
        self.file = Some(new_file(&folder.join(name))?);
        Ok(())
    }

    fn write(&mut self, chunk: &[u8]) -> io::Result<()> {
        self.file
            .as_mut()
            .ok_or(ErrorKind::InvalidInput)?
            .write_all(chunk)
    }

    fn commit(&mut self) -> io::Result<()> {
        self.complete_file()?;
        let partial = self.partial.as_ref().ok_or(ErrorKind::InvalidInput)?;
        let path = self.publish(partial)?;
        self.partial = None;
        let _ = self.written.set(path);
        Ok(())
    }

    fn abort(&mut self) {
        self.file = None;
        let Some(partial) = self.partial.take() else {
            return;
        };
        let removed = match self.destination.format {
            ExportFormat::Json => fs::remove_file(&partial),
            ExportFormat::Csv => fs::remove_dir_all(&partial),
        };
        if let Err(e) = removed {
            tracing::warn!(kind = ?e.kind(), "a partial export could not be deleted");
        }
    }
}

/// The [`DiskTarget`] of the running export, shared with the app: a quit kills the writing thread, so it calls
/// [`abort`](ExportTarget::abort) on its own clone first. A clone is the same target.
///
/// Every call holds the lock to its end. An abort from another thread therefore waits for the write, the commit or the
/// abort under way, and after it nothing more is written. After a commit it deletes nothing.
#[derive(Debug, Clone)]
pub struct SharedTarget(Arc<Mutex<Option<DiskTarget>>>);

impl SharedTarget {
    pub fn new(target: DiskTarget) -> Self {
        Self(Arc::new(Mutex::new(Some(target))))
    }

    /// `None` once aborted.
    fn target(&self) -> MutexGuard<'_, Option<DiskTarget>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn run(&self, call: impl FnOnce(&mut DiskTarget) -> io::Result<()>) -> io::Result<()> {
        match self.target().as_mut() {
            Some(target) => call(target),
            None => Err(io::Error::other("aborted")),
        }
    }
}

impl ExportTarget for SharedTarget {
    fn create(&mut self, file: &ExportFile) -> io::Result<()> {
        self.run(|target| target.create(file))
    }

    fn write(&mut self, chunk: &[u8]) -> io::Result<()> {
        self.run(|target| target.write(chunk))
    }

    fn commit(&mut self) -> io::Result<()> {
        self.run(DiskTarget::commit)
    }

    fn abort(&mut self) {
        let mut slot = self.target();
        if let Some(mut target) = slot.take() {
            target.abort();
        }
    }
}

fn new_file(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
}

/// Whether something has this name, a broken symlink included.
fn exists(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

/// Flushes `file` to the disk. Some network volumes have no such call: the file is then as safe as it can be.
fn sync(file: &File) -> io::Result<()> {
    match file.sync_all() {
        Err(e) if unsupported(&e) => Ok(()),
        result => result,
    }
}

fn unsupported(e: &io::Error) -> bool {
    e.raw_os_error().is_some_and(|code| {
        [libc::ENOTSUP, libc::EOPNOTSUPP, libc::ENOTTY, libc::EINVAL].contains(&code)
    })
}

fn partial(name: &str) -> String {
    format!("{name}.partial")
}

/// `name` for `n` = 1, else `-n` before the `.json` extension or at the end.
fn numbered(name: &str, n: u32) -> String {
    if n == 1 {
        return name.to_owned();
    }
    match name.strip_suffix(".json") {
        Some(stem) => format!("{stem}-{n}.json"),
        None => format!("{name}-{n}"),
    }
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use tempfile::TempDir;

    use super::*;

    fn target(tmp: &TempDir, format: ExportFormat) -> (DiskTarget, Arc<OnceLock<PathBuf>>) {
        DiskTarget::new(Destination {
            folder: tmp.path().to_owned(),
            name: match format {
                ExportFormat::Json => "x.json".into(),
                ExportFormat::Csv => "x".into(),
            },
            format,
            replace: format == ExportFormat::Json,
        })
    }

    fn names(folder: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(folder)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    fn mode(path: &Path) -> u32 {
        fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    fn table(name: &str) -> ExportFile {
        ExportFile::Table(name.into())
    }

    #[test]
    fn json_is_partial_then_renamed_and_private() {
        let tmp = tempfile::tempdir().unwrap();
        let (mut t, written) = target(&tmp, ExportFormat::Json);
        t.create(&ExportFile::Json).unwrap();
        t.write(b"{").unwrap();
        t.write(b"}").unwrap();
        assert_eq!(names(tmp.path()), ["x.json.partial"]);
        assert_eq!(written.get(), None);
        t.commit().unwrap();
        assert_eq!(names(tmp.path()), ["x.json"]);
        let path = tmp.path().join("x.json");
        assert_eq!(written.get(), Some(&path));
        assert_eq!(fs::read(&path).unwrap(), b"{}");
        assert_eq!(mode(&path), 0o600);
    }

    #[test]
    fn an_existing_json_is_replaced_only_at_the_end() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("x.json");
        fs::write(&path, "old").unwrap();
        let (mut t, _) = target(&tmp, ExportFormat::Json);
        t.create(&ExportFile::Json).unwrap();
        t.write(b"new").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"old");
        t.abort();
        assert_eq!(names(tmp.path()), ["x.json"]);
        assert_eq!(fs::read(&path).unwrap(), b"old");

        let (mut t, _) = target(&tmp, ExportFormat::Json);
        t.create(&ExportFile::Json).unwrap();
        t.write(b"new").unwrap();
        t.commit().unwrap();
        assert_eq!(names(tmp.path()), ["x.json"]);
        assert_eq!(fs::read(&path).unwrap(), b"new");
    }

    #[test]
    fn a_json_that_appeared_after_the_panel_is_not_replaced() {
        let tmp = tempfile::tempdir().unwrap();
        let (mut t, written) = target(&tmp, ExportFormat::Json);
        t.destination.replace = false;
        t.create(&ExportFile::Json).unwrap();
        t.write(b"new").unwrap();
        fs::write(tmp.path().join("x.json"), "other").unwrap();
        t.commit().unwrap();
        assert_eq!(names(tmp.path()), ["x-2.json", "x.json"]);
        assert_eq!(fs::read(tmp.path().join("x.json")).unwrap(), b"other");
        assert_eq!(written.get(), Some(&tmp.path().join("x-2.json")));
    }

    #[test]
    fn a_partial_left_by_a_crash_is_kept() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("x.json.partial"), "crash").unwrap();
        let (mut t, _) = target(&tmp, ExportFormat::Json);
        t.create(&ExportFile::Json).unwrap();
        assert_eq!(names(tmp.path()), ["x-2.json.partial", "x.json.partial"]);
        t.commit().unwrap();
        assert_eq!(names(tmp.path()), ["x.json", "x.json.partial"]);
        assert_eq!(
            fs::read(tmp.path().join("x.json.partial")).unwrap(),
            b"crash"
        );
    }

    #[test]
    fn csv_is_a_private_folder_renamed_at_the_end() {
        let tmp = tempfile::tempdir().unwrap();
        let (mut t, written) = target(&tmp, ExportFormat::Csv);
        t.create(&table("a")).unwrap();
        t.write(b"1").unwrap();
        t.create(&ExportFile::Manifest).unwrap();
        t.write(b"{}").unwrap();
        assert_eq!(names(tmp.path()), ["x.partial"]);
        t.commit().unwrap();
        assert_eq!(names(tmp.path()), ["x"]);
        let folder = tmp.path().join("x");
        assert_eq!(written.get(), Some(&folder));
        assert_eq!(names(&folder), ["a.csv", "manifest.json"]);
        assert_eq!(fs::read(folder.join("a.csv")).unwrap(), b"1");
        assert_eq!(mode(&folder), 0o700);
        assert_eq!(mode(&folder.join("a.csv")), 0o600);
    }

    #[test]
    fn a_taken_csv_name_gets_a_number() {
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir(tmp.path().join("x")).unwrap();
        fs::create_dir(tmp.path().join("x-2.partial")).unwrap();
        let (mut t, _) = target(&tmp, ExportFormat::Csv);
        t.create(&table("a")).unwrap();
        assert_eq!(names(tmp.path()), ["x", "x-2.partial", "x-3.partial"]);
        // Taken while the export ran.
        t.commit().unwrap();
        assert_eq!(names(tmp.path()), ["x", "x-2", "x-2.partial"]);
        assert_eq!(names(&tmp.path().join("x-2")), ["a.csv"]);
    }

    #[test]
    fn a_csv_name_taken_during_the_export_is_not_replaced() {
        let tmp = tempfile::tempdir().unwrap();
        let (mut t, written) = target(&tmp, ExportFormat::Csv);
        t.create(&table("a")).unwrap();
        fs::create_dir(tmp.path().join("x")).unwrap();
        t.commit().unwrap();
        assert_eq!(names(tmp.path()), ["x", "x-2"]);
        assert!(names(&tmp.path().join("x")).is_empty());
        assert_eq!(written.get(), Some(&tmp.path().join("x-2")));
    }

    #[test]
    fn abort_deletes_what_was_written() {
        let tmp = tempfile::tempdir().unwrap();
        for format in [ExportFormat::Json, ExportFormat::Csv] {
            // Before any file: nothing to delete.
            let (mut t, _) = target(&tmp, format);
            t.abort();
            let (mut t, written) = target(&tmp, format);
            match format {
                ExportFormat::Json => t.create(&ExportFile::Json).unwrap(),
                ExportFormat::Csv => {
                    t.create(&table("a")).unwrap();
                    t.create(&table("b")).unwrap();
                }
            }
            t.write(b"x").unwrap();
            t.abort();
            // A partial that is already gone is not an error.
            t.abort();
            assert!(names(tmp.path()).is_empty(), "{format:?}");
            assert_eq!(written.get(), None);
        }
    }

    #[test]
    fn an_abort_from_the_app_deletes_the_partial_and_stops_the_writer() {
        let tmp = tempfile::tempdir().unwrap();
        for (format, file) in [
            (ExportFormat::Json, ExportFile::Json),
            (ExportFormat::Csv, table("a")),
        ] {
            let (t, written) = target(&tmp, format);
            let mut writer = SharedTarget::new(t);
            let mut app = writer.clone();
            writer.create(&file).unwrap();
            writer.write(b"x").unwrap();
            assert_eq!(names(tmp.path()).len(), 1);
            app.abort();
            assert!(names(tmp.path()).is_empty(), "{format:?}");
            // The writer goes on until the process ends: it must not start again.
            assert!(writer.write(b"x").is_err());
            assert!(writer.create(&file).is_err());
            assert!(writer.commit().is_err());
            writer.abort();
            assert!(names(tmp.path()).is_empty(), "{format:?}");
            assert_eq!(written.get(), None);
        }
    }

    #[test]
    fn an_abort_from_the_app_keeps_a_committed_export() {
        let tmp = tempfile::tempdir().unwrap();
        let (t, _) = target(&tmp, ExportFormat::Json);
        let mut writer = SharedTarget::new(t);
        let mut app = writer.clone();
        writer.create(&ExportFile::Json).unwrap();
        writer.commit().unwrap();
        app.abort();
        assert_eq!(names(tmp.path()), ["x.json"]);
    }

    #[test]
    fn a_failed_rename_leaves_the_partial_to_abort() {
        let tmp = tempfile::tempdir().unwrap();
        // A folder cannot be replaced by a file.
        fs::create_dir(tmp.path().join("x.json")).unwrap();
        let (mut t, written) = target(&tmp, ExportFormat::Json);
        t.create(&ExportFile::Json).unwrap();
        assert!(t.commit().is_err());
        t.abort();
        assert_eq!(names(tmp.path()), ["x.json"]);
        assert_eq!(written.get(), None);
    }

    #[test]
    fn a_missing_folder_is_reported_by_kind() {
        let tmp = tempfile::tempdir().unwrap();
        for (format, file) in [
            (ExportFormat::Json, ExportFile::Json),
            (ExportFormat::Csv, table("a")),
        ] {
            let (mut t, _) = target(&tmp, format);
            t.destination.folder = tmp.path().join("absent");
            assert_eq!(t.create(&file).unwrap_err().kind(), ErrorKind::NotFound);
        }
    }

    #[test]
    fn calls_out_of_order_are_errors_not_panics() {
        let tmp = tempfile::tempdir().unwrap();
        let (mut t, _) = target(&tmp, ExportFormat::Json);
        assert_eq!(t.write(b"x").unwrap_err().kind(), ErrorKind::InvalidInput);
        assert_eq!(t.commit().unwrap_err().kind(), ErrorKind::InvalidInput);
        assert_eq!(format!("{t:?}"), "DiskTarget { .. }");
    }

    #[test]
    fn a_volume_without_sync_is_accepted() {
        assert!(unsupported(&io::Error::from_raw_os_error(libc::ENOTSUP)));
        assert!(!unsupported(&io::Error::from_raw_os_error(libc::EIO)));
        assert!(!unsupported(&ErrorKind::StorageFull.into()));
    }
}
