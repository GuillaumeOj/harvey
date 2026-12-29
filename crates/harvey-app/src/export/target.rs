//! The export on disk: written next to its final name as `<name>.partial`, renamed once complete. A name too long for
//! that suffix is shortened in the partial only.

use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use harvey_core::backup::export::{ExportFile, ExportFormat, ExportTarget};

use super::picker::Destination;

/// How many names are tried (`-2`, `-3`, …) before giving up.
const MAX_NAMES: u32 = 1000;

/// A name of this many bytes is accepted by the usual file systems. APFS counts characters, so it takes longer ones.
const NAME_MAX: usize = 255;

/// Writes an export to a [`Destination`].
///
/// JSON: the final name is the one the user picked. A file that the panel asked to replace stays untouched until the new
/// one is complete. CSV: a new folder. Nothing else is ever replaced: `-2`, `-3`, … is added when the name is taken.
/// An existing `.partial` (left by a crash) is never written to.
pub struct DiskTarget {
    destination: Destination,
    /// The final path, set by `commit`.
    written: Option<PathBuf>,
    /// What this target created and has not renamed yet.
    partial: Option<PathBuf>,
    /// The file being written.
    file: Option<File>,
}

impl DiskTarget {
    pub fn new(destination: Destination) -> Self {
        Self {
            destination,
            written: None,
            partial: None,
            file: None,
        }
    }

    fn path(&self, name: &str) -> PathBuf {
        self.destination.folder.join(name)
    }

    /// The `n`th final path, when nothing has it: `AlreadyExists` otherwise. The first name is the picked one; a
    /// numbered one that the file system finds too long loses the end of its stem.
    fn free_final_path(&self, n: u32) -> io::Result<PathBuf> {
        let (stem, suffix) = numbered(&self.destination.name, n);
        let mut stem = stem.to_owned();
        loop {
            let path = self.path(&format!("{stem}{suffix}"));
            match refuse_existing(&path) {
                Err(e)
                    if e.kind() == ErrorKind::InvalidFilename && n > 1 && stem.pop().is_some() => {}
                result => return result.map(|()| path),
            }
        }
    }

    /// The `n`th partial path. Its name is at most [`NAME_MAX`] bytes, whatever the length of the picked one.
    fn partial_path(&self, n: u32) -> PathBuf {
        let (stem, suffix) = numbered(&self.destination.name, n);
        let suffix = format!("{suffix}.partial");
        let mut end = stem.len().min(NAME_MAX.saturating_sub(suffix.len()));
        while !stem.is_char_boundary(end) {
            end -= 1;
        }
        self.path(&format!("{}{suffix}", &stem[..end]))
    }

    /// The first `n` that `attempt` accepts: it answers `AlreadyExists` for a name that is taken.
    fn first_free<T>(&self, attempt: impl Fn(u32) -> io::Result<T>) -> io::Result<T> {
        for n in 1..=MAX_NAMES {
            match attempt(n) {
                Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
                result => return result,
            }
        }
        Err(ErrorKind::AlreadyExists.into())
    }

    /// The partial JSON file.
    fn create_file(&mut self) -> io::Result<()> {
        let (path, file) = self.first_free(|n| {
            let path = self.partial_path(n);
            new_file(&path).map(|file| (path, file))
        })?;
        self.partial = Some(path);
        self.file = Some(file);
        Ok(())
    }

    /// The partial CSV folder, at the first name that is free with and without `.partial`.
    fn create_folder(&self) -> io::Result<PathBuf> {
        self.first_free(|n| {
            self.free_final_path(n)?;
            let path = self.partial_path(n);
            DirBuilder::new().mode(0o700).create(&path)?;
            Ok(path)
        })
    }

    /// Gives the partial its final name.
    fn publish(&self, partial: &Path) -> io::Result<PathBuf> {
        if self.destination.replace {
            let path = self.path(&self.destination.name);
            fs::rename(partial, &path)?;
            return Ok(path);
        }
        // The name was free when it was picked, or when the export started: look again.
        self.first_free(|n| {
            let path = self.free_final_path(n)?;
            fs::rename(partial, &path)?;
            Ok(path)
        })
    }
}

impl ExportTarget for DiskTarget {
    fn create(&mut self, file: &ExportFile) -> io::Result<()> {
        self.file = None;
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
        self.file = None;
        let partial = self.partial.as_ref().ok_or(ErrorKind::InvalidInput)?;
        // Flushed here, not file by file: by now the database snapshot is released.
        if self.destination.format == ExportFormat::Csv {
            for entry in fs::read_dir(partial)? {
                sync(&entry?.path())?;
            }
            sync_folder(partial);
        } else {
            sync(partial)?;
        }
        self.written = Some(self.publish(partial)?);
        self.partial = None;
        // So that the new name is on the disk too.
        sync_folder(&self.destination.folder);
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
#[derive(Clone)]
pub struct SharedTarget(Arc<Mutex<Option<DiskTarget>>>);

impl SharedTarget {
    pub fn new(target: DiskTarget) -> Self {
        Self(Arc::new(Mutex::new(Some(target))))
    }

    /// Where the complete export is; `None` before the commit.
    pub fn written(&self) -> Option<PathBuf> {
        self.target().as_ref()?.written.clone()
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

/// `AlreadyExists` when something has this name, a broken symlink included.
fn refuse_existing(path: &Path) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(_) => Err(ErrorKind::AlreadyExists.into()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

/// Flushes the file at `path` to the disk. Some network volumes have no such call: the file is then as safe as it can be.
fn sync(path: &Path) -> io::Result<()> {
    match File::open(path)?.sync_all() {
        Err(e) if unsupported(&e) => Ok(()),
        result => result,
    }
}

/// [`sync`] for the list of names in a folder. Best effort: the files are already flushed.
fn sync_folder(path: &Path) {
    if let Err(e) = sync(path) {
        tracing::warn!(kind = ?e.kind(), "export.folder_not_synced");
    }
}

fn unsupported(e: &io::Error) -> bool {
    e.raw_os_error().is_some_and(|code| {
        [libc::ENOTSUP, libc::EOPNOTSUPP, libc::ENOTTY, libc::EINVAL].contains(&code)
    })
}

/// The `n`th variant of `name`, as a stem and what follows it: `-n` (for `n` over 1), then the `.json` extension of
/// `name`, whatever its case, when it has one.
fn numbered(name: &str, n: u32) -> (&str, String) {
    let cut = name.len().saturating_sub(".json".len());
    let (stem, extension) = match name.split_at_checked(cut) {
        Some((stem, extension)) if extension.eq_ignore_ascii_case(".json") => (stem, extension),
        _ => (name, ""),
    };
    let number = if n == 1 {
        String::new()
    } else {
        format!("-{n}")
    };
    (stem, format!("{number}{extension}"))
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use tempfile::TempDir;

    use super::*;

    fn target(tmp: &TempDir, format: ExportFormat) -> DiskTarget {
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
        let mut t = target(&tmp, ExportFormat::Json);
        t.create(&ExportFile::Json).unwrap();
        t.write(b"{").unwrap();
        t.write(b"}").unwrap();
        assert_eq!(names(tmp.path()), ["x.json.partial"]);
        assert_eq!(t.written, None);
        t.commit().unwrap();
        assert_eq!(names(tmp.path()), ["x.json"]);
        let path = tmp.path().join("x.json");
        assert_eq!(t.written, Some(path.clone()));
        assert_eq!(fs::read(&path).unwrap(), b"{}");
        assert_eq!(mode(&path), 0o600);
    }

    #[test]
    fn an_existing_json_is_replaced_only_at_the_end() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("x.json");
        fs::write(&path, "old").unwrap();
        let mut t = target(&tmp, ExportFormat::Json);
        t.create(&ExportFile::Json).unwrap();
        t.write(b"new").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"old");
        t.abort();
        assert_eq!(names(tmp.path()), ["x.json"]);
        assert_eq!(fs::read(&path).unwrap(), b"old");

        let mut t = target(&tmp, ExportFormat::Json);
        t.create(&ExportFile::Json).unwrap();
        t.write(b"new").unwrap();
        t.commit().unwrap();
        assert_eq!(names(tmp.path()), ["x.json"]);
        assert_eq!(fs::read(&path).unwrap(), b"new");
    }

    #[test]
    fn a_json_that_appeared_after_the_panel_is_not_replaced() {
        let tmp = tempfile::tempdir().unwrap();
        let mut t = target(&tmp, ExportFormat::Json);
        t.destination.replace = false;
        t.create(&ExportFile::Json).unwrap();
        t.write(b"new").unwrap();
        fs::write(tmp.path().join("x.json"), "other").unwrap();
        t.commit().unwrap();
        assert_eq!(names(tmp.path()), ["x-2.json", "x.json"]);
        assert_eq!(fs::read(tmp.path().join("x.json")).unwrap(), b"other");
        assert_eq!(t.written, Some(tmp.path().join("x-2.json")));
    }

    #[test]
    fn a_partial_left_by_a_crash_is_kept() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("x.json.partial"), "crash").unwrap();
        let mut t = target(&tmp, ExportFormat::Json);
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
        let mut t = target(&tmp, ExportFormat::Csv);
        t.create(&table("a")).unwrap();
        t.write(b"1").unwrap();
        t.create(&ExportFile::Manifest).unwrap();
        t.write(b"{}").unwrap();
        assert_eq!(names(tmp.path()), ["x.partial"]);
        t.commit().unwrap();
        assert_eq!(names(tmp.path()), ["x"]);
        let folder = tmp.path().join("x");
        assert_eq!(t.written, Some(folder.clone()));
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
        let mut t = target(&tmp, ExportFormat::Csv);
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
        let mut t = target(&tmp, ExportFormat::Csv);
        t.create(&table("a")).unwrap();
        fs::create_dir(tmp.path().join("x")).unwrap();
        t.commit().unwrap();
        assert_eq!(names(tmp.path()), ["x", "x-2"]);
        assert!(names(&tmp.path().join("x")).is_empty());
        assert_eq!(t.written, Some(tmp.path().join("x-2")));
    }

    #[test]
    fn abort_deletes_what_was_written() {
        let tmp = tempfile::tempdir().unwrap();
        for format in [ExportFormat::Json, ExportFormat::Csv] {
            // Before any file: nothing to delete.
            let mut t = target(&tmp, format);
            t.abort();
            let mut t = target(&tmp, format);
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
            assert_eq!(t.written, None);
        }
    }

    #[test]
    fn an_abort_from_the_app_deletes_the_partial_and_stops_the_writer() {
        let tmp = tempfile::tempdir().unwrap();
        for (format, file) in [
            (ExportFormat::Json, ExportFile::Json),
            (ExportFormat::Csv, table("a")),
        ] {
            let t = target(&tmp, format);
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
            assert_eq!(writer.written(), None);
        }
    }

    #[test]
    fn an_abort_from_the_app_keeps_a_committed_export() {
        let tmp = tempfile::tempdir().unwrap();
        let t = target(&tmp, ExportFormat::Json);
        let mut writer = SharedTarget::new(t);
        let mut app = writer.clone();
        writer.create(&ExportFile::Json).unwrap();
        writer.commit().unwrap();
        assert_eq!(app.written(), Some(tmp.path().join("x.json")));
        app.abort();
        assert_eq!(names(tmp.path()), ["x.json"]);
    }

    #[test]
    fn a_failed_rename_leaves_the_partial_to_abort() {
        let tmp = tempfile::tempdir().unwrap();
        // A folder cannot be replaced by a file.
        fs::create_dir(tmp.path().join("x.json")).unwrap();
        let mut t = target(&tmp, ExportFormat::Json);
        t.create(&ExportFile::Json).unwrap();
        assert!(t.commit().is_err());
        t.abort();
        assert_eq!(names(tmp.path()), ["x.json"]);
        assert_eq!(t.written, None);
    }

    #[test]
    fn a_missing_folder_is_reported_by_kind() {
        let tmp = tempfile::tempdir().unwrap();
        for (format, file) in [
            (ExportFormat::Json, ExportFile::Json),
            (ExportFormat::Csv, table("a")),
        ] {
            let mut t = target(&tmp, format);
            t.destination.folder = tmp.path().join("absent");
            assert_eq!(t.create(&file).unwrap_err().kind(), ErrorKind::NotFound);
        }
    }

    fn json_named(tmp: &TempDir, name: &str) -> DiskTarget {
        let mut t = target(tmp, ExportFormat::Json);
        t.destination.name = name.into();
        t.destination.replace = false;
        t
    }

    fn export(t: &mut DiskTarget) -> PathBuf {
        t.create(&ExportFile::Json).unwrap();
        t.commit().unwrap();
        t.written.clone().unwrap()
    }

    /// A `.json` name of `bytes` bytes, made of `unit`, padded with `x`.
    fn long_name(unit: &str, bytes: usize) -> String {
        let room = bytes - ".json".len();
        let stem = unit.repeat(room / unit.len());
        format!("{stem}{}.json", "x".repeat(room % unit.len()))
    }

    #[test]
    fn a_long_name_is_shortened_in_the_partial_only() {
        // `é` is two bytes, so some cuts fall inside one.
        for unit in ["a", "é"] {
            for bytes in [NAME_MAX - ".partial".len() + 1, NAME_MAX - 1, NAME_MAX] {
                let tmp = tempfile::tempdir().unwrap();
                let name = long_name(unit, bytes);
                assert_eq!(name.len(), bytes);
                let mut t = json_named(&tmp, &name);
                t.create(&ExportFile::Json).unwrap();
                let partials = names(tmp.path());
                assert!(partials[0].ends_with(".json.partial"), "{unit} {bytes}");
                assert!(partials[0].len() <= NAME_MAX);
                assert!(partials[0].len() >= NAME_MAX - 1);
                t.commit().unwrap();
                assert_eq!(names(tmp.path()), [name]);
            }
        }
    }

    #[test]
    fn a_number_shortens_a_long_name() {
        for unit in ["a", "é"] {
            let tmp = tempfile::tempdir().unwrap();
            let name = long_name(unit, NAME_MAX);
            fs::write(tmp.path().join(&name), "other").unwrap();
            let written = export(&mut json_named(&tmp, &name));
            let second = written.file_name().unwrap().to_str().unwrap();
            assert!(second.ends_with("-2.json"), "{second}");
            assert!(second.len() <= NAME_MAX || cfg!(target_os = "macos"));
            assert_eq!(fs::read(tmp.path().join(&name)).unwrap(), b"other");
            assert_eq!(names(tmp.path()).len(), 2);
        }
    }

    #[test]
    fn a_name_over_the_limit_fails_and_leaves_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        let mut t = json_named(&tmp, &long_name("a", NAME_MAX + 1));
        t.create(&ExportFile::Json).unwrap();
        assert_eq!(t.commit().unwrap_err().kind(), ErrorKind::InvalidFilename);
        t.abort();
        assert!(names(tmp.path()).is_empty());
    }

    /// The save panel accepts 255 characters, however many bytes they take.
    #[cfg(target_os = "macos")]
    #[test]
    fn an_accented_name_of_255_characters_is_kept_whole() {
        let tmp = tempfile::tempdir().unwrap();
        let name = format!("{}.json", "é".repeat(250));
        let mut t = json_named(&tmp, &name);
        t.create(&ExportFile::Json).unwrap();
        assert!(names(tmp.path())[0].len() <= NAME_MAX);
        t.commit().unwrap();
        assert_eq!(names(tmp.path()), [name.as_str()]);

        // Taken: the number takes the place of the last two characters.
        let written = export(&mut json_named(&tmp, &name));
        let second = format!("{}-2.json", "é".repeat(248));
        assert_eq!(written, tmp.path().join(second));
    }

    #[test]
    fn long_names_with_the_same_start_have_their_own_partial() {
        let tmp = tempfile::tempdir().unwrap();
        let start = "a".repeat(NAME_MAX - ".json".len() - 1);
        let mut first = json_named(&tmp, &format!("{start}b.json"));
        let mut second = json_named(&tmp, &format!("{start}c.json"));
        first.create(&ExportFile::Json).unwrap();
        first.write(b"b").unwrap();
        second.create(&ExportFile::Json).unwrap();
        second.write(b"c").unwrap();
        assert_eq!(names(tmp.path()).len(), 2);
        first.commit().unwrap();
        second.commit().unwrap();
        assert_eq!(
            names(tmp.path()),
            [format!("{start}b.json"), format!("{start}c.json")]
        );
        assert_eq!(fs::read(first.written.unwrap()).unwrap(), b"b");
        assert_eq!(fs::read(second.written.unwrap()).unwrap(), b"c");
    }

    #[test]
    fn the_number_goes_before_the_extension_in_any_case() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("x.JSON"), "other").unwrap();
        let written = export(&mut json_named(&tmp, "x.JSON"));
        assert_eq!(written, tmp.path().join("x-2.JSON"));
        for (name, numbered_twice) in [
            ("x.Json", "x-2.Json"),
            ("x.json.txt", "x.json.txt-2"),
            ("json", "json-2"),
            (".json", "-2.json"),
            ("ééé", "ééé-2"),
        ] {
            let (stem, suffix) = numbered(name, 2);
            assert_eq!(format!("{stem}{suffix}"), numbered_twice);
        }
    }

    #[test]
    fn a_folder_that_cannot_be_synced_does_not_fail_the_export() {
        for (format, file, expected) in [
            (ExportFormat::Json, ExportFile::Json, "x.json"),
            (ExportFormat::Csv, table("a"), "x"),
        ] {
            let tmp = tempfile::tempdir().unwrap();
            let set_mode = |mode| {
                fs::set_permissions(tmp.path(), fs::Permissions::from_mode(mode)).unwrap();
            };
            // Writable but not readable: files are created and renamed, the folder cannot be opened to sync it.
            set_mode(0o300);
            let synced = sync(tmp.path());
            let mut t = target(&tmp, format);
            let exported = t.create(&file).and_then(|()| t.commit());
            set_mode(0o700);
            assert_eq!(synced.unwrap_err().kind(), ErrorKind::PermissionDenied);
            exported.unwrap();
            assert_eq!(names(tmp.path()), [expected]);
        }
    }

    #[test]
    fn a_folder_can_be_synced() {
        sync(tempfile::tempdir().unwrap().path()).unwrap();
    }

    #[test]
    fn calls_out_of_order_are_errors_not_panics() {
        let tmp = tempfile::tempdir().unwrap();
        let mut t = target(&tmp, ExportFormat::Json);
        assert_eq!(t.write(b"x").unwrap_err().kind(), ErrorKind::InvalidInput);
        assert_eq!(t.commit().unwrap_err().kind(), ErrorKind::InvalidInput);
    }

    #[test]
    fn a_volume_without_sync_is_accepted() {
        assert!(unsupported(&io::Error::from_raw_os_error(libc::ENOTSUP)));
        assert!(!unsupported(&io::Error::from_raw_os_error(libc::EIO)));
        assert!(!unsupported(&ErrorKind::StorageFull.into()));
    }
}
