//! `migrations/CHECKSUMS` pins every released migration: editing one fails here unless `CHECKSUMS` changes too,
//! which shows in review. New lines come from `scripts/migration-checksums.sh` (append only).

#[path = "../src/migration_files.rs"]
mod migration_files;

use std::fmt::Write as _;
use std::path::Path;

use sha2::{Digest, Sha256};

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .fold(String::with_capacity(64), |mut s, b| {
            let _ = write!(s, "{b:02x}");
            s
        })
}

/// Checks the `CHECKSUMS` of `dir`: header present, every line `<64 hex>  <file>` in version order, every listed file
/// present with that hash, every migration listed.
fn check(dir: &Path) -> Result<(), String> {
    let text =
        std::fs::read_to_string(dir.join("CHECKSUMS")).map_err(|e| format!("CHECKSUMS: {e}"))?;
    if !text
        .lines()
        .any(|l| l.starts_with('#') && l.contains("never edit a released migration"))
    {
        return Err("CHECKSUMS: the append-only header is missing".into());
    }
    let mut listed = Vec::new();
    for line in text
        .lines()
        .filter(|l| !l.starts_with('#') && !l.trim().is_empty())
    {
        let (hash, file) = line
            .split_once("  ")
            .filter(|(h, _)| {
                h.len() == 64
                    && h.bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            })
            .ok_or_else(|| format!("CHECKSUMS: malformed line {line:?}"))?;
        let bytes =
            std::fs::read(dir.join(file)).map_err(|_| format!("{file}: listed but missing"))?;
        if sha256_hex(&bytes) != hash {
            return Err(format!(
                "{file}: edited after release (hash differs from CHECKSUMS); add a new migration"
            ));
        }
        listed.push(file.to_owned());
    }
    let names: Vec<String> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .map(|e| {
            e.map(|e| e.file_name().to_string_lossy().into_owned())
                .map_err(|e| e.to_string())
        })
        .collect::<Result<_, _>>()?;
    let files: Vec<String> = migration_files::plan(names.iter().map(String::as_str))?
        .into_iter()
        .map(|m| m.file)
        .collect();
    if listed != files {
        return Err(format!(
            "CHECKSUMS lists {listed:?} but the migrations are {files:?}: run scripts/migration-checksums.sh"
        ));
    }
    Ok(())
}

#[test]
fn checksums_match_the_migrations() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
    check(&dir).unwrap();
}

#[test]
fn checker_catches_every_drift() {
    const HEADER: &str = "# Append only: never edit a released migration, add a new one.\n";
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let write = |name: &str, body: &str| std::fs::write(dir.join(name), body).unwrap();
    let a = "CREATE TABLE a (x);\n";
    let b = "CREATE TABLE b (y);\n";
    write("0001_a.sql", a);
    write("0002_b.sql", b);
    let line = |file: &str, body: &str| format!("{}  {file}\n", sha256_hex(body.as_bytes()));
    let good = format!("{HEADER}{}{}", line("0001_a.sql", a), line("0002_b.sql", b));

    write("CHECKSUMS", &good);
    assert_eq!(check(dir), Ok(()));

    let cases: [(&str, String, &str); 6] = [
        ("header", good.replacen(HEADER, "", 1), "header"),
        (
            "unlisted",
            format!("{HEADER}{}", line("0001_a.sql", a)),
            "run scripts/migration-checksums.sh",
        ),
        (
            "order",
            format!("{HEADER}{}{}", line("0002_b.sql", b), line("0001_a.sql", a)),
            "run scripts",
        ),
        (
            "missing",
            format!("{good}{}", line("0003_c.sql", "x")),
            "listed but missing",
        ),
        ("malformed", format!("{good}abc 0003_c.sql\n"), "malformed"),
        (
            "edited",
            format!(
                "{HEADER}{}{}",
                line("0001_a.sql", "CREATE TABLE a (z);\n"),
                line("0002_b.sql", b)
            ),
            "edited after release",
        ),
    ];
    for (what, text, expected) in cases {
        write("CHECKSUMS", &text);
        let err = check(dir).unwrap_err();
        assert!(err.contains(expected), "{what}: {err}");
    }
}

#[test]
fn sha256_is_the_sha256sum_one() {
    assert_eq!(
        sha256_hex(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
}
