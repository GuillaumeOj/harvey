//! What the files kept next to the database share: the atomic owner-only write of a small JSON document (`local.json`,
//! `high-water-mark.json`), moving a corrupt one aside, and opening a lock file.

use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::{Map, Value};

use crate::time::UtcInstant;

/// Counter of temp file names within this process (with the pid, unique across concurrent saves).
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Renames the file to `<file name>.corrupt-YYYYMMDDTHHMMSS.sssZ` (no `:` in the name), next to it.
pub(crate) fn move_aside(path: &Path, now: UtcInstant) -> io::Result<()> {
    let stamp = now.as_timestamp().strftime("%Y%m%dT%H%M%S%.3fZ");
    fs::rename(path, sibling(path, &format!("corrupt-{stamp}")))
}

/// Opens a lock file, creating it (`0600`) if missing. `O_CLOEXEC` is std's default on Unix, so the lock never leaks
/// into a child process.
pub(crate) fn open_lock_file(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .open(path)
}

/// Writes `doc` as the whole file (see [`write`]), keeping its `version`, or setting `version` when it has no valid one.
pub(crate) fn write_document(
    path: &Path,
    mut doc: Map<String, Value>,
    version: u64,
) -> io::Result<()> {
    if !doc
        .get("version")
        .and_then(Value::as_u64)
        .is_some_and(|n| n >= 1)
    {
        doc.insert("version".to_owned(), version.into());
    }
    // A `Value` always serializes: `{:#}` is the pretty form.
    write(path, format!("{:#}\n", Value::Object(doc)).as_bytes())
}

/// Creates the directory (`0700`) when missing, then: temp file (`0600`) → write → `fsync` → `rename` → `fsync` the
/// directory. The temp file is removed on failure.
/// The `rename` is the commit point: once it succeeds the new file is in place, so a failing directory `fsync` is
/// logged, not returned (an error would tell the caller the previous file is intact when it is not).
fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let dir = parent(path);
    DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
    let n = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp = sibling(path, &format!("tmp-{}-{n}", std::process::id()));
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
        fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
        return result;
    }
    if File::open(dir).and_then(|d| d.sync_all()).is_err() {
        crate::log("directory fsync failed after a file was replaced");
    }
    Ok(())
}

/// `<file name>.<suffix>` in the file's directory.
fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_owned();
    name.push(format!(".{suffix}"));
    path.with_file_name(name)
}

fn parent(path: &Path) -> &Path {
    path.parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."))
}
