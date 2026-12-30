//! The two file operations shared by the small JSON files kept outside the database (`local.json`,
//! `high-water-mark.json`): an atomic owner-only write, and moving a corrupt file aside.

use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use crate::time::UtcInstant;

/// Counter of temp file names within this process (with the pid, unique across concurrent saves).
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Renames the file to `<file name>.corrupt-YYYYMMDDTHHMMSS.sssZ` (no `:` in the name), next to it.
pub(crate) fn move_aside(path: &Path, now: UtcInstant) -> io::Result<()> {
    let stamp = now.as_timestamp().strftime("%Y%m%dT%H%M%S%.3fZ");
    fs::rename(path, sibling(path, &format!("corrupt-{stamp}")))
}

/// Creates the directory (`0700`) when missing, then: temp file (`0600`) → write → `fsync` → `rename` → `fsync` the
/// directory. The temp file is removed on failure.
/// The `rename` is the commit point: once it succeeds the new file is in place, so a failing directory `fsync` is
/// logged, not returned (an error would tell the caller the previous file is intact when it is not).
pub(crate) fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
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
        crate::log("directory fsync failed after a settings file rename");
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
