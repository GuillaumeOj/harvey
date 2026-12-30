//! `high-water-mark.json`: the highest value each numbering counter ever reached (FR-137, #65). Its path comes from
//! [`DataDir::high_water_mark`]. It lives outside the database, so a restore cannot take a counter back.
//!
//! Format: `{ "version": 1, "marks": { "<key>": <n> } }`. A rewrite keeps unknown top-level fields and a higher
//! `version`. Keys match `[a-z0-9_.:/-]+`: ids and periods, never a name or a reference. Values are never negative.
//!
//! Harvey.app and `harvey-mcp` both raise marks: every change happens under an exclusive `flock(2)` on
//! [`DataDir::high_water_mark_lock`], and is written atomically (`0600`), so a read needs no lock. The calls block for
//! the time of a small file write.
//!
//! A corrupt file is moved aside to `high-water-mark.json.corrupt-<UTC timestamp>` and the marks start again empty: the
//! next commit of a restore raises them from the live counters. A file that cannot be *read* (permissions, disk) is an
//! error instead: its marks may be fine, and dropping them could let a number be used twice.

use std::collections::BTreeMap;
use std::fmt;
use std::fs::{self, DirBuilder, File, OpenOptions, TryLockError};
use std::io::ErrorKind;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::time::{Duration, Instant};

use serde_json::{Map, Value};

use crate::atomic_file;
use crate::error::DbError;
use crate::paths::DataDir;
use crate::time::UtcInstant;

/// The `version` this build writes into a new file.
const VERSION: u64 = 1;

/// How long a change waits for another one (each lasts milliseconds) before `DbError::Busy`.
const LOCK_TIMEOUT: Duration = Duration::from_secs(5);
const LOCK_STEP: Duration = Duration::from_millis(5);

/// The high-water marks file. Stateless: every call reads the file.
#[derive(Clone, PartialEq, Eq)]
pub struct HighWaterMarks {
    data_dir: DataDir,
}

/// No path.
impl fmt::Debug for HighWaterMarks {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("HighWaterMarks").finish_non_exhaustive()
    }
}

/// What the file holds.
enum Content {
    Missing,
    Corrupt,
    Valid(Document),
}

/// The top-level object without `marks`, and the marks.
#[derive(Default)]
struct Document {
    rest: Map<String, Value>,
    marks: BTreeMap<String, i64>,
}

impl HighWaterMarks {
    /// The marks of `data_dir`. Nothing is touched until [`read`](Self::read) or [`raise`](Self::raise).
    #[must_use]
    pub fn new(data_dir: DataDir) -> Self {
        Self { data_dir }
    }

    /// Every mark. A missing file has none, and is not created. A corrupt one is moved aside (logged without its
    /// contents) and has none either.
    ///
    /// # Errors
    ///
    /// `DbError::Io` when the file cannot be read or moved aside; `DbError::Busy` when a corrupt file has to be moved
    /// and the lock stays taken.
    pub fn read(&self, now: UtcInstant) -> Result<BTreeMap<String, i64>, DbError> {
        match self.content()? {
            Content::Missing => Ok(BTreeMap::new()),
            Content::Valid(doc) => Ok(doc.marks),
            Content::Corrupt => {
                // Looked at again under the lock: another process may have replaced it by a good one meanwhile.
                let _lock = self.lock()?;
                Ok(self.load_locked(now)?.marks)
            }
        }
    }

    /// Raises each mark to its value: the larger of the two stays, so a mark never goes down. A key given twice counts
    /// with its larger value. Returns every mark, the untouched ones included. The file is only written when a mark
    /// moves.
    ///
    /// # Errors
    ///
    /// `DbError::Other` for a malformed key (`"hwm.key"`) or a negative value (`"hwm.value"`), before anything is
    /// written; `DbError::Busy` when the lock stays taken; `DbError::Io` when the file cannot be read or written: the
    /// previous one is then intact.
    pub fn raise(
        &self,
        marks: &[(&str, i64)],
        now: UtcInstant,
    ) -> Result<BTreeMap<String, i64>, DbError> {
        for (key, value) in marks {
            if !valid_key(key) {
                return Err(DbError::Other("hwm.key"));
            }
            if *value < 0 {
                return Err(DbError::Other("hwm.value"));
            }
        }
        let _lock = self.lock()?;
        let mut doc = self.load_locked(now)?;
        let mut moved = false;
        for &(key, value) in marks {
            match doc.marks.get_mut(key) {
                Some(mark) if *mark >= value => {}
                Some(mark) => {
                    *mark = value;
                    moved = true;
                }
                None => {
                    doc.marks.insert(key.to_owned(), value);
                    moved = true;
                }
            }
        }
        if moved {
            self.save_locked(&doc)?;
        }
        Ok(doc.marks)
    }

    fn content(&self) -> Result<Content, DbError> {
        match fs::read(self.data_dir.high_water_mark()) {
            Ok(bytes) => Ok(parse(&bytes).map_or(Content::Corrupt, Content::Valid)),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(Content::Missing),
            Err(e) => Err(e.into()),
        }
    }

    /// The caller holds the lock.
    fn load_locked(&self, now: UtcInstant) -> Result<Document, DbError> {
        match self.content()? {
            Content::Missing => Ok(Document::default()),
            Content::Valid(doc) => Ok(doc),
            Content::Corrupt => {
                atomic_file::move_aside(&self.data_dir.high_water_mark(), now)?;
                crate::log("high-water marks file corrupt; moved aside, starting empty");
                Ok(Document::default())
            }
        }
    }

    /// The caller holds the lock.
    fn save_locked(&self, doc: &Document) -> Result<(), DbError> {
        let mut out = doc.rest.clone();
        if !out
            .get("version")
            .and_then(Value::as_u64)
            .is_some_and(|n| n >= 1)
        {
            out.insert("version".to_owned(), VERSION.into());
        }
        let marks = doc.marks.iter().map(|(k, v)| (k.clone(), (*v).into()));
        out.insert("marks".to_owned(), Value::Object(marks.collect()));
        let text = format!("{:#}\n", Value::Object(out));
        Ok(atomic_file::write(
            &self.data_dir.high_water_mark(),
            text.as_bytes(),
        )?)
    }

    /// Takes the exclusive lock, creating the directory (`0700`) and the lock file (`0600`) when missing. Released when
    /// the file closes, by the kernel too if the process dies.
    fn lock(&self) -> Result<File, DbError> {
        DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(self.data_dir.dir())?;
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .open(self.data_dir.high_water_mark_lock())?;
        let deadline = Instant::now() + LOCK_TIMEOUT;
        loop {
            match file.try_lock() {
                Ok(()) => return Ok(file),
                Err(TryLockError::WouldBlock) if Instant::now() < deadline => {
                    std::thread::sleep(LOCK_STEP);
                }
                Err(TryLockError::WouldBlock) => return Err(DbError::Busy),
                Err(TryLockError::Error(e)) => return Err(e.into()),
            }
        }
    }
}

/// `None` for anything but an object whose `marks` is an object of valid keys and non-negative integers.
fn parse(bytes: &[u8]) -> Option<Document> {
    let Value::Object(mut rest) = serde_json::from_slice(bytes).ok()? else {
        return None;
    };
    let Some(Value::Object(marks)) = rest.remove("marks") else {
        return None;
    };
    let marks = marks
        .into_iter()
        .map(|(key, value)| {
            let value = value.as_i64().filter(|n| *n >= 0)?;
            valid_key(&key).then_some((key, value))
        })
        .collect::<Option<_>>()?;
    Some(Document { rest, marks })
}

/// `[a-z0-9_.:/-]+`
fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.bytes().all(|b| {
            b.is_ascii_lowercase()
                || b.is_ascii_digit()
                || matches!(b, b'_' | b'.' | b':' | b'/' | b'-')
        })
}
