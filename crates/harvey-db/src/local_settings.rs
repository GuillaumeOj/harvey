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

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

use crate::atomic_file;
use crate::error::DbError;
use crate::time::UtcInstant;

/// The `version` this build writes into a new file.
const LOCAL_SETTINGS_VERSION: u64 = 1;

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
                crate::log("local settings file unreadable; moved aside, using defaults");
                atomic_file::move_aside(&self.path, now)?;
                Ok(Map::new())
            }
        }
    }

    /// Replaces the stored `values` with `values`, keeping the file's other top-level fields and its `version`
    /// (or writing 1 when it has none). Creates the directory (`0700`) when missing; the
    /// file is `0600`.
    ///
    /// # Errors
    ///
    /// `DbError::Io` when the directory or the file cannot be written; the previous file is then left intact.
    pub fn save(&self, values: &Map<String, Value>) -> Result<(), DbError> {
        let mut doc = self.read_document().unwrap_or_default();
        if !doc
            .get("version")
            .and_then(Value::as_u64)
            .is_some_and(|n| n >= 1)
        {
            doc.insert("version".to_owned(), LOCAL_SETTINGS_VERSION.into());
        }
        doc.insert("values".to_owned(), Value::Object(values.clone()));
        // A `Value` always serializes: `{:#}` is the pretty form.
        let text = format!("{:#}\n", Value::Object(doc));
        Ok(atomic_file::write(&self.path, text.as_bytes())?)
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
}
