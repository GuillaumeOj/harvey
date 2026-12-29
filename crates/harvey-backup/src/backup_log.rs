//! `backup-log.json`: what the backup attempts did (decisions 12 to 15 of #63). Outside the database, so that a restore
//! does not touch it.
//!
//! Format: `{ "version": 1, "entries": [ … ] }`, oldest first, replaced whole through a temp file. It holds no path and
//! no folder name; the backups' own file names are in it, but never in a log line or a `Debug`.

use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::{fmt, mem};

use harvey_db::DataDir;
use harvey_db::time::UtcInstant;
use serde::{Deserialize, Serialize};

use crate::destination::{DestinationError, WrittenBackup};
use crate::snapshot::LiveDb;
use crate::sys::if_supported;

const VERSION: u32 = 1;
/// Entries without a file that are kept. Those with one go away with their file (#64).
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
}

/// The attempt that [`BackupLog::start`] opened, to complete it. Not `Clone`: an attempt ends once.
#[derive(Debug)]
pub struct LogEntryId(BackupLogEntry);

#[derive(Debug, Serialize, Deserialize)]
struct Document {
    version: u32,
    entries: Vec<BackupLogEntry>,
}

/// The attempts, oldest first, and their file. The app holds one: a second one would write over its changes.
///
/// It never fails: a log that cannot be read starts again, one that cannot be written goes on in memory, and both leave
/// a warning. A backup matters more than its record. Calls do short file work on the local disk.
pub struct BackupLog {
    path: PathBuf,
    entries: Vec<BackupLogEntry>,
}

/// No path.
impl fmt::Debug for BackupLog {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BackupLog")
            .field("entries", &self.entries)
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
        let mut entries = read(&path).unwrap_or_else(|kind| {
            tracing::warn!(
                ?kind,
                "backup log unreadable; moved aside, starting a new one"
            );
            if let Err(e) = fs::rename(&path, corrupt_path(&path, now)) {
                tracing::warn!(kind = ?e.kind(), "backup log cannot be moved aside");
            }
            Vec::new()
        });
        for entry in &mut entries {
            entry
                .outcome
                .get_or_insert(BackupOutcome::Failed(BackupFailure::Interrupted));
        }
        Self { path, entries }
    }

    /// Oldest first. The last one is open while an attempt runs.
    #[must_use]
    pub fn entries(&self) -> &[BackupLogEntry] {
        &self.entries
    }

    /// Records that an attempt starts, so that a crash leaves a trace.
    pub fn start(&mut self, trigger: BackupTrigger, now: UtcInstant) -> LogEntryId {
        let entry = BackupLogEntry::started(trigger, now);
        self.entries.push(entry.clone());
        self.save();
        LogEntryId(entry)
    }

    /// Records the end of an attempt. `fill` sets what is known about it besides its dates and its outcome.
    pub fn complete(
        &mut self,
        id: LogEntryId,
        outcome: BackupOutcome,
        now: UtcInstant,
        fill: impl FnOnce(&mut BackupLogEntry),
    ) {
        let LogEntryId(mut entry) = id;
        // Taken out and put back last: the order is the one of the ends.
        if let Some(open) = self.entries.iter().rposition(|e| *e == entry) {
            self.entries.remove(open);
        }
        fill(&mut entry);
        entry.finished_at = Some(now);
        entry.outcome = Some(outcome);
        self.entries.push(entry);
        self.save();
    }

    fn save(&mut self) {
        self.drop_oldest_without_file();
        let document = Document {
            version: VERSION,
            entries: mem::take(&mut self.entries),
        };
        let written = serde_json::to_vec_pretty(&document)
            .map_err(io::Error::from)
            .and_then(|json| replace(&self.path, &json));
        self.entries = document.entries;
        if let Err(e) = written {
            tracing::warn!(kind = ?e.kind(), "backup log not written");
        }
    }

    fn drop_oldest_without_file(&mut self) {
        let without_file = self.entries.iter().filter(|e| e.file.is_none()).count();
        let mut excess = without_file.saturating_sub(MAX_WITHOUT_FILE);
        self.entries.retain(|entry| {
            let dropped = excess > 0 && entry.file.is_none();
            excess -= usize::from(dropped);
            !dropped
        });
    }
}

/// A missing file is an empty log. Errors are kinds only: serde's messages quote the content.
fn read(path: &Path) -> Result<Vec<BackupLogEntry>, ErrorKind> {
    let json = match fs::read(path) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        json => json.map_err(|e| e.kind())?,
    };
    match serde_json::from_slice::<Document>(&json) {
        Ok(document) if document.version == VERSION => Ok(document.entries),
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
            if_supported(file.sync_all())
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
        drop(log.start(BackupTrigger::Quit, at("09:30:00")));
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
            log.entries.push(other.clone());
            log.entries.push(with_file.clone());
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
