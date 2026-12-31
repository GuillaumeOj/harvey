//! The file system calls that std lacks, and the errors of volumes that lack some calls.

use std::ffi::CString;
use std::fs::{self, File};
use std::io::{self, ErrorKind};
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::path::Path;

/// Lets through a step that the volume cannot do, such as a mode on a volume without modes: Harvey must still be able to
/// write there. Every other failure stays one. To flush a file, use [`sync_file`].
///
/// # Errors
///
/// The error of `step`, unless it says "not supported".
pub fn if_supported(step: io::Result<()>) -> io::Result<()> {
    match step {
        Err(e) if is_unsupported(&e) => Ok(()),
        step => step,
    }
}

fn is_unsupported(e: &io::Error) -> bool {
    // Raw codes, as std gives ENOTTY and ENOTSUP no `ErrorKind`. ENOTSUP and EOPNOTSUPP differ on macOS only.
    const UNSUPPORTED: [i32; 4] = [libc::EINVAL, libc::ENOTTY, libc::ENOTSUP, libc::EOPNOTSUPP];
    e.raw_os_error()
        .is_some_and(|code| UNSUPPORTED.contains(&code))
}

/// Sends what was written to `file` to its volume, as far as the volume can. Where macOS refuses `F_FULLFSYNC`, `sync_all`
/// has flushed nothing at all: a plain `fsync` then does what a network share allows.
///
/// # Errors
///
/// Any failure but "not supported".
pub fn sync_file(file: &File) -> io::Result<()> {
    or_plain_sync(file.sync_all(), file)
}

/// Sends the entries of `folder` to its volume, so that a new, renamed or deleted file stays so after a power cut.
pub(crate) fn sync_dir(folder: &Path) -> io::Result<()> {
    File::open(folder).and_then(|folder| sync_file(&folder))
}

#[allow(unsafe_code)] // std has no plain `fsync` on macOS.
fn or_plain_sync(full: io::Result<()>, file: &File) -> io::Result<()> {
    match full {
        // SAFETY: the descriptor is open for as long as `file` is borrowed.
        Err(e) if is_unsupported(&e) => {
            if_supported(outcome(unsafe { libc::fsync(file.as_raw_fd()) }))
        }
        done => done,
    }
}

/// Whether `path` is a regular file of `size` bytes. It asks for the attributes of the file itself, not of what a link
/// leads to, and never opens it: that is what would download an evicted one.
pub(crate) fn is_file_of_size(path: &Path, size: u64) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file() && meta.len() == size)
}

/// Renames `from` to `to`, and fails with [`ErrorKind::AlreadyExists`] instead of replacing `to`.
///
/// Atomic where the volume can do it. Elsewhere (exFAT, some network shares) it checks, then renames.
pub(crate) fn rename_exclusive(from: &Path, to: &Path) -> io::Result<()> {
    or_check_then_rename(rename_no_replace(from, to), from, to)
}

fn or_check_then_rename(atomic: io::Result<()>, from: &Path, to: &Path) -> io::Result<()> {
    match atomic {
        // ENOSYS: a kernel without the call.
        Err(e) if is_unsupported(&e) || e.raw_os_error() == Some(libc::ENOSYS) => {
            match fs::symlink_metadata(to) {
                Ok(_) => Err(ErrorKind::AlreadyExists.into()),
                Err(e) if e.kind() == ErrorKind::NotFound => fs::rename(from, to),
                Err(e) => Err(e),
            }
        }
        done => done,
    }
}

#[allow(unsafe_code)] // std has no exclusive rename.
fn rename_no_replace(from: &Path, to: &Path) -> io::Result<()> {
    let (from, to) = (c_path(from)?, c_path(to)?);
    // SAFETY: both pointers are NUL-terminated strings that outlive the call, which keeps neither.
    #[cfg(target_os = "macos")]
    let status = unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) };
    // SAFETY: as above; `AT_FDCWD` is always a valid directory argument.
    #[cfg(not(target_os = "macos"))]
    let status = unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            from.as_ptr(),
            libc::AT_FDCWD,
            to.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    outcome(status)
}

/// Whether this process may list `folder` and change its entries. It only asks: nothing is written.
#[allow(unsafe_code)] // std only knows the mode bits, not a read-only volume or an access list.
pub(crate) fn is_folder_usable(folder: &Path) -> bool {
    let Ok(folder) = c_path(folder) else {
        return false;
    };
    // SAFETY: a NUL-terminated string that outlives the call, which does not keep it.
    let status = unsafe { libc::access(folder.as_ptr(), libc::R_OK | libc::W_OK | libc::X_OK) };
    status == 0
}

/// Keeps what is read from or written to `file` out of the system's cache, so that a later read comes from the volume and
/// not from memory. The writer needs it too: a cached page is served from the cache whatever the reader asks. Best
/// effort: a volume that refuses goes on with its cache. Does nothing outside macOS.
#[cfg_attr(target_os = "macos", allow(unsafe_code))] // std has no `F_NOCACHE`.
pub(crate) fn bypass_cache(file: &File) {
    #[cfg(target_os = "macos")]
    // SAFETY: the descriptor is open for as long as `file` is borrowed, and this command takes an integer.
    let _ = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_NOCACHE, 1) };
    #[cfg(not(target_os = "macos"))]
    let _ = file;
}

/// Bytes that this user may still write on the volume of `folder`. Not `statvfs`: on macOS its block counts
/// have 32 bits, too few for a large disk.
#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
#[allow(unsafe_code)] // std does not know the free space.
pub(crate) fn free_space(folder: &Path) -> Option<u64> {
    let folder = c_path(folder).ok()?;
    let mut stats = std::mem::MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: a NUL-terminated string and a buffer of the right type, which both outlive the call.
    let status = unsafe { libc::statfs(folder.as_ptr(), stats.as_mut_ptr()) };
    if status != 0 {
        return None;
    }
    // SAFETY: the call succeeded, so it filled the whole structure.
    let stats = unsafe { stats.assume_init() };
    // No blocks at all: a volume that does not say.
    (stats.f_blocks > 0).then(|| stats.f_bavail.saturating_mul(stats.f_bsize.into()))
}

fn outcome(status: libc::c_int) -> io::Result<()> {
    if status == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

fn c_path(path: &Path) -> io::Result<CString> {
    CString::new(path.as_os_str().as_bytes()).map_err(|_| ErrorKind::InvalidFilename.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    type Rename<'a> = &'a dyn Fn(&Path, &Path) -> io::Result<()>;

    fn failed(code: i32) -> io::Result<()> {
        Err(io::Error::from_raw_os_error(code))
    }

    #[test]
    fn only_an_unsupported_step_is_let_through() {
        for code in [libc::EINVAL, libc::ENOTTY, libc::ENOTSUP, libc::EOPNOTSUPP] {
            assert!(if_supported(failed(code)).is_ok(), "{code}");
        }
        for code in [libc::EPERM, libc::EIO, libc::ENOSPC] {
            let e = if_supported(failed(code)).unwrap_err();
            assert_eq!(e.raw_os_error(), Some(code));
        }
        assert!(if_supported(Ok(())).is_ok());
    }

    #[test]
    fn a_refused_full_sync_becomes_a_plain_one() {
        let file = tempfile::tempfile().unwrap();
        assert!(sync_file(&file).is_ok());
        assert!(or_plain_sync(failed(libc::ENOTSUP), &file).is_ok());
        let e = or_plain_sync(failed(libc::EIO), &file).unwrap_err();
        assert_eq!(e.raw_os_error(), Some(libc::EIO));
    }

    #[test]
    fn a_rename_never_replaces() {
        let unsupported =
            |from: &Path, to: &Path| or_check_then_rename(failed(libc::ENOTSUP), from, to);
        let missing_call =
            |from: &Path, to: &Path| or_check_then_rename(failed(libc::ENOSYS), from, to);
        let ways: [Rename<'_>; 3] = [&rename_exclusive, &unsupported, &missing_call];
        for rename in ways {
            let dir = tempfile::tempdir().unwrap();
            let [from, to, free] = ["from", "to", "free"].map(|name| dir.path().join(name));
            fs::write(&from, "new").unwrap();
            fs::write(&to, "old").unwrap();
            assert_eq!(
                rename(&from, &to).unwrap_err().kind(),
                ErrorKind::AlreadyExists
            );
            assert_eq!(fs::read(&to).unwrap(), b"old");
            rename(&from, &free).unwrap();
            assert_eq!(fs::read(&free).unwrap(), b"new");
            assert!(!from.exists());
            // What to check is not reachable.
            let nowhere = to.join("below a file");
            assert_eq!(
                rename(&free, &nowhere).unwrap_err().kind(),
                ErrorKind::NotADirectory
            );
        }
    }

    #[test]
    fn another_failure_is_not_retried() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("from"), dir.path().join("to"));
        fs::write(&from, "x").unwrap();
        assert!(or_check_then_rename(failed(libc::EIO), &from, &to).is_err());
        assert!(from.exists() && !to.exists());
    }

    #[test]
    fn a_path_with_a_nul_is_refused() {
        let bad = Path::new("a\0b");
        assert!(!is_folder_usable(bad));
        let e = rename_exclusive(bad, Path::new("x")).unwrap_err();
        assert_eq!(e.kind(), ErrorKind::InvalidFilename);
    }
}
