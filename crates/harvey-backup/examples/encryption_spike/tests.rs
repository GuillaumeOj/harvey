//! Both options: round trip, tamper, truncation, wrong key, temp-file hygiene
//! and secret-free Debug/Display (spec §3.5). Run by `cargo test` on Linux.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use tempfile::TempDir;

use crate::container::{FORMAT_VERSION, Manifest, SnapshotInfo, hash_file};
use crate::error::SpikeError;
use crate::opt_a::{self, AgeKey, STANZA_TAG};
use crate::opt_b::{self, HEADER_LEN, SEGMENT, TAG};
use crate::recovery::{RecoveryKey, hex};

/// Ciphertext chunk size, the same for both options (64 KiB + 16-byte tag).
const CHUNK: usize = SEGMENT + TAG;

enum Scheme {
    A(AgeKey),
    B(RecoveryKey),
}

impl Scheme {
    fn a() -> Self {
        Self::A(AgeKey::generate())
    }

    fn b() -> Self {
        Self::B(RecoveryKey::generate().unwrap())
    }

    fn other_key(&self) -> Self {
        match self {
            Self::A(_) => Self::a(),
            Self::B(_) => Self::b(),
        }
    }

    fn encrypt(&self, db: &Path, out: &Path, info: &SnapshotInfo) -> Result<Manifest, SpikeError> {
        match self {
            Self::A(key) => opt_a::encrypt(db, out, key, info),
            Self::B(key) => opt_b::encrypt(db, out, key, info),
        }
    }

    fn decrypt(&self, input: &Path, out: &Path, tmp_dir: &Path) -> Result<Manifest, SpikeError> {
        match self {
            Self::A(key) => opt_a::decrypt(input, out, tmp_dir, key),
            Self::B(key) => opt_b::decrypt(input, out, tmp_dir, key),
        }
    }

    /// Offset of the first payload chunk.
    fn payload_start(&self, bytes: &[u8]) -> usize {
        match self {
            Self::A(_) => {
                let mac_line = find(bytes, b"\n--- ").expect("age header MAC line");
                let header_end = mac_line + 1 + find(&bytes[mac_line + 1..], b"\n").unwrap() + 1;
                header_end + 16 // payload nonce
            }
            Self::B(_) => HEADER_LEN,
        }
    }

    /// A byte inside the header that is covered by its authentication.
    fn header_byte(&self, bytes: &[u8]) -> usize {
        match self {
            // Inside the `harvey-v1` stanza's key id: covered by the header MAC.
            Self::A(_) => find(bytes, STANZA_TAG.as_bytes()).unwrap() + STANZA_TAG.len() + 2,
            // Inside the nonce prefix: covered by the key-wrap AAD.
            Self::B(_) => 20,
        }
    }
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// A temp tree: `db` (the snapshot), `backups/`, `tmp/` (plaintext temp dir)
/// and `restored/`.
struct Fixture {
    root: TempDir,
    db: PathBuf,
    plain: Vec<u8>,
    info: SnapshotInfo,
}

impl Fixture {
    fn new(len: usize) -> Self {
        let root = tempfile::tempdir().unwrap();
        for dir in ["backups", "tmp", "restored"] {
            std::fs::create_dir(root.path().join(dir)).unwrap();
        }
        // Deterministic, incompressible-looking bytes behind a SQLite magic.
        let mut plain = b"SQLite format 3\0".to_vec();
        let mut state = 0x9e37_79b9_7f4a_7c15_u64;
        while plain.len() < len {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            plain.push(state.to_le_bytes()[3]);
        }
        plain.truncate(len);
        let db = root.path().join("snapshot.sqlite");
        std::fs::write(&db, &plain).unwrap();
        let info = SnapshotInfo {
            app_version: "0.1.0".to_owned(),
            schema_version: 7,
            record_counts: BTreeMap::from([("matters".to_owned(), 3), ("notes".to_owned(), 12)]),
        };
        Self {
            root,
            db,
            plain,
            info,
        }
    }

    fn path(&self, rel: &str) -> PathBuf {
        self.root.path().join(rel)
    }

    fn backup(&self) -> PathBuf {
        self.path("backups/Harvey-20261201-093045.harvey-backup")
    }

    fn restored(&self) -> PathBuf {
        self.path("restored/harvey.sqlite")
    }

    fn encrypt(&self, scheme: &Scheme) -> Vec<u8> {
        scheme
            .encrypt(&self.db, &self.backup(), &self.info)
            .unwrap();
        assert_eq!(
            listing(&self.path("backups")),
            ["Harvey-20261201-093045.harvey-backup"]
        );
        std::fs::read(self.backup()).unwrap()
    }

    fn decrypt_bytes(&self, scheme: &Scheme, bytes: &[u8]) -> Result<Manifest, SpikeError> {
        let input = self.path("backups/modified.harvey-backup");
        std::fs::write(&input, bytes).unwrap();
        scheme.decrypt(&input, &self.restored(), &self.path("tmp"))
    }

    /// After a failure: no plaintext anywhere (temp dir and destination empty).
    fn assert_no_plaintext_left(&self) {
        assert!(
            listing(&self.path("tmp")).is_empty(),
            "temp file left behind"
        );
        assert!(
            listing(&self.path("restored")).is_empty(),
            "partial output left behind"
        );
    }
}

fn listing(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

/// 3 full segments + a bit: the archive spans 4 chunks.
const FIXTURE_LEN: usize = 3 * SEGMENT + 5_000;

fn round_trip(scheme: &Scheme, len: usize) {
    let fx = Fixture::new(len);
    fx.encrypt(scheme);
    let manifest = scheme
        .decrypt(&fx.backup(), &fx.restored(), &fx.path("tmp"))
        .unwrap();
    assert_eq!(std::fs::read(fx.restored()).unwrap(), fx.plain);
    assert_eq!(manifest.db_sha256, hash_file(&fx.db).unwrap().0);
    assert_eq!(manifest.format_version, FORMAT_VERSION);
    assert_eq!(manifest.schema_version, 7);
    assert_eq!(manifest.record_counts, fx.info.record_counts);
    assert!(manifest.created_at.ends_with('Z'));
    assert!(
        listing(&fx.path("tmp")).is_empty(),
        "temp file left after success"
    );
    assert_eq!(listing(&fx.path("restored")), ["harvey.sqlite"]);
}

/// An archive of exactly 4 segments, so the last chunk is full and sealed as
/// last: 5 blocks of 512 bytes besides the database (manifest header, the
/// manifest itself, under 512 bytes, database header, two end-of-archive
/// blocks).
fn round_trip_whole_segments(scheme: &Scheme) {
    let fx = Fixture::new(4 * SEGMENT - 5 * 512);
    let bytes = fx.encrypt(scheme);
    assert_eq!(
        bytes.len() - scheme.payload_start(&bytes),
        4 * CHUNK,
        "the archive is not 4 whole segments"
    );
    scheme
        .decrypt(&fx.backup(), &fx.restored(), &fx.path("tmp"))
        .unwrap();
    assert_eq!(std::fs::read(fx.restored()).unwrap(), fx.plain);
}

fn expect_failure(
    scheme: &Scheme,
    mutate: impl FnOnce(&Scheme, &mut Vec<u8>),
    expected: &SpikeError,
) {
    let fx = Fixture::new(FIXTURE_LEN);
    let mut bytes = fx.encrypt(scheme);
    mutate(scheme, &mut bytes);
    let error = fx.decrypt_bytes(scheme, &bytes).unwrap_err();
    assert_eq!(&error, expected);
    fx.assert_no_plaintext_left();
}

fn chunk_count(scheme: &Scheme, bytes: &[u8]) -> usize {
    (bytes.len() - scheme.payload_start(bytes)).div_ceil(CHUNK)
}

fn flip_header(scheme: &Scheme, bytes: &mut [u8]) {
    let at = scheme.header_byte(bytes);
    bytes[at] ^= 0x01;
}

fn flip_middle_chunk(scheme: &Scheme, bytes: &mut [u8]) {
    assert!(chunk_count(scheme, bytes) >= 3);
    let at = scheme.payload_start(bytes) + CHUNK + 100;
    bytes[at] ^= 0x80;
}

fn flip_last_chunk(_: &Scheme, bytes: &mut [u8]) {
    let at = bytes.len() - 5;
    bytes[at] ^= 0x01;
}

fn truncate_last_chunk(_: &Scheme, bytes: &mut Vec<u8>) {
    bytes.truncate(bytes.len() - 7);
}

fn truncate_at_chunk_boundary(scheme: &Scheme, bytes: &mut Vec<u8>) {
    let chunks = chunk_count(scheme, bytes);
    let boundary = scheme.payload_start(bytes) + (chunks - 1) * CHUNK;
    assert!(boundary < bytes.len());
    bytes.truncate(boundary);
}

macro_rules! both_options {
    ($($name:ident => $body:expr;)*) => {
        mod option_a {
            use super::*;
            $(#[test] fn $name() { let f: fn(Scheme) = $body; f(Scheme::a()); })*
        }
        mod option_b {
            use super::*;
            $(#[test] fn $name() { let f: fn(Scheme) = $body; f(Scheme::b()); })*
        }
    };
}

both_options! {
    round_trip_gives_identical_bytes_and_db_sha256 => |s| round_trip(&s, FIXTURE_LEN);
    round_trip_empty_database => |s| round_trip(&s, 0);
    round_trip_archive_of_whole_segments => |s| round_trip_whole_segments(&s);
    flipped_header_byte_fails => |s| expect_failure(&s, |s, b| flip_header(s, b), &SpikeError::Authentication);
    flipped_middle_chunk_byte_fails => |s| expect_failure(&s, |s, b| flip_middle_chunk(s, b), &SpikeError::Authentication);
    flipped_last_chunk_byte_fails => |s| expect_failure(&s, |s, b| flip_last_chunk(s, b), &SpikeError::Authentication);
    truncated_last_chunk_fails => |s| expect_failure(&s, truncate_last_chunk, &SpikeError::Authentication);
    truncated_at_chunk_boundary_fails => |s| expect_failure(&s, truncate_at_chunk_boundary, &SpikeError::Authentication);
    wrong_key_is_a_clean_typed_error => |s| wrong_key(&s);
    errors_and_keys_print_no_secret => |s| no_secret_in_output(&s);
    failed_encrypt_leaves_no_temp_file => |s| failed_encrypt_leaves_nothing(&s);
}

fn wrong_key(scheme: &Scheme) {
    let fx = Fixture::new(FIXTURE_LEN);
    fx.encrypt(scheme);
    let other = scheme.other_key();
    let error = other
        .decrypt(&fx.backup(), &fx.restored(), &fx.path("tmp"))
        .unwrap_err();
    assert_eq!(error, SpikeError::WrongKey);
    fx.assert_no_plaintext_left();
}

fn failed_encrypt_leaves_nothing(scheme: &Scheme) {
    let fx = Fixture::new(1_000);
    let missing = fx.path("no-such-snapshot");
    let error = scheme
        .encrypt(&missing, &fx.backup(), &fx.info)
        .unwrap_err();
    assert_eq!(error, SpikeError::Io(std::io::ErrorKind::NotFound));
    assert!(listing(&fx.path("backups")).is_empty());
}

fn no_secret_in_output(scheme: &Scheme) {
    let fx = Fixture::new(FIXTURE_LEN);
    let mut bytes = fx.encrypt(scheme);
    let secrets: Vec<String> = match scheme {
        Scheme::A(key) => {
            let file = key.to_identity_file();
            let line = file
                .lines()
                .find(|l| l.starts_with("AGE-SECRET-KEY-1"))
                .unwrap();
            vec![line.to_owned(), line[16..40].to_owned()]
        }
        Scheme::B(key) => vec![
            key.encode().to_string(),
            hex(key.expose()),
            key.encode()[..14].to_owned(),
        ],
    };
    // Plaintext fragments: from the SQLite body, not the public magic.
    let plaintext = [
        hex(&fx.plain[100..116]),
        String::from_utf8_lossy(&fx.plain[100..116]).into_owned(),
    ];

    let mut outputs = vec![match scheme {
        Scheme::A(key) => format!("{key:?}"),
        Scheme::B(key) => format!("{key:?}"),
    }];
    let other = scheme.other_key();
    let mut errors = vec![
        other
            .decrypt(&fx.backup(), &fx.restored(), &fx.path("tmp"))
            .unwrap_err(),
    ];
    flip_middle_chunk(scheme, &mut bytes);
    errors.push(fx.decrypt_bytes(scheme, &bytes).unwrap_err());
    errors.extend([
        SpikeError::Io(std::io::ErrorKind::NotFound),
        SpikeError::InvalidRecoveryKey("checksum mismatch"),
        SpikeError::Authentication,
        SpikeError::UnsupportedVersion(9),
        SpikeError::Format("x"),
        SpikeError::ChecksumMismatch,
        SpikeError::Encrypt("x"),
    ]);
    for error in &errors {
        outputs.push(format!("{error:?}"));
        outputs.push(format!("{error}"));
    }
    for output in &outputs {
        for secret in secrets.iter().chain(&plaintext) {
            assert!(
                !output.contains(secret.as_str()),
                "{output:?} leaks a secret or plaintext"
            );
        }
    }
}

// ---------------------------------------------------------------------------
// Option-specific checks
// ---------------------------------------------------------------------------

#[test]
fn option_a_file_carries_the_harvey_stanza_next_to_x25519() {
    let scheme = Scheme::a();
    let fx = Fixture::new(1_000);
    let bytes = fx.encrypt(&scheme);
    let Scheme::A(key) = &scheme else {
        unreachable!()
    };
    let header = String::from_utf8_lossy(&bytes[..scheme.payload_start(&bytes)]).into_owned();
    assert!(header.starts_with("age-encryption.org/v1\n"));
    assert!(header.contains("\n-> X25519 "));
    assert!(header.contains(&format!(
        "\n-> {STANZA_TAG} {} {FORMAT_VERSION}\n",
        key.key_id()
    )));
}

#[test]
fn option_a_harvey_stanza_first_still_decrypts() {
    let scheme = Scheme::a();
    let Scheme::A(key) = &scheme else {
        unreachable!()
    };
    let fx = Fixture::new(FIXTURE_LEN);
    opt_a::encrypt_with(
        &fx.db,
        &fx.backup(),
        key,
        &fx.info,
        opt_a::StanzaOrder::HarveyFirst,
    )
    .unwrap();
    scheme
        .decrypt(&fx.backup(), &fx.restored(), &fx.path("tmp"))
        .unwrap();
    assert_eq!(std::fs::read(fx.restored()).unwrap(), fx.plain);
}

#[test]
fn option_a_identity_file_round_trips_and_rejects_garbage() {
    let key = AgeKey::generate();
    let file = key.to_identity_file();
    assert!(file.starts_with("# created: "));
    assert!(file.contains(&format!("# public key: {}\n", key.recipient())));
    let back = AgeKey::from_identity_file(&file).unwrap();
    assert_eq!(back.recipient().to_string(), key.recipient().to_string());
    assert_eq!(
        AgeKey::from_identity_file("# only a comment\n").unwrap_err(),
        SpikeError::InvalidRecoveryKey("no identity line")
    );
    assert_eq!(
        AgeKey::from_identity_file("AGE-SECRET-KEY-1NOTVALID").unwrap_err(),
        SpikeError::InvalidRecoveryKey("not an age X25519 identity")
    );
}

#[test]
fn option_a_scrypt_cannot_be_mixed_with_x25519() {
    let error =
        opt_a::try_mixing_passphrase_with_x25519(&AgeKey::generate()).expect("age must refuse");
    assert!(
        matches!(error, age::EncryptError::MixedRecipientAndPassphrase),
        "{error:?}"
    );
}

#[test]
fn option_a_scrypt_passphrase_round_trip_and_wrong_passphrase() {
    let fx = Fixture::new(10_000);
    // Low work factor: the test checks the format, not the KDF cost.
    opt_a::encrypt_with_passphrase(&fx.db, &fx.backup(), "correct horse", 10, &fx.info).unwrap();
    let error =
        opt_a::decrypt_with_passphrase(&fx.backup(), &fx.restored(), &fx.path("tmp"), "wrong")
            .unwrap_err();
    assert_eq!(error, SpikeError::WrongKey);
    fx.assert_no_plaintext_left();
    opt_a::decrypt_with_passphrase(
        &fx.backup(),
        &fx.restored(),
        &fx.path("tmp"),
        "correct horse",
    )
    .unwrap();
    assert_eq!(std::fs::read(fx.restored()).unwrap(), fx.plain);
}

#[test]
fn option_b_header_layout() {
    let scheme = Scheme::b();
    let fx = Fixture::new(1_000);
    let bytes = fx.encrypt(&scheme);
    let Scheme::B(key) = &scheme else {
        unreachable!()
    };
    assert_eq!(&bytes[..8], &opt_b::MAGIC);
    assert_eq!(&bytes[8..10], &[0, 1]);
    assert_eq!(&bytes[10..18], &key.key_id());
    // One last segment: header ‖ sealed tar (a multiple of 512 bytes) ‖ tag.
    assert_eq!((bytes.len() - HEADER_LEN - TAG) % 512, 0);
}

#[test]
fn option_b_newer_format_version_is_refused() {
    let scheme = Scheme::b();
    expect_failure(
        &scheme,
        |_, bytes| bytes[9] = 2,
        &SpikeError::UnsupportedVersion(2),
    );
}

#[test]
fn option_b_wrong_recovery_key_text_is_refused_before_decryption() {
    let scheme = Scheme::b();
    let fx = Fixture::new(1_000);
    fx.encrypt(&scheme);
    let Scheme::B(key) = &scheme else {
        unreachable!()
    };
    let text = key.encode();
    let mut typo: Vec<char> = text.chars().collect();
    typo[0] = if typo[0] == 'Z' { 'Y' } else { 'Z' };
    let typo: String = typo.into_iter().collect();
    let key_file = fx.path("typo.txt");
    std::fs::write(&key_file, &typo).unwrap();
    let error = crate::cli::decrypt(
        crate::cli::Opt::B,
        &key_file,
        &fx.backup(),
        &fx.restored(),
        &fx.path("tmp"),
    )
    .unwrap_err();
    assert_eq!(error, SpikeError::InvalidRecoveryKey("checksum mismatch"));
    fx.assert_no_plaintext_left();
}

#[test]
fn option_b_reader_keeps_failing_after_an_authentication_error() {
    use std::io::{ErrorKind, Read as _, Write as _};

    let key = RecoveryKey::generate().unwrap();
    let mut writer = opt_b::SegmentWriter::new(Vec::new(), &key).unwrap();
    writer.write_all(&[7_u8; 1_000]).unwrap();
    let mut bytes = writer.finish().unwrap();
    let last = bytes.len() - 1;
    bytes[last] ^= 0x01;
    let mut reader = opt_b::SegmentReader::new(bytes.as_slice(), &key).unwrap();
    let mut out = [0_u8; 64];
    // The second read must not hand out the ciphertext left in the buffer.
    for _ in 0..2 {
        assert_eq!(
            reader.read(&mut out).unwrap_err().kind(),
            ErrorKind::InvalidData
        );
    }
}

#[test]
fn option_b_key_id_flip_reports_wrong_key() {
    let scheme = Scheme::b();
    expect_failure(&scheme, |_, bytes| bytes[12] ^= 0x01, &SpikeError::WrongKey);
}

#[test]
fn option_b_garbage_is_not_a_backup() {
    let scheme = Scheme::b();
    expect_failure(
        &scheme,
        |_, bytes| bytes[0] = b'X',
        &SpikeError::Format("not a Harvey option B backup"),
    );
}
