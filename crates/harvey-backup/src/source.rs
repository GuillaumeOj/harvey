//! [`BackupFile`]: reading a backup from the disk, with progress and a way to stop.

use std::fs::{self, File};
use std::io::{self, Read};
use std::path::Path;

use crate::check::StopFlag;
use crate::error::BackupError;

/// A backup file, open.
#[derive(Debug)]
pub struct BackupFile {
    file: File,
    size: u64,
}

impl BackupFile {
    /// Opens `path`.
    ///
    /// # Errors
    ///
    /// [`BackupError::Io`] with `NotFound` when there is no such file, or another kind; damaged
    /// ([`BackupError::DecryptFailed`]) when it is not a regular file.
    pub fn open(path: &Path) -> Result<Self, BackupError> {
        // First: opening a named pipe would wait for ever.
        if !fs::metadata(path)?.is_file() {
            return Err(BackupError::DAMAGED);
        }
        let file = File::open(path)?;
        let size = file.metadata()?.len();
        Ok(Self { file, size })
    }

    /// The content. `progress` gets each new percentage; a read fails once `stop` is set.
    pub fn into_reader(
        self,
        stop: StopFlag,
        progress: impl FnMut(u8) + Send + 'static,
    ) -> impl Read + Send + 'static {
        Progress {
            inner: self.file,
            size: self.size,
            done: 0,
            last: 0,
            stop,
            progress,
        }
    }
}

struct Progress<R, F> {
    inner: R,
    size: u64,
    done: u64,
    last: u8,
    stop: StopFlag,
    progress: F,
}

impl<R: Read, F: FnMut(u8)> Read for Progress<R, F> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.stop.is_stopped() {
            // Not `Interrupted`: readers try that one again.
            return Err(io::Error::other("stopped"));
        }
        let n = self.inner.read(buf)?;
        self.done += n as u64;
        // The file may grow meanwhile.
        let pct = (self.done.saturating_mul(100) / self.size.max(1)).min(100);
        let pct = u8::try_from(pct).unwrap_or(100);
        if pct > self.last {
            self.last = pct;
            (self.progress)(pct);
        }
        Ok(n)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use super::*;

    #[test]
    fn it_reports_each_percentage_once_and_stops() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("b");
        fs::write(&path, [7; 1000]).unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let stop = StopFlag::default();
        let log = Arc::clone(&seen);
        let mut reader = BackupFile::open(&path)
            .unwrap()
            .into_reader(stop.clone(), move |pct| log.lock().unwrap().push(pct));
        let mut buf = [0; 255];
        for _ in 0..2 {
            reader.read_exact(&mut buf).unwrap();
        }
        assert_eq!(*seen.lock().unwrap(), [25, 51]);
        let mut rest = Vec::new();
        reader.read_to_end(&mut rest).unwrap();
        assert_eq!(rest.len(), 490);
        assert_eq!(seen.lock().unwrap().last(), Some(&100));
        stop.stop();
        assert_eq!(
            reader.read(&mut buf).unwrap_err().kind(),
            io::ErrorKind::Other
        );
    }

    #[test]
    fn only_a_regular_file_opens() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            BackupFile::open(&dir.path().join("none")).unwrap_err(),
            BackupError::Io(io::ErrorKind::NotFound)
        );
        assert_eq!(
            BackupFile::open(dir.path()).unwrap_err(),
            BackupError::DAMAGED
        );
    }
}
