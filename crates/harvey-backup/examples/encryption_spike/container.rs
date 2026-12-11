//! The plaintext container, the same for both options: a ustar archive with
//! exactly two entries in a fixed order, `manifest.json` then `harvey.sqlite`.
//!
//! Both entries have normalised headers (mtime 0, uid/gid 0, empty user and
//! group names, mode 0600), so the archive is reproducible apart from its
//! content. Encrypt hashes the snapshot in one pass, writes the manifest, then
//! streams the database, hashing it again to catch a snapshot that changed in
//! between. Decrypt reads the manifest first, streams the database
//! into a temp file while hashing it, checks `db_sha256`, checks there is no
//! third entry, then drains the decrypting reader to its end, so the final
//! chunk is authenticated before the temp file is persisted.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::{Result, SpikeError, stream_error};
use crate::output::{RESTORE_PREFIX, TempOutput};
use crate::recovery::hex;

pub const MANIFEST_NAME: &str = "manifest.json";
pub const DB_NAME: &str = "harvey.sqlite";
/// The container format this build writes and the newest it reads.
pub const FORMAT_VERSION: u32 = 1;
const MAX_MANIFEST_BYTES: u64 = 64 * 1024;
const COPY_BUFFER: usize = 64 * 1024;
/// Write buffer for the restored database (fewer `write(2)` calls than
/// `io::copy`'s 8 KiB).
const RESTORE_WRITE_BUFFER: usize = 256 * 1024;
/// Largest size the 11-digit octal ustar `size` field holds (8 GiB − 1).
const USTAR_MAX_SIZE: u64 = 0o77_777_777_777;

/// `manifest.json`, embedded inside the encrypted archive (FR-132).
/// Unknown fields are ignored on read; a higher `format_version` is refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifest {
    pub format_version: u32,
    pub app_version: String,
    pub schema_version: u32,
    /// RFC 3339, UTC, second precision (`2026-12-01T09:30:00Z`).
    pub created_at: String,
    /// Lower-case hex SHA-256 of the plaintext database snapshot.
    pub db_sha256: String,
    pub record_counts: BTreeMap<String, u64>,
}

/// What the caller knows about the snapshot; the rest is computed.
#[derive(Debug, Clone)]
pub struct SnapshotInfo {
    pub app_version: String,
    pub schema_version: u32,
    pub record_counts: BTreeMap<String, u64>,
}

impl SnapshotInfo {
    pub fn spike() -> Self {
        Self {
            app_version: env!("CARGO_PKG_VERSION").to_owned(),
            schema_version: 1,
            record_counts: BTreeMap::new(),
        }
    }
}

/// Hashes `path` in one streaming pass. Returns the hex digest and the length.
pub fn hash_file(path: &Path) -> Result<(String, u64)> {
    let mut reader = HashingReader {
        inner: BufReader::with_capacity(COPY_BUFFER, File::open(path)?),
        hasher: Sha256::new(),
    };
    let len = io::copy(&mut reader, &mut io::sink())?;
    Ok((hex(&reader.hasher.finalize()), len))
}

/// Writes the two-entry archive into `out` (the encrypting writer) and returns
/// it, with the manifest that was embedded.
pub fn write_archive<W: Write>(out: W, db: &Path, info: &SnapshotInfo) -> Result<(W, Manifest)> {
    let (db_sha256, db_len) = hash_file(db)?;
    let manifest = Manifest {
        format_version: FORMAT_VERSION,
        app_version: info.app_version.clone(),
        schema_version: info.schema_version,
        created_at: rfc3339_utc(SystemTime::now()),
        db_sha256,
        record_counts: info.record_counts.clone(),
    };
    let mut json = serde_json::to_vec_pretty(&manifest)
        .map_err(|_| SpikeError::Encrypt("manifest serialisation"))?;
    json.push(b'\n');

    let mut builder = tar::Builder::new(out);
    builder.append(
        &entry_header(MANIFEST_NAME, json.len() as u64)?,
        json.as_slice(),
    )?;

    let mut db_reader = HashingReader {
        inner: BufReader::with_capacity(COPY_BUFFER, File::open(db)?).take(db_len),
        hasher: Sha256::new(),
    };
    builder.append(&entry_header(DB_NAME, db_len)?, &mut db_reader)?;
    // `tar` pads whatever it read: a snapshot that shrank would corrupt the
    // archive silently, and one rewritten between the two passes would not
    // match `db_sha256`. Production snapshots are immutable (VACUUM INTO).
    if db_reader.inner.limit() != 0 || hex(&db_reader.hasher.finalize()) != manifest.db_sha256 {
        return Err(SpikeError::Format("snapshot changed while it was archived"));
    }
    Ok((builder.into_inner()?, manifest))
}

fn entry_header(path: &str, size: u64) -> Result<tar::Header> {
    // Above this, `tar` silently switches to the GNU base-256 size encoding
    // and the archive is no longer plain ustar.
    if size > USTAR_MAX_SIZE {
        return Err(SpikeError::Format(
            "entry larger than ustar allows (8 GiB - 1)",
        ));
    }
    let mut header = tar::Header::new_ustar();
    header.set_path(path)?;
    header.set_size(size);
    header.set_entry_type(tar::EntryType::Regular);
    header.set_mode(0o600);
    header.set_uid(0);
    header.set_gid(0);
    header.set_mtime(0);
    header.set_username("")?;
    header.set_groupname("")?;
    header.set_cksum();
    Ok(header)
}

/// Wraps the decrypting reader and records whether *it* failed, so an error
/// that surfaces through `tar` can be classified: authentication failure or
/// truncation of the ciphertext versus a malformed (but authentic) archive.
struct StreamGuard<R> {
    inner: R,
    failed: Option<io::ErrorKind>,
}

impl<R: Read> Read for StreamGuard<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        // `Interrupted` is retried by the callers: it is not a failure of the stream.
        self.inner.read(buf).inspect_err(|e| {
            if e.kind() != io::ErrorKind::Interrupted {
                self.failed = Some(e.kind());
            }
        })
    }
}

/// Decrypt side: reads the archive from the decrypting reader `plain`, writes
/// the database to a temp file under `tmp_dir`, and on success renames it to
/// `out`. On any error the temp file is deleted (no partial plaintext).
pub fn restore<R: Read>(plain: R, tmp_dir: &Path, out: &Path) -> Result<Manifest> {
    let mut guarded = StreamGuard {
        inner: plain,
        failed: None,
    };
    let sink = TempOutput::new_in(tmp_dir, RESTORE_PREFIX)?;
    match read_archive(&mut guarded, sink.file()) {
        Ok(manifest) => {
            sink.persist(out)?;
            Ok(manifest)
        }
        Err(error) => Err(classify(error, guarded.failed)),
    }
}

fn classify(error: SpikeError, stream_failure: Option<io::ErrorKind>) -> SpikeError {
    match (stream_failure, &error) {
        (Some(kind), _) => stream_error(kind),
        (None, SpikeError::Io(io::ErrorKind::InvalidData | io::ErrorKind::UnexpectedEof)) => {
            SpikeError::Format("not a valid archive")
        }
        (None, _) => error,
    }
}

fn read_archive<R: Read>(plain: R, db_out: &File) -> Result<Manifest> {
    let mut archive = tar::Archive::new(plain);
    let manifest = {
        let mut entries = archive.entries()?;

        let mut entry = entries
            .next()
            .ok_or(SpikeError::Format("empty archive"))??;
        check_entry(&entry, MANIFEST_NAME)?;
        if entry.size() > MAX_MANIFEST_BYTES {
            return Err(SpikeError::Format("manifest too large"));
        }
        let mut json = Vec::new();
        (&mut entry)
            .take(MAX_MANIFEST_BYTES)
            .read_to_end(&mut json)?;
        let manifest: Manifest = serde_json::from_slice(&json)
            .map_err(|_| SpikeError::Format("manifest is not valid JSON"))?;
        // ADR-007 schema: `format_version` is at least 1.
        if manifest.format_version == 0 || manifest.format_version > FORMAT_VERSION {
            return Err(SpikeError::UnsupportedVersion(manifest.format_version));
        }

        let mut entry = entries
            .next()
            .ok_or(SpikeError::Format("database entry missing"))??;
        check_entry(&entry, DB_NAME)?;
        let mut hasher = HashingWriter {
            inner: BufWriter::with_capacity(RESTORE_WRITE_BUFFER, db_out),
            hasher: Sha256::new(),
        };
        let copied = io::copy(&mut entry, &mut hasher)?;
        hasher.inner.flush()?;
        if copied != entry.size() {
            return Err(SpikeError::Format("database entry is short"));
        }
        if hex(&hasher.hasher.finalize()) != manifest.db_sha256 {
            return Err(SpikeError::ChecksumMismatch);
        }

        if entries.next().is_some() {
            return Err(SpikeError::Format("unexpected third entry"));
        }
        manifest
    };
    // Read the rest of the stream (tar's end-of-archive blocks): the final
    // chunk only authenticates once the decryptor reaches it.
    io::copy(&mut archive.into_inner(), &mut io::sink())?;
    Ok(manifest)
}

fn check_entry<R: Read>(entry: &tar::Entry<'_, R>, expected: &str) -> Result<()> {
    if entry.header().entry_type() != tar::EntryType::Regular {
        return Err(SpikeError::Format("entry is not a regular file"));
    }
    if entry.path_bytes().as_ref() != expected.as_bytes() {
        return Err(SpikeError::Format("unexpected entry name or order"));
    }
    Ok(())
}

/// A reader that hashes what passes through it (both passes over the snapshot).
struct HashingReader<R> {
    inner: R,
    hasher: Sha256,
}

impl<R: Read> Read for HashingReader<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.hasher.update(&buf[..n]);
        Ok(n)
    }
}

struct HashingWriter<'a> {
    inner: BufWriter<&'a File>,
    hasher: Sha256,
}

impl Write for HashingWriter<'_> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let n = self.inner.write(buf)?;
        self.hasher.update(&buf[..n]);
        Ok(n)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

/// RFC 3339 UTC with second precision, without a date crate
/// (days-to-civil from H. Hinnant's `chrono`-compatible algorithm).
pub fn rfc3339_utc(time: SystemTime) -> String {
    let secs = time.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let days = i64::try_from(secs / 86_400).unwrap_or(0);
    let rem = secs % 86_400;
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3_600,
        rem % 3_600 / 60,
        rem % 60
    )
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn formats_rfc3339_utc() {
        let at = |s: u64| rfc3339_utc(UNIX_EPOCH + Duration::from_secs(s));
        assert_eq!(at(0), "1970-01-01T00:00:00Z");
        assert_eq!(at(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(at(1_796_117_445), "2026-12-01T09:30:45Z");
    }

    #[test]
    fn manifest_ignores_unknown_fields() {
        let json = r#"{"format_version":1,"app_version":"0.1.0","schema_version":3,
            "created_at":"2026-12-01T09:30:45Z","db_sha256":"00","record_counts":{"matters":2},
            "added_later":true}"#;
        let manifest: Manifest = serde_json::from_str(json).unwrap();
        assert_eq!(manifest.record_counts["matters"], 2);
    }

    #[test]
    fn archive_headers_are_normalised_and_ordered() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("db");
        std::fs::write(&db, b"not really sqlite").unwrap();
        let (bytes, manifest) = write_archive(Vec::new(), &db, &SnapshotInfo::spike()).unwrap();
        let mut archive = tar::Archive::new(bytes.as_slice());
        let names: Vec<_> = archive
            .entries()
            .unwrap()
            .map(|e| {
                let e = e.unwrap();
                let h = e.header();
                assert_eq!(h.mtime().unwrap(), 0);
                assert_eq!(h.uid().unwrap(), 0);
                assert_eq!(h.gid().unwrap(), 0);
                assert_eq!(h.mode().unwrap(), 0o600);
                assert!(h.as_ustar().is_some());
                e.path().unwrap().to_string_lossy().into_owned()
            })
            .collect();
        assert_eq!(names, [MANIFEST_NAME, DB_NAME]);
        assert_eq!(manifest.db_sha256, hash_file(&db).unwrap().0);
    }

    #[test]
    fn restore_refuses_a_newer_format_version() {
        let dir = tempfile::tempdir().unwrap();
        let manifest = br#"{"format_version":2,"app_version":"9.0.0","schema_version":1,
            "created_at":"2030-01-01T00:00:00Z","db_sha256":"","record_counts":{}}"#;
        let mut builder = tar::Builder::new(Vec::new());
        builder
            .append(
                &entry_header(MANIFEST_NAME, manifest.len() as u64).unwrap(),
                &manifest[..],
            )
            .unwrap();
        let bytes = builder.into_inner().unwrap();
        let out = dir.path().join("out");
        let error = restore(bytes.as_slice(), dir.path(), &out).unwrap_err();
        assert_eq!(error, SpikeError::UnsupportedVersion(2));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn restore_refuses_entries_in_the_wrong_order() {
        let dir = tempfile::tempdir().unwrap();
        let mut builder = tar::Builder::new(Vec::new());
        builder
            .append(&entry_header(DB_NAME, 3).unwrap(), &b"abc"[..])
            .unwrap();
        let bytes = builder.into_inner().unwrap();
        let error = restore(bytes.as_slice(), dir.path(), &dir.path().join("out")).unwrap_err();
        assert_eq!(error, SpikeError::Format("unexpected entry name or order"));
    }
}
