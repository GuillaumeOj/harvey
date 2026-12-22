//! The committed files of `fixtures/backup-v1/`: today's code must open them forever, and refuse every damaged variant.

mod common;

use std::fs;
use std::path::PathBuf;

use common::{Fixture, find};
use harvey_backup::{BackupError, BackupKey, DecryptFailure, KeySource, Manifest};

const NO_MATCHING_KEY: BackupError = BackupError::DecryptFailed(DecryptFailure::NoMatchingKey);
const DAMAGED: BackupError = BackupError::DecryptFailed(DecryptFailure::Damaged);
/// An encrypted payload chunk: 64 KiB and a 16-byte tag.
const CHUNK: usize = 64 * 1024 + 16;

fn path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/backup-v1")
        .join(name)
}

fn read(name: &str) -> Vec<u8> {
    fs::read(path(name)).unwrap()
}

fn test_key() -> BackupKey {
    BackupKey::parse_recovery_key(&String::from_utf8(read("test-identity.txt")).unwrap()).unwrap()
}

#[tokio::test]
async fn the_committed_backup_opens() {
    let fx = Fixture::new().await;
    let opened = fx
        .open(&read("fixture.harvey-backup"), KeySource::Key(&test_key()))
        .unwrap();
    let expected: Manifest = serde_json::from_slice(&read("expected-manifest.json")).unwrap();
    assert_eq!(opened.manifest(), &expected);
    assert!(fs::read(opened.path()).unwrap() == read("fixture.sqlite"));
}

/// Offset of the first payload chunk, after the header and the 16-byte nonce.
fn payload(bytes: &[u8]) -> usize {
    let mac = find(bytes, b"\n--- ").unwrap() + 1;
    mac + find(&bytes[mac..], b"\n").unwrap() + 1 + 16
}

/// Another character of the base64 alphabet, so that only the value changes.
fn swap(byte: &mut u8) {
    *byte = if *byte == b'A' { b'B' } else { b'A' };
}

#[tokio::test]
async fn every_damaged_variant_is_refused() {
    let fx = Fixture::new().await;
    let key = test_key();
    let good = read("fixture.harvey-backup");
    let start = payload(&good);
    let chunks = (good.len() - start).div_ceil(CHUNK);
    assert!(chunks >= 3, "{chunks} chunks");
    let x25519 = find(&good, b"-> X25519 ").unwrap();
    let wrapped_key = x25519 + find(&good[x25519..], b"\n").unwrap() + 1;
    let harvey = find(&good, b"-> harvey-v1 ").unwrap() + b"-> harvey-v1 ".len();
    let mac = find(&good, b"\n--- ").unwrap() + 5;

    let edit = |change: &dyn Fn(&mut Vec<u8>)| {
        let mut bytes = good.clone();
        change(&mut bytes);
        assert!(bytes != good);
        bytes
    };
    let variants = [
        ("magic", edit(&|b| b[0] ^= 1), DAMAGED),
        ("header MAC", edit(&|b| swap(&mut b[mac])), DAMAGED),
        (
            "key id",
            edit(&|b| b[harvey] = if b[harvey] == b'0' { b'1' } else { b'0' }),
            DAMAGED,
        ),
        ("stanza tag", edit(&|b| b[harvey - 2] = b'9'), DAMAGED),
        (
            "format version lowered",
            edit(&|b| b[harvey + 17] = b'0'),
            DAMAGED,
        ),
        (
            "format version raised",
            edit(&|b| b[harvey + 17] = b'2'),
            BackupError::UnsupportedFormat,
        ),
        (
            "ephemeral share",
            edit(&|b| swap(&mut b[x25519 + 12])),
            NO_MATCHING_KEY,
        ),
        (
            "wrapped file key",
            edit(&|b| swap(&mut b[wrapped_key + 2])),
            NO_MATCHING_KEY,
        ),
        ("payload nonce", edit(&|b| b[start - 1] ^= 1), DAMAGED),
        ("first chunk", edit(&|b| b[start + 9] ^= 1), DAMAGED),
        (
            "middle chunk",
            edit(&|b| b[start + CHUNK + 100] ^= 0x80),
            DAMAGED,
        ),
        (
            "last chunk",
            edit(&|b| *b.last_mut().unwrap() ^= 1),
            DAMAGED,
        ),
        (
            "last chunk cut",
            edit(&|b| b.truncate(b.len() - 7)),
            DAMAGED,
        ),
        (
            "cut between chunks",
            edit(&|b| b.truncate(start + (chunks - 1) * CHUNK)),
            DAMAGED,
        ),
        ("no payload", edit(&|b| b.truncate(start)), DAMAGED),
        ("cut in the header", edit(&|b| b.truncate(harvey)), DAMAGED),
        ("empty", Vec::new(), DAMAGED),
        ("extra byte", edit(&|b| b.push(0)), DAMAGED),
        (
            "chunks swapped",
            edit(&|b| {
                let (first, second) = b[start..start + 2 * CHUNK].split_at_mut(CHUNK);
                first.swap_with_slice(second);
            }),
            DAMAGED,
        ),
        ("not a backup", read("fixture.sqlite"), DAMAGED),
    ];
    for (name, bytes, expected) in variants {
        let error = fx.open(&bytes, KeySource::Key(&key)).unwrap_err();
        assert_eq!(error, expected, "{name}");
        assert!(fx.temp_files().is_empty(), "{name}: file left behind");
    }

    let error = fx
        .open(&good, KeySource::Key(&BackupKey::generate()))
        .unwrap_err();
    assert_eq!(error, NO_MATCHING_KEY, "wrong key");
    assert!(fx.temp_files().is_empty());
}

/// Rewrites the fixtures. Only for a new format version, in a new directory: files written by a released Harvey must stay
/// readable. See the README there.
#[tokio::test]
#[ignore = "rewrites the committed fixtures"]
async fn regenerate() {
    if !path("test-identity.txt").exists() {
        let key = BackupKey::generate();
        let file = key.recovery_key_file(common::NOW.parse().unwrap());
        let text = format!(
            "# TEST ONLY: never use for real data. The public throwaway key of these test vectors.\n{}",
            file.expose()
        );
        fs::write(path("test-identity.txt"), text).unwrap();
    }
    let fx = Fixture::new().await;
    fx.seed(150).await;
    let snapshot = fx.snapshot().await.unwrap();
    let plain = fx.dir.tmp_dir().join(&fx.temp_files()[0]);
    fs::copy(plain, path("fixture.sqlite")).unwrap();
    let backup = snapshot.encrypt(&test_key(), common::VERSION).unwrap();
    fs::copy(backup.path(), path("fixture.harvey-backup")).unwrap();
    let mut manifest = serde_json::to_string_pretty(backup.manifest()).unwrap();
    manifest.push('\n');
    fs::write(path("expected-manifest.json"), manifest).unwrap();
}
