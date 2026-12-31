//! `backup-log.json`: what the backup attempts did (decisions 12 to 15 of #63). Outside the database, so that a restore
//! does not touch it.
//!
//! Format: `{ "version": 1, "entries": [ … ], "local_copy": { … }, "doubtful_copies": [ … ] }`, oldest entry
//! first, replaced whole through a temp file. A field that this version does not know is ignored, so that a downgrade
//! does not lose the log; an optional one is added without a new version. It holds no path and no folder name; the
//! backups' own file names are in it, but never in a log line or a `Debug`.

use std::collections::BTreeSet;
use std::fmt;
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

use harvey_db::DataDir;
use harvey_db::time::UtcInstant;
use serde::{Deserialize, Serialize};

use crate::destination::{BackupName, DestinationError, WrittenBackup};
use crate::local_copy::LocalCopy;
use crate::snapshot::LiveDb;
use crate::sys::sync_file;

const VERSION: u32 = 1;
/// Entries without a file that are kept, those of a pruned file included. Those with one stay as long as their file (#64).
const MAX_WITHOUT_FILE: usize = 200;
const FAILED_PREFIX: &str = "failed:";

/// What started an attempt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackupTrigger {
    Launch,
    Interval,
    Quit,
    Manual,
}

/// How an attempt ended. Text form: `ok`, `skipped_no_change` or `failed:<key>`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(into = "String", try_from = "String")]
pub enum BackupOutcome {
    Ok,
    /// Nothing changed since the last backup, which is still there.
    SkippedNoChange,
    Failed(BackupFailure),
}

/// Not the text of a [`BackupOutcome`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("invalid backup outcome")]
pub struct OutcomeInvalid;

impl fmt::Display for BackupOutcome {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Ok => f.write_str("ok"),
            Self::SkippedNoChange => f.write_str("skipped_no_change"),
            Self::Failed(failure) => write!(f, "{FAILED_PREFIX}{}", failure.key()),
        }
    }
}

impl From<BackupOutcome> for String {
    fn from(outcome: BackupOutcome) -> Self {
        outcome.to_string()
    }
}

impl TryFrom<String> for BackupOutcome {
    type Error = OutcomeInvalid;

    fn try_from(text: String) -> Result<Self, OutcomeInvalid> {
        match text.as_str() {
            "ok" => Ok(Self::Ok),
            "skipped_no_change" => Ok(Self::SkippedNoChange),
            other => {
                let key = other.strip_prefix(FAILED_PREFIX).ok_or(OutcomeInvalid)?;
                // A key of a later version is still a failure: no reason to lose the whole log.
                Ok(Self::Failed(
                    BackupFailure::from_key(key).unwrap_or(BackupFailure::Unexpected),
                ))
            }
        }
    }
}

/// Why an attempt failed: a closed set, each with its message [`key`](Self::key).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackupFailure {
    /// Missing, unmounted, or moved to the Trash.
    FolderUnreachable,
    FolderNotWritable,
    /// The disk of the folder.
    DiskFull,
    /// Other programs kept the folder.
    DestinationBusy,
    WriteFailed,
    /// What was read back was different. The file was deleted.
    VerificationFailed,
    /// The key store has no key, or refused it.
    KeyUnavailable,
    /// The copy of the database is corrupt.
    IntegrityFailed,
    TooLarge,
    /// The local disk, or a database that is busy or in maintenance.
    SnapshotFailed,
    /// The app ended during the attempt.
    Interrupted,
    Unexpected,
}

impl BackupFailure {
    pub const ALL: [Self; 12] = [
        Self::FolderUnreachable,
        Self::FolderNotWritable,
        Self::DiskFull,
        Self::DestinationBusy,
        Self::WriteFailed,
        Self::VerificationFailed,
        Self::KeyUnavailable,
        Self::IntegrityFailed,
        Self::TooLarge,
        Self::SnapshotFailed,
        Self::Interrupted,
        Self::Unexpected,
    ];

    #[must_use]
    pub const fn key(self) -> &'static str {
        match self {
            Self::FolderUnreachable => "backup.folder_unreachable",
            Self::FolderNotWritable => "backup.folder_not_writable",
            Self::DiskFull => "backup.disk_full",
            Self::DestinationBusy => "backup.destination_busy",
            Self::WriteFailed => "backup.write_failed",
            Self::VerificationFailed => "backup.verification_failed",
            Self::KeyUnavailable => "backup.key_unavailable",
            Self::IntegrityFailed => "backup.integrity_failed",
            Self::TooLarge => "backup.too_large",
            Self::SnapshotFailed => "backup.snapshot_failed",
            Self::Interrupted => "backup.interrupted",
            Self::Unexpected => "backup.failed",
        }
    }

    fn from_key(key: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|failure| failure.key() == key)
    }
}

impl From<DestinationError> for BackupFailure {
    fn from(e: DestinationError) -> Self {
        match e {
            // During a backup, a folder that would be refused is one that went away.
            DestinationError::FolderUnreachable
            | DestinationError::FolderInContainer
            | DestinationError::FolderInTrash => Self::FolderUnreachable,
            DestinationError::FolderNotWritable => Self::FolderNotWritable,
            DestinationError::DiskFull => Self::DiskFull,
            DestinationError::Busy => Self::DestinationBusy,
            DestinationError::SourceUnreadable => Self::SnapshotFailed,
            DestinationError::WriteFailed => Self::WriteFailed,
            DestinationError::VerificationFailed => Self::VerificationFailed,
        }
    }
}

/// One attempt.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupLogEntry {
    pub trigger: BackupTrigger,
    pub started_at: UtcInstant,
    /// `None` while it runs, and when it was interrupted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<UtcInstant>,
    /// `None` while it runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<BackupOutcome>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<WrittenBackup>,
    /// When Harvey deleted [`file`](Self::file) to make room (#64): the entry stays, as history.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pruned_at: Option<UtcInstant>,
    /// With [`generation`](Self::generation), what the next attempt compares to tell whether anything changed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_change_log_id: Option<i64>,
    /// The database's [`Generation`](harvey_db::Generation).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub generation: Option<i64>,
    /// `None` when the attempt did not get to check the live database.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub live_db: Option<LiveDb>,
}

impl BackupLogEntry {
    fn started(trigger: BackupTrigger, at: UtcInstant) -> Self {
        Self {
            trigger,
            started_at: at,
            finished_at: None,
            outcome: None,
            file: None,
            pruned_at: None,
            last_change_log_id: None,
            generation: None,
            live_db: None,
        }
    }

    /// When it ended, or started if it was interrupted.
    #[must_use]
    pub fn ended_at(&self) -> UtcInstant {
        self.finished_at.unwrap_or(self.started_at)
    }

    /// The backup it wrote, unless Harvey has deleted it since. The user may have.
    #[must_use]
    pub fn unpruned_file(&self) -> Option<&WrittenBackup> {
        self.file.as_ref().filter(|_| self.pruned_at.is_none())
    }
}

/// The attempt that [`BackupLog::start`] opened, the last entry, to complete it. Not `Clone`: an attempt ends once.
#[derive(Debug)]
pub struct OpenAttempt(());

#[derive(Debug, Serialize, Deserialize)]
struct Document {
    version: u32,
    entries: Vec<BackupLogEntry>,
    /// The last regular copy in `snapshots/` (#64). It is no backup, so it has no entry.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    local_copy: Option<LocalCopy>,
    /// The regular copies made while the live database was damaged, which the rotation counts apart. A copy that is not
    /// here counts as sound.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    doubtful_copies: BTreeSet<BackupName>,
}

impl Default for Document {
    fn default() -> Self {
        Self {
            version: VERSION,
            entries: Vec::new(),
            local_copy: None,
            doubtful_copies: BTreeSet::new(),
        }
    }
}

/// The attempts, oldest first, and their file. The app holds one: a second one would write over its changes.
///
/// It never fails: a log that cannot be read starts again, one that cannot be written goes on in memory, and both leave
/// a warning. A backup matters more than its record. Calls do short file work on the local disk.
pub struct BackupLog {
    path: PathBuf,
    document: Document,
}

/// No path.
impl fmt::Debug for BackupLog {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BackupLog")
            .field("entries", &self.document.entries)
            .finish_non_exhaustive()
    }
}

impl BackupLog {
    /// Reads the log of `data_dir`. Call it at startup, before any attempt: one that is still open there was cut off,
    /// and becomes [`BackupFailure::Interrupted`].
    ///
    /// A file that cannot be read, or that a later version wrote, is moved aside to
    /// `backup-log.json.corrupt-<UTC timestamp>`.
    #[must_use]
    pub fn load(data_dir: &DataDir, now: UtcInstant) -> Self {
        let path = data_dir.backup_log();
        let mut document = read(&path).unwrap_or_else(|kind| {
            tracing::warn!(
                ?kind,
                "backup log unreadable; moved aside, starting a new one"
            );
            if let Err(e) = fs::rename(&path, corrupt_path(&path, now)) {
                tracing::warn!(kind = ?e.kind(), "backup log cannot be moved aside");
            }
            Document::default()
        });
        for entry in &mut document.entries {
            entry
                .outcome
                .get_or_insert(BackupOutcome::Failed(BackupFailure::Interrupted));
        }
        Self { path, document }
    }

    /// Oldest first. The last one is open while an attempt runs.
    #[must_use]
    pub fn entries(&self) -> &[BackupLogEntry] {
        &self.document.entries
    }

    /// The last regular copy kept in `snapshots/`, if one was recorded. Its file may be gone.
    #[must_use]
    pub fn local_copy(&self) -> Option<&LocalCopy> {
        self.document.local_copy.as_ref()
    }

    /// Records `copy`, whose file is in place, instead of the one before, and in the same save whether it is `doubtful`:
    /// made while the live database was damaged. It may be called while an attempt is open.
    pub fn set_local_copy(&mut self, copy: LocalCopy, doubtful: bool) {
        // A name that was freed by hand may be taken again.
        if doubtful {
            self.document.doubtful_copies.insert(copy.name.clone());
        } else {
            self.document.doubtful_copies.remove(&copy.name);
        }
        self.document.local_copy = Some(copy);
        self.save();
    }

    /// The names of the regular copies recorded as doubtful.
    #[must_use]
    pub fn doubtful_copies(&self) -> &BTreeSet<BackupName> {
        &self.document.doubtful_copies
    }

    /// Drops the doubtful names whose file is gone from the `snapshots/` of `data_dir`, so that the record does not grow
    /// for ever. A file that cannot be asked about stays. Blocking.
    pub fn forget_missing_copies(&mut self, data_dir: &DataDir) {
        let dir = data_dir.snapshots_dir();
        let before = self.document.doubtful_copies.len();
        self.document.doubtful_copies.retain(|name| {
            let found = fs::symlink_metadata(dir.join(name.file_name()));
            !found.is_err_and(|e| e.kind() == ErrorKind::NotFound)
        });
        if self.document.doubtful_copies.len() != before {
            self.save();
        }
    }

    /// Records that an attempt starts, so that a crash leaves a trace. One at a time: complete it before the next.
    pub fn start(&mut self, trigger: BackupTrigger, now: UtcInstant) -> OpenAttempt {
        let entry = BackupLogEntry::started(trigger, now);
        self.document.entries.push(entry);
        self.save();
        OpenAttempt(())
    }

    /// Records the end of the attempt. `fill` sets what is known about it besides its dates and its outcome.
    #[allow(clippy::needless_pass_by_value)] // Used up: an attempt ends once.
    pub fn complete(
        &mut self,
        _attempt: OpenAttempt,
        outcome: BackupOutcome,
        now: UtcInstant,
        fill: impl FnOnce(&mut BackupLogEntry),
    ) {
        if let Some(entry) = self.document.entries.last_mut() {
            fill(entry);
            entry.finished_at = Some(now);
            entry.outcome = Some(outcome);
        }
        self.save();
    }

    /// Records that the files `names` were deleted at `now`, as [`Destination::delete`](crate::Destination::delete)
    /// returned them. A name that the log does not know changes nothing. It may be called while an attempt is open.
    pub fn mark_pruned(&mut self, names: &[BackupName], now: UtcInstant) {
        let mut changed = false;
        for entry in &mut self.document.entries {
            if entry
                .unpruned_file()
                .is_some_and(|file| names.contains(&file.name))
            {
                entry.pruned_at = Some(now);
                changed = true;
            }
        }
        if changed {
            self.save();
        }
    }

    fn save(&mut self) {
        self.drop_oldest_without_file();
        let written = serde_json::to_vec_pretty(&self.document)
            .map_err(io::Error::from)
            .and_then(|json| replace(&self.path, &json));
        if let Err(e) = written {
            tracing::warn!(kind = ?e.kind(), "backup log not written");
        }
    }

    fn drop_oldest_without_file(&mut self) {
        let entries = &mut self.document.entries;
        let has_no_file = |entry: &BackupLogEntry| entry.unpruned_file().is_none();
        let without_file = entries.iter().filter(|e| has_no_file(e)).count();
        let mut excess = without_file.saturating_sub(MAX_WITHOUT_FILE);
        entries.retain(|entry| {
            let dropped = excess > 0 && has_no_file(entry);
            excess -= usize::from(dropped);
            !dropped
        });
    }
}

/// A missing file is an empty log. Errors are kinds only: serde's messages quote the content.
fn read(path: &Path) -> Result<Document, ErrorKind> {
    let json = match fs::read(path) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Document::default()),
        json => json.map_err(|e| e.kind())?,
    };
    match serde_json::from_slice::<Document>(&json) {
        Ok(document) if document.version == VERSION => Ok(document),
        _ => Err(ErrorKind::InvalidData),
    }
}

fn corrupt_path(path: &Path, now: UtcInstant) -> PathBuf {
    let stamp = now.as_timestamp().strftime("%Y%m%dT%H%M%S%.3fZ");
    sibling(path, &format!(".corrupt-{stamp}"))
}

fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}

/// Replaces `path` with a private file (0600) that holds `content`: always the old or the new one, never a mix.
fn replace(path: &Path, content: &[u8]) -> io::Result<()> {
    // One fixed name: only one process writes the log, and a crash leaves one file at most.
    let temp = sibling(path, ".tmp");
    let _ = fs::remove_file(&temp);
    let written = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&temp)
        .and_then(|mut file| {
            file.write_all(content)?;
            sync_file(&file)
        })
        .and_then(|()| fs::rename(&temp, path));
    if written.is_err() {
        let _ = fs::remove_file(&temp);
        return written;
    }
    // The new file is in place whatever this says.
    if let Some(dir) = path.parent() {
        let _ = File::open(dir).and_then(|dir| dir.sync_all());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use tempfile::TempDir;

    use super::*;

    const DAY: &str = "2026-12-01";

    fn at(time: &str) -> UtcInstant {
        format!("{DAY}T{time}.000Z").parse().unwrap()
    }

    fn data_dir() -> (TempDir, DataDir) {
        let root = tempfile::tempdir().unwrap();
        let dir = DataDir::from_path(root.path()).unwrap();
        (root, dir)
    }

    fn written() -> WrittenBackup {
        WrittenBackup {
            name: "Harvey-20261201-103045.harvey-backup".parse().unwrap(),
            created_at: at("09:30:45"),
            key_id: "0123456789abcdef".parse().unwrap(),
            size: 1234,
            sha256: "ab".repeat(32),
            verified: true,
        }
    }

    fn files(dir: &DataDir) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir.dir())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn an_attempt_is_recorded_from_start_to_end() {
        let (_root, dir) = data_dir();
        let mut log = BackupLog::load(&dir, at("09:00:00"));
        assert!(log.entries().is_empty());
        assert!(files(&dir).is_empty(), "loading writes nothing");

        let id = log.start(BackupTrigger::Manual, at("09:30:44"));
        assert_eq!(log.entries()[0].outcome, None);
        assert_eq!(files(&dir), ["backup-log.json"]);
        log.complete(id, BackupOutcome::Ok, at("09:31:00"), |entry| {
            entry.file = Some(written());
            entry.last_change_log_id = Some(42);
            entry.generation = Some(3);
            entry.live_db = Some(LiveDb::Ok);
        });
        let mode = fs::metadata(dir.backup_log()).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        assert_eq!(files(&dir), ["backup-log.json"]);

        let json: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.backup_log()).unwrap()).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "version": 1,
                "entries": [{
                    "trigger": "manual",
                    "started_at": "2026-12-01T09:30:44.000Z",
                    "finished_at": "2026-12-01T09:31:00.000Z",
                    "outcome": "ok",
                    "file": {
                        "name": "Harvey-20261201-103045.harvey-backup",
                        "created_at": "2026-12-01T09:30:45.000Z",
                        "key_id": "0123456789abcdef",
                        "size": 1234,
                        "sha256": "ab".repeat(32),
                        "verified": true,
                    },
                    "last_change_log_id": 42,
                    "generation": 3,
                    "live_db": "ok",
                }],
            })
        );
        let again = BackupLog::load(&dir, at("10:00:00"));
        assert_eq!(again.entries(), log.entries());
        assert_eq!(again.entries()[0].ended_at(), at("09:31:00"));
    }

    #[test]
    fn an_open_entry_was_interrupted() {
        let (_root, dir) = data_dir();
        let mut log = BackupLog::load(&dir, at("09:00:00"));
        log.start(BackupTrigger::Quit, at("09:30:00"));
        let log = BackupLog::load(&dir, at("10:00:00"));
        let [entry] = log.entries() else {
            panic!("one entry");
        };
        let interrupted = BackupOutcome::Failed(BackupFailure::Interrupted);
        assert_eq!(entry.outcome, Some(interrupted));
        assert_eq!(
            entry.outcome.unwrap().to_string(),
            "failed:backup.interrupted"
        );
        assert_eq!(
            (entry.finished_at, entry.ended_at()),
            (None, at("09:30:00"))
        );
    }

    #[test]
    fn an_unusable_file_is_moved_aside() {
        let entry = r#""trigger":"manual","started_at":"2026-12-01T09:30:44.000Z""#;
        for content in [
            "not json".to_owned(),
            "[]".to_owned(),
            r#"{"version":2,"entries":[]}"#.to_owned(),
            format!(r#"{{"version":1,"entries":[{{{entry},"outcome":"great"}}]}}"#),
            format!(
                r#"{{"version":1,"entries":[{{{entry},"file":{{"name":"../x","created_at":"2026-12-01T09:30:44.000Z",
                "key_id":"0123456789abcdef","size":1,"sha256":"","verified":true}}}}]}}"#
            ),
        ] {
            let (_root, dir) = data_dir();
            fs::write(dir.backup_log(), &content).unwrap();
            let mut log = BackupLog::load(&dir, at("09:00:00"));
            assert!(log.entries().is_empty());
            let aside = "backup-log.json.corrupt-20261201T090000.000Z";
            assert_eq!(files(&dir), [aside]);
            assert_eq!(fs::read_to_string(dir.dir().join(aside)).unwrap(), content);
            log.start(BackupTrigger::Launch, at("09:30:00"));
            assert_eq!(files(&dir), ["backup-log.json", aside]);
        }
    }

    #[test]
    fn a_log_that_cannot_be_written_goes_on_in_memory() {
        let (root, dir) = data_dir();
        let mut log = BackupLog::load(&dir, at("09:00:00"));
        // A directory where the file goes: the write succeeds, the rename does not.
        fs::create_dir_all(dir.backup_log().join("x")).unwrap();
        let id = log.start(BackupTrigger::Interval, at("09:30:00"));
        assert_eq!(files(&dir), ["backup-log.json"]);
        drop(root);
        log.complete(id, BackupOutcome::SkippedNoChange, at("09:31:00"), |_| {});
        assert_eq!(log.entries().len(), 1);
        assert_eq!(
            log.entries()[0].outcome,
            Some(BackupOutcome::SkippedNoChange)
        );
    }

    #[test]
    fn entries_with_a_file_are_all_kept() {
        let (_root, dir) = data_dir();
        let mut log = BackupLog::load(&dir, at("09:00:00"));
        let mut other = BackupLogEntry::started(BackupTrigger::Interval, at("08:00:00"));
        other.outcome = Some(BackupOutcome::SkippedNoChange);
        let with_file = BackupLogEntry {
            outcome: Some(BackupOutcome::Ok),
            file: Some(written()),
            ..other.clone()
        };
        for i in 0..250 {
            other.last_change_log_id = Some(i);
            log.document.entries.push(other.clone());
            log.document.entries.push(with_file.clone());
        }
        let id = log.start(BackupTrigger::Quit, at("09:30:00"));
        let kept = |log: &BackupLog| {
            let (with, without): (Vec<_>, Vec<_>) = log
                .entries()
                .iter()
                .cloned()
                .partition(|e| e.file.is_some());
            (with.len(), without.len(), without[0].last_change_log_id)
        };
        // The new one counts, and the oldest go first.
        assert_eq!(kept(&log), (250, 200, Some(51)));
        log.complete(id, BackupOutcome::Ok, at("09:31:00"), |e| {
            e.file = Some(written());
        });
        assert_eq!(kept(&log), (251, 199, Some(51)));
        assert_eq!(
            BackupLog::load(&dir, at("10:00:00")).entries(),
            log.entries()
        );
    }

    fn finished(log: &mut BackupLog, file: WrittenBackup) {
        let id = log.start(BackupTrigger::Interval, at("09:30:00"));
        log.complete(id, BackupOutcome::Ok, at("09:31:00"), |e| {
            e.file = Some(file);
        });
    }

    fn named(name: &str) -> WrittenBackup {
        WrittenBackup {
            name: name.parse().unwrap(),
            ..written()
        }
    }

    #[test]
    fn a_pruned_file_keeps_its_entry() {
        let (_root, dir) = data_dir();
        let mut log = BackupLog::load(&dir, at("09:00:00"));
        let other = named("Harvey-20261201-103045-2.harvey-backup");
        finished(&mut log, written());
        finished(&mut log, other.clone());
        let before = fs::read_to_string(dir.backup_log()).unwrap();
        assert!(!before.contains("pruned_at"));

        // While the next attempt is open, as at the end of a backup.
        let id = log.start(BackupTrigger::Manual, at("10:00:00"));
        let unknown = named("Harvey-20200101-000000.harvey-backup").name;
        log.mark_pruned(&[written().name, unknown], at("10:00:01"));
        let pruned = &log.entries()[0];
        assert_eq!(pruned.pruned_at, Some(at("10:00:01")));
        assert_eq!(
            (&pruned.file, pruned.unpruned_file()),
            (&Some(written()), None)
        );
        assert_eq!(log.entries()[1].unpruned_file(), Some(&other));
        assert_eq!(log.entries()[2].outcome, None);
        // The first date stays.
        log.mark_pruned(&[written().name], at("11:00:00"));
        assert_eq!(log.entries()[0].pruned_at, Some(at("10:00:01")));

        log.complete(id, BackupOutcome::Ok, at("10:00:02"), |_| {});
        let json: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.backup_log()).unwrap()).unwrap();
        assert_eq!(json["entries"][0]["pruned_at"], "2026-12-01T10:00:01.000Z");
        let again = BackupLog::load(&dir, at("12:00:00"));
        assert_eq!(again.entries(), log.entries());
    }

    #[test]
    fn a_log_from_before_the_pruning_loads() {
        let (_root, dir) = data_dir();
        let json = r#"{"version":1,"entries":[{"trigger":"manual","started_at":"2026-12-01T09:30:44.000Z",
            "finished_at":"2026-12-01T09:31:00.000Z","outcome":"ok","file":{
            "name":"Harvey-20261201-103045.harvey-backup","created_at":"2026-12-01T09:30:45.000Z",
            "key_id":"0123456789abcdef","size":1,"sha256":"ab","verified":true}}]}"#;
        fs::write(dir.backup_log(), json).unwrap();
        let log = BackupLog::load(&dir, at("10:00:00"));
        let [entry] = log.entries() else {
            panic!("one entry");
        };
        assert_eq!((entry.pruned_at, log.local_copy()), (None, None));
        assert!(log.doubtful_copies().is_empty());
        assert!(entry.unpruned_file().is_some());
        assert_eq!(files(&dir), ["backup-log.json"]);
    }

    #[test]
    fn the_last_local_copy_is_recorded() {
        let (_root, dir) = data_dir();
        let mut log = BackupLog::load(&dir, at("09:00:00"));
        assert_eq!(log.local_copy(), None);
        let copy = |time| LocalCopy {
            name: written().name,
            created_at: at(time),
            key_id: written().key_id,
            size: 1234,
            last_change_log_id: Some(42),
            generation: Some(3),
        };
        // While an attempt is open: its entry stays open.
        let id = log.start(BackupTrigger::Launch, at("09:30:00"));
        log.set_local_copy(copy("09:30:01"), false);
        log.set_local_copy(copy("09:30:02"), false);
        assert_eq!(log.entries()[0].outcome, None);
        log.complete(id, BackupOutcome::Ok, at("09:31:00"), |_| {});
        let json: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.backup_log()).unwrap()).unwrap();
        assert_eq!(
            json["local_copy"],
            serde_json::json!({
                "name": "Harvey-20261201-103045.harvey-backup",
                "created_at": "2026-12-01T09:30:02.000Z",
                "key_id": "0123456789abcdef",
                "size": 1234,
                "last_change_log_id": 42,
                "generation": 3,
            })
        );
        let again = BackupLog::load(&dir, at("10:00:00"));
        assert_eq!(again.local_copy(), Some(&copy("09:30:02")));
        assert_eq!(again.entries(), log.entries());
    }

    #[test]
    fn doubtful_copies_are_recorded_until_their_file_is_gone() {
        let (_root, dir) = data_dir();
        let mut log = BackupLog::load(&dir, at("09:00:00"));
        let copy = |name: &str| LocalCopy {
            name: name.parse().unwrap(),
            created_at: at("09:30:00"),
            key_id: written().key_id,
            size: 1,
            last_change_log_id: None,
            generation: None,
        };
        let [first, second] = [
            "Harvey-20261201-103045.harvey-backup",
            "Harvey-20261201-103046.harvey-backup",
        ];
        log.set_local_copy(copy(first), true);
        log.set_local_copy(copy(second), true);
        assert!(!format!("{log:?}").contains("Harvey-"));
        let recorded = |log: &BackupLog| log.doubtful_copies().len();
        assert_eq!(recorded(&BackupLog::load(&dir, at("10:00:00"))), 2);

        fs::create_dir(dir.snapshots_dir()).unwrap();
        fs::write(dir.snapshots_dir().join(second), "x").unwrap();
        log.forget_missing_copies(&dir);
        let again = BackupLog::load(&dir, at("10:00:00"));
        assert_eq!(
            again.doubtful_copies(),
            &BTreeSet::from([copy(second).name])
        );
        // The name, freed and taken again by a sound copy.
        log.set_local_copy(copy(second), false);
        assert_eq!(recorded(&log), 0);
        assert!(
            !fs::read_to_string(dir.backup_log())
                .unwrap()
                .contains("doubtful")
        );
    }

    /// As an older Harvey does with the fields of this one.
    #[test]
    fn unknown_fields_are_ignored() {
        let (_root, dir) = data_dir();
        let json = r#"{"version":1,"later":{"a":1},"entries":[{"trigger":"manual","later":[1],
            "started_at":"2026-12-01T09:30:44.000Z","outcome":"skipped_no_change"}],"local_copy":{
            "name":"Harvey-20261201-103045.harvey-backup","created_at":"2026-12-01T09:30:45.000Z",
            "key_id":"0123456789abcdef","size":1,"later":true}}"#;
        fs::write(dir.backup_log(), json).unwrap();
        let log = BackupLog::load(&dir, at("10:00:00"));
        assert_eq!(log.entries().len(), 1);
        assert_eq!(log.local_copy().unwrap().generation, None);
        assert_eq!(files(&dir), ["backup-log.json"]);
    }

    #[test]
    fn pruned_entries_count_among_those_without_a_file() {
        let (_root, dir) = data_dir();
        let mut log = BackupLog::load(&dir, at("09:00:00"));
        let mut entry = BackupLogEntry::started(BackupTrigger::Interval, at("08:00:00"));
        entry.outcome = Some(BackupOutcome::Ok);
        entry.file = Some(named("Harvey-20200101-000000.harvey-backup"));
        // The oldest of all, and it stays.
        log.document.entries.push(entry.clone());
        for i in 0..150 {
            entry.last_change_log_id = Some(i);
            entry.file = Some(written());
            log.document.entries.push(entry.clone());
            entry.file = None;
            log.document.entries.push(entry.clone());
        }
        log.mark_pruned(&[written().name], at("09:30:00"));
        assert_eq!(log.entries().len(), 201);
        assert!(log.entries()[0].unpruned_file().is_some());
        // 100 went, half of them pruned ones.
        assert_eq!(log.entries()[1].last_change_log_id, Some(50));
        assert_eq!(log.entries()[1].pruned_at, Some(at("09:30:00")));
    }

    #[test]
    fn outcomes_have_a_text_form() {
        for (outcome, text) in [
            (BackupOutcome::Ok, "ok"),
            (BackupOutcome::SkippedNoChange, "skipped_no_change"),
        ] {
            assert_eq!(outcome.to_string(), text);
            assert_eq!(BackupOutcome::try_from(text.to_owned()), Ok(outcome));
        }
        for failure in BackupFailure::ALL {
            let outcome = BackupOutcome::Failed(failure);
            assert_eq!(outcome.to_string(), format!("failed:{}", failure.key()));
            assert_eq!(BackupOutcome::try_from(outcome.to_string()), Ok(outcome));
        }
        let later = BackupOutcome::try_from("failed:backup.new_kind".to_owned());
        assert_eq!(later, Ok(BackupOutcome::Failed(BackupFailure::Unexpected)));
        for bad in ["", "OK", "failed", "backup.failed"] {
            assert_eq!(BackupOutcome::try_from(bad.to_owned()), Err(OutcomeInvalid));
        }
    }

    #[test]
    fn destination_errors_have_a_key() {
        for (error, key) in [
            (
                DestinationError::FolderInContainer,
                "backup.folder_unreachable",
            ),
            (DestinationError::FolderInTrash, "backup.folder_unreachable"),
            (
                DestinationError::FolderUnreachable,
                "backup.folder_unreachable",
            ),
            (
                DestinationError::FolderNotWritable,
                "backup.folder_not_writable",
            ),
            (DestinationError::DiskFull, "backup.disk_full"),
            (DestinationError::Busy, "backup.destination_busy"),
            (DestinationError::SourceUnreadable, "backup.snapshot_failed"),
            (DestinationError::WriteFailed, "backup.write_failed"),
            (
                DestinationError::VerificationFailed,
                "backup.verification_failed",
            ),
        ] {
            assert_eq!(BackupFailure::from(error).key(), key);
        }
    }
}
