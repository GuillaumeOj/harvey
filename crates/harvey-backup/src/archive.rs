//! The plaintext inside the age stream: a ustar archive of exactly `manifest.json` then `harvey.sqlite` (ADR-007).
//!
//! Headers are normalised (mode 0600, no owner, no date), so the archive depends on its content only.

use std::cell::Cell;
use std::collections::BTreeMap;
use std::fs::File;
use std::io::{self, BufWriter, ErrorKind, Read, Write};

use harvey_db::time::UtcInstant;
use serde::{Deserialize, Serialize};

use crate::error::BackupError;
use crate::hash::Hashing;
use crate::snapshot::Snapshot;

/// The container format this build writes, and the newest it reads.
pub const FORMAT_VERSION: u32 = 1;
const MANIFEST_NAME: &str = "manifest.json";
const DB_NAME: &str = "harvey.sqlite";
const MAX_MANIFEST_SIZE: u64 = 64 * 1024;
/// What the 11 octal digits of the ustar `size` field hold: 8 GiB − 1.
pub(crate) const MAX_ENTRY_SIZE: u64 = 0o77_777_777_777;
const BUFFER: usize = 256 * 1024;

/// `manifest.json`. Unknown fields are ignored on read, so a later version may add some without a new format version.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifest {
    pub format_version: u32,
    /// The Harvey version that wrote the backup.
    pub app_version: String,
    /// `PRAGMA user_version` of the snapshot.
    pub schema_version: u32,
    /// `2026-12-01T09:30:45Z`: RFC 3339, UTC, to the second.
    pub created_at: String,
    /// SHA-256 of the plaintext database, lower-case hex.
    pub db_sha256: String,
    /// Rows per table, without SQLite's own tables, virtual tables and their shadow tables.
    pub record_counts: BTreeMap<String, u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_change_log_id: Option<i64>,
}

impl Manifest {
    fn parse(json: &[u8]) -> Result<Self, BackupError> {
        // Alone first: a newer manifest may not have the fields of this one.
        #[derive(Deserialize)]
        struct Version {
            format_version: u32,
        }
        let Version { format_version } =
            serde_json::from_slice(json).map_err(|_| BackupError::DAMAGED)?;
        if format_version > FORMAT_VERSION {
            return Err(BackupError::UnsupportedFormat);
        }
        if format_version == 0 {
            return Err(BackupError::DAMAGED);
        }
        serde_json::from_slice(json).map_err(|_| BackupError::DAMAGED)
    }
}

/// `YYYY-MM-DDTHH:MM:SSZ`.
pub(crate) fn rfc3339_seconds(at: UtcInstant) -> String {
    let mut text = at.to_string();
    text.truncate("YYYY-MM-DDTHH:MM:SS".len());
    text.push('Z');
    text
}

/// Writes the archive of `snapshot` to `out` and returns `out` and the manifest. The snapshot is read twice, to hash it
/// and to archive it: a difference between the two fails, so that no backup is written that could not be restored.
pub(crate) fn write<W: Write>(
    out: W,
    snapshot: &Snapshot,
    app_version: &str,
) -> Result<(W, Manifest), BackupError> {
    let path = snapshot.file.path();
    let mut hashing = Hashing::new(File::open(path)?);
    io::copy(&mut hashing, &mut io::sink())?;
    let (db_sha256, db_size) = hashing.finish();
    let manifest = Manifest {
        format_version: FORMAT_VERSION,
        app_version: app_version.to_owned(),
        schema_version: snapshot.facts.schema_version,
        created_at: rfc3339_seconds(snapshot.created_at),
        db_sha256,
        record_counts: snapshot.facts.record_counts.clone(),
        last_change_log_id: snapshot.facts.last_change_log_id,
    };
    let out = write_entries(out, &manifest, File::open(path)?, db_size)?;
    Ok((out, manifest))
}

fn write_entries<W: Write>(
    out: W,
    manifest: &Manifest,
    db: impl Read,
    db_size: u64,
) -> Result<W, BackupError> {
    let mut json =
        serde_json::to_vec_pretty(manifest).map_err(|_| BackupError::Io(ErrorKind::InvalidData))?;
    json.push(b'\n');
    let json_size = json.len() as u64;
    if json_size > MAX_MANIFEST_SIZE {
        return Err(BackupError::TooLarge);
    }
    let mut archive = tar::Builder::new(out);
    archive.append(&header(MANIFEST_NAME, json_size)?, json.as_slice())?;
    let mut db = Hashing::new(db.take(db_size));
    archive.append(&header(DB_NAME, db_size)?, &mut db)?;
    if db.finish() != (manifest.db_sha256.clone(), db_size) {
        return Err(BackupError::ChecksumMismatch);
    }
    Ok(archive.into_inner()?)
}

fn header(name: &str, size: u64) -> Result<tar::Header, BackupError> {
    // Above it, `tar` would switch to a GNU extension.
    if size > MAX_ENTRY_SIZE {
        return Err(BackupError::TooLarge);
    }
    let mut header = tar::Header::new_ustar();
    header.set_path(name)?;
    header.set_size(size);
    header.set_entry_type(tar::EntryType::Regular);
    header.set_mode(0o600);
    header.set_uid(0);
    header.set_gid(0);
    header.set_mtime(0);
    header.set_cksum();
    Ok(header)
}

/// Reads the archive from the decrypting reader `plain` and writes the database to `db_out`.
///
/// `plain` is read to its end before the checksum is compared: only then is its last chunk, hence its length,
/// authenticated. `db_out` must be thrown away on any error.
pub(crate) fn read(plain: impl Read, db_out: &File) -> Result<Manifest, BackupError> {
    let failure = Cell::new(None);
    let source = Source {
        inner: plain,
        failure: &failure,
    };
    // Whatever `tar` reports, the cause is either the stream under it or a malformed archive.
    let cause = |_: io::Error| match failure.get() {
        None | Some(ErrorKind::InvalidData | ErrorKind::UnexpectedEof) => BackupError::DAMAGED,
        Some(kind) => BackupError::Io(kind),
    };

    let mut archive = tar::Archive::new(source);
    // Raw: a long-name or pax entry is an entry like any other, so it is refused.
    let mut entries = archive.entries().map_err(cause)?.raw(true);
    let mut next = |name: &str| {
        let entry = entries.next().ok_or(BackupError::DAMAGED)?.map_err(cause)?;
        let regular = entry.header().entry_type() == tar::EntryType::Regular;
        if !regular || entry.path_bytes().as_ref() != name.as_bytes() {
            return Err(BackupError::DAMAGED);
        }
        Ok(entry)
    };

    let mut entry = next(MANIFEST_NAME)?;
    if entry.size() > MAX_MANIFEST_SIZE {
        return Err(BackupError::DAMAGED);
    }
    let mut json = Vec::new();
    entry.read_to_end(&mut json).map_err(cause)?;
    let manifest = Manifest::parse(&json)?;

    let mut entry = next(DB_NAME)?;
    let mut out = Hashing::new(BufWriter::with_capacity(BUFFER, db_out));
    let mut buffer = vec![0; BUFFER];
    loop {
        let n = match entry.read(&mut buffer) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) => return Err(cause(e)),
        };
        out.write_all(&buffer[..n])?;
    }
    out.flush()?;
    let expected_size = entry.size();

    match entries.next() {
        None => {}
        Some(Ok(_)) => return Err(BackupError::DAMAGED),
        Some(Err(e)) => return Err(cause(e)),
    }
    io::copy(&mut archive.into_inner(), &mut io::sink()).map_err(cause)?;

    let (sha256, size) = out.finish();
    if size != expected_size {
        return Err(BackupError::DAMAGED);
    }
    if sha256 != manifest.db_sha256 {
        return Err(BackupError::ChecksumMismatch);
    }
    Ok(manifest)
}

/// Remembers how the decrypting reader failed, which `tar` may wrap or replace.
struct Source<'a, R> {
    inner: R,
    failure: &'a Cell<Option<ErrorKind>>,
}

impl<R: Read> Read for Source<'_, R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.inner.read(buf).inspect_err(|e| {
            if e.kind() != ErrorKind::Interrupted {
                self.failure.set(Some(e.kind()));
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hash::sha256_hex;

    const DB: &[u8] = b"not really a database";

    fn manifest() -> Manifest {
        Manifest {
            format_version: 1,
            app_version: "0.1.0".to_owned(),
            schema_version: 3,
            created_at: "2026-12-01T09:30:45Z".to_owned(),
            db_sha256: sha256_hex(DB),
            record_counts: BTreeMap::from([("matter".to_owned(), 2)]),
            last_change_log_id: Some(7),
        }
    }

    fn json(manifest: &Manifest) -> Vec<u8> {
        serde_json::to_vec(manifest).unwrap()
    }

    /// An archive of any entries.
    fn archive(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut builder = tar::Builder::new(Vec::new());
        for (name, content) in entries {
            let header = header(name, content.len() as u64).unwrap();
            builder.append(&header, *content).unwrap();
        }
        builder.into_inner().unwrap()
    }

    fn read_bytes(bytes: impl Read) -> Result<(Manifest, Vec<u8>), BackupError> {
        let out = tempfile::NamedTempFile::new().unwrap();
        let manifest = read(bytes, out.as_file())?;
        Ok((manifest, std::fs::read(out.path()).unwrap()))
    }

    fn write_db(db: &[u8], size: usize) -> Result<Vec<u8>, BackupError> {
        write_entries(Vec::new(), &manifest(), db, size as u64)
    }

    #[test]
    fn layout_is_adr_007() {
        let bytes = write_db(DB, DB.len()).unwrap();
        let mut json = serde_json::to_vec_pretty(&manifest()).unwrap();
        json.push(b'\n');
        // Header, manifest, header, database, two end blocks.
        assert_eq!(bytes.len(), 512 * 6);
        for (at, name, size) in [(0, MANIFEST_NAME, json.len()), (1024, DB_NAME, DB.len())] {
            let mut expected = [0u8; 512];
            expected[..name.len()].copy_from_slice(name.as_bytes());
            expected[100..108].copy_from_slice(b"0000600\0");
            expected[108..116].copy_from_slice(b"0000000\0");
            expected[116..124].copy_from_slice(b"0000000\0");
            expected[124..136].copy_from_slice(format!("{size:011o}\0").as_bytes());
            expected[136..148].copy_from_slice(b"00000000000\0");
            expected[156] = b'0';
            expected[257..265].copy_from_slice(b"ustar\x0000");
            let block = &bytes[at..at + 512];
            let without_checksum = [&block[..148], &[0; 8], &block[156..]].concat();
            assert_eq!(without_checksum, expected, "{name}");
        }
        assert_eq!(&bytes[512..512 + json.len()], json);
        assert_eq!(&bytes[1536..1536 + DB.len()], DB);
        assert!(bytes[2048..].iter().all(|&b| b == 0));
        assert_eq!(read_bytes(&bytes[..]).unwrap(), (manifest(), DB.to_vec()));
    }

    #[test]
    fn a_snapshot_that_changed_meanwhile_fails() {
        assert_eq!(
            write_db(&DB[1..], DB.len()),
            Err(BackupError::ChecksumMismatch)
        );
        assert_eq!(
            write_db(&[0; 21], DB.len()),
            Err(BackupError::ChecksumMismatch)
        );
    }

    #[test]
    fn oversized_entries_are_not_written() {
        assert!(header(DB_NAME, MAX_ENTRY_SIZE).is_ok());
        assert_eq!(
            header(DB_NAME, MAX_ENTRY_SIZE + 1).unwrap_err(),
            BackupError::TooLarge
        );
        let mut large = manifest();
        large.app_version = "x".repeat(70_000);
        assert_eq!(
            write_entries(Vec::new(), &large, DB, 21).unwrap_err(),
            BackupError::TooLarge
        );
    }

    #[test]
    fn wrong_layouts_are_refused() {
        let json = json(&manifest());
        let big = vec![b' '; 65 * 1024];
        let m = (MANIFEST_NAME, &json[..]);
        let db = (DB_NAME, DB);
        for entries in [
            &[][..],
            &[m],
            &[db, m],
            &[m, m],
            &[m, ("dir/harvey.sqlite", DB)],
            &[m, db, ("extra", b"x")],
            &[m, db, db],
            &[(MANIFEST_NAME, &big), db],
            &[(MANIFEST_NAME, b"{"), db],
            &[(MANIFEST_NAME, br#"{"format_version":1}"#), db],
            &[(MANIFEST_NAME, br#"{"format_version":0}"#), db],
        ] {
            let error = read_bytes(&archive(entries)[..]).unwrap_err();
            assert_eq!(error, BackupError::DAMAGED);
        }
        assert_eq!(
            read_bytes(&[0x42; 2048][..]).unwrap_err(),
            BackupError::DAMAGED
        );
    }

    #[test]
    fn special_entries_are_refused() {
        for kind in [
            tar::EntryType::Symlink,
            tar::EntryType::Directory,
            tar::EntryType::XHeader,
            tar::EntryType::GNULongName,
        ] {
            let mut header = header(MANIFEST_NAME, 0).unwrap();
            header.set_entry_type(kind);
            header.set_cksum();
            let mut builder = tar::Builder::new(Vec::new());
            builder.append(&header, &b""[..]).unwrap();
            let bytes = builder.into_inner().unwrap();
            assert_eq!(read_bytes(&bytes[..]).unwrap_err(), BackupError::DAMAGED);
        }
    }

    #[test]
    fn a_newer_format_is_refused_whatever_its_fields() {
        let newer = br#"{"format_version":2,"something":"else"}"#;
        let bytes = archive(&[(MANIFEST_NAME, newer), ("other", b"")]);
        assert_eq!(
            read_bytes(&bytes[..]).unwrap_err(),
            BackupError::UnsupportedFormat
        );
    }

    #[test]
    fn unknown_and_missing_optional_fields_are_fine() {
        let mut value = serde_json::to_value(manifest()).unwrap();
        value["added_later"] = true.into();
        value.as_object_mut().unwrap().remove("last_change_log_id");
        let parsed = Manifest::parse(value.to_string().as_bytes()).unwrap();
        assert_eq!(parsed.last_change_log_id, None);
        assert!(
            !String::from_utf8(json(&parsed))
                .unwrap()
                .contains("last_change")
        );
        assert_eq!(parsed.record_counts, manifest().record_counts);
    }

    #[test]
    fn a_database_that_does_not_match_its_checksum_is_refused() {
        let json = json(&manifest());
        let bytes = archive(&[(MANIFEST_NAME, &json), (DB_NAME, b"another database")]);
        assert_eq!(
            read_bytes(&bytes[..]).unwrap_err(),
            BackupError::ChecksumMismatch
        );
    }

    /// Serves `bytes`, then fails with `kind`.
    struct Failing<'a>(&'a [u8], ErrorKind);

    impl Read for Failing<'_> {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            match self.0.read(buf)? {
                0 => Err(self.1.into()),
                n => Ok(n),
            }
        }
    }

    #[test]
    fn stream_failures_are_told_apart_wherever_they_happen() {
        let bytes = write_db(DB, DB.len()).unwrap();
        // In the manifest header, the manifest, the database, and past the last entry.
        for at in [100, 600, 1540, 2048, bytes.len()] {
            for (kind, expected) in [
                (ErrorKind::InvalidData, BackupError::DAMAGED),
                (ErrorKind::UnexpectedEof, BackupError::DAMAGED),
                (ErrorKind::TimedOut, BackupError::Io(ErrorKind::TimedOut)),
            ] {
                let error = read_bytes(Failing(&bytes[..at], kind)).unwrap_err();
                assert_eq!(error, expected, "at {at}");
            }
        }
        // An authentic stream that stops in the middle of the database.
        assert_eq!(
            read_bytes(&bytes[..1540]).unwrap_err(),
            BackupError::DAMAGED
        );
    }

    #[test]
    fn dates_are_cut_to_the_second() {
        let at = "2026-12-01T09:30:45.999Z".parse().unwrap();
        assert_eq!(rfc3339_seconds(at), "2026-12-01T09:30:45Z");
    }
}
