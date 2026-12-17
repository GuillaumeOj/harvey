//! `local.json`: the device-local settings file (#37). Its path comes from [`LocalDir::local_settings`].
//!
//! Format: `{ "version": 1, "values": { "<key>": <value> } }`. A rewrite keeps unknown keys in `values` (the caller
//! saves the whole map it loaded), unknown top-level fields and a higher `version`. Writes are atomic: a temp file
//! in the same directory, `fsync`, `rename`, `fsync` of the directory. A file that cannot be read or parsed is moved
//! aside to `local.json.corrupt-<UTC timestamp>` and read as empty, so the app starts on defaults.
//!
//! Only Harvey.app reads this file; `harvey-mcp` and the widget never do.
//!
//! [`LocalDir::local_settings`]: crate::paths::LocalDir::local_settings

use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::{Map, Value};

use crate::error::DbError;
use crate::time::UtcInstant;

/// The `version` this build writes into a new file.
pub const LOCAL_SETTINGS_VERSION: u64 = 1;

/// Counter of temp file names within this process (with the pid, unique across concurrent saves).
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// The device-local settings file. Stateless: every call reads or writes the file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalSettingsFile {
    path: PathBuf,
}

/// Why the current file was not usable.
enum Unusable {
    /// Missing: read as empty, nothing to move aside.
    Missing,
    /// Unreadable or not the expected shape: moved aside.
    Corrupt,
}

impl LocalSettingsFile {
    /// The file at `path`, usually `LocalDir::local_settings()`. Nothing is touched until [`load`](Self::load) or
    /// [`save`](Self::save).
    #[must_use]
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }

    /// The file's path.
    #[must_use]
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// The stored `values`. A missing file is an empty map. A corrupt or unreadable one is renamed to
    /// `local.json.corrupt-<now>` (logged without its contents) and read as an empty map. Leftover temp files from
    /// a crashed save are never read.
    ///
    /// # Errors
    ///
    /// `DbError::Io` when a corrupt file cannot be moved aside.
    pub fn load(&self, now: UtcInstant) -> Result<Map<String, Value>, DbError> {
        match self.read_document() {
            Ok(mut doc) => Ok(match doc.remove("values") {
                Some(Value::Object(values)) => values,
                _ => Map::new(),
            }),
            Err(Unusable::Missing) => Ok(Map::new()),
            Err(Unusable::Corrupt) => {
                let aside = self.corrupt_path(now);
                crate::log("local settings file unreadable; moved aside, using defaults");
                fs::rename(&self.path, aside)?;
                Ok(Map::new())
            }
        }
    }

    /// Replaces the stored `values` with `values`, keeping the file's other top-level fields and its `version`
    /// (or writing [`LOCAL_SETTINGS_VERSION`] when it has none). Creates the directory (`0700`) when missing; the
    /// file is `0600`.
    ///
    /// # Errors
    ///
    /// `DbError::Io` when the directory or the file cannot be written; the previous file is then left intact.
    pub fn save(&self, values: &Map<String, Value>) -> Result<(), DbError> {
        let mut doc = self.read_document().unwrap_or_default();
        if !doc
            .get("version")
            .is_some_and(|v| v.as_u64().is_some_and(|n| n >= 1))
        {
            doc.insert("version".to_owned(), LOCAL_SETTINGS_VERSION.into());
        }
        doc.insert("values".to_owned(), Value::Object(values.clone()));
        let mut bytes = serde_json::to_vec_pretty(&Value::Object(doc))
            .map_err(|_| DbError::Other("local_settings.serialize"))?;
        bytes.push(b'\n');
        self.write_atomic(&bytes)?;
        Ok(())
    }

    /// The whole top-level object, checked: an object whose `values`, when present, is an object.
    fn read_document(&self) -> Result<Map<String, Value>, Unusable> {
        let bytes = match fs::read(&self.path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == ErrorKind::NotFound => return Err(Unusable::Missing),
            Err(_) => return Err(Unusable::Corrupt),
        };
        match serde_json::from_slice::<Value>(&bytes) {
            Ok(Value::Object(doc)) if doc.get("values").is_none_or(Value::is_object) => Ok(doc),
            _ => Err(Unusable::Corrupt),
        }
    }

    /// `local.json.corrupt-YYYYMMDDTHHMMSS.sssZ` next to the file (no `:` in the name).
    fn corrupt_path(&self, now: UtcInstant) -> PathBuf {
        let stamp: String = now
            .to_string()
            .chars()
            .filter(|c| !matches!(c, '-' | ':'))
            .collect();
        self.sibling(&format!("corrupt-{stamp}"))
    }

    /// `<file name>.<suffix>` in the file's directory.
    fn sibling(&self, suffix: &str) -> PathBuf {
        let mut name = self.path.file_name().unwrap_or_default().to_owned();
        name.push(format!(".{suffix}"));
        self.path.with_file_name(name)
    }

    fn dir(&self) -> &Path {
        self.path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(Path::new("."))
    }

    /// Temp file (`0600`) → write → `fsync` → `rename` → `fsync` the directory. The temp file is removed on failure.
    /// The `rename` is the commit point: once it succeeds the new file is in place, so a failing directory `fsync` is
    /// logged, not returned (an error would tell the caller the previous file is intact when it is not).
    fn write_atomic(&self, bytes: &[u8]) -> io::Result<()> {
        let dir = self.dir();
        DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
        let n = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let tmp = self.sibling(&format!("tmp-{}-{n}", std::process::id()));
        // No live process shares this pid and counter: a file already there is a crashed run's leftover (pid reuse),
        // which would make `create_new` fail.
        let _ = fs::remove_file(&tmp);
        let result = (|| {
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&tmp)?;
            file.write_all(bytes)?;
            file.sync_all()?;
            fs::rename(&tmp, &self.path)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&tmp);
            return result;
        }
        if File::open(dir).and_then(|d| d.sync_all()).is_err() {
            crate::log("local settings directory fsync failed after the rename");
        }
        Ok(())
    }
}
