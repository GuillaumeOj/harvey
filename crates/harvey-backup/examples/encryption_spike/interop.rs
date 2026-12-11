//! `interop`: last-resort decryption of an option A file with the standard
//! `age` / `rage` CLI, then `tar t` / `tar x`; the custom `harvey-v1` stanza
//! check (both orders); and the scrypt mixing rule. Prints a transcript. Uses a
//! throwaway key and a random 1 MB "database" in a temp dir, deleted at the
//! end.

use std::path::{Path, PathBuf};
use std::process::Command;

use crate::cli::{gen_random, write_key_file};
use crate::container::{SnapshotInfo, hash_file};
use crate::opt_a::{self, AgeKey, StanzaOrder};

pub fn run(dir: &Path) -> Result<(), String> {
    let work = tempfile::Builder::new()
        .prefix("harvey-interop-")
        .tempdir_in(dir)
        .map_err(|e| format!("interop dir: {e}"))?;
    let at = |name: &str| work.path().join(name);
    let db = at("harvey.sqlite.in");
    gen_random(&db, 1_000_000).map_err(|e| format!("gen: {e}"))?;
    let key = AgeKey::generate();
    let key_file = at("recovery.txt");
    write_key_file(&key_file, &key.to_identity_file()).map_err(|e| e.to_string())?;
    let other_key_file = at("other.txt");
    write_key_file(&other_key_file, &AgeKey::generate().to_identity_file())
        .map_err(|e| e.to_string())?;

    println!("# Option A interop transcript (throwaway key, random 1 MB database)");
    println!("work dir: <tmp>/{}", file_name(work.path()));
    println!("key id: {}", key.key_id());

    let mut files = Vec::new();
    for (order, name) in [
        (StanzaOrder::X25519First, "x25519-first.harvey-backup"),
        (StanzaOrder::HarveyFirst, "harvey-first.harvey-backup"),
    ] {
        let path = at(name);
        let manifest = opt_a::encrypt_with(&db, &path, &key, &SnapshotInfo::spike(), order)
            .map_err(|e| e.to_string())?;
        println!("\n## {name}: header stanza lines");
        for line in header_stanza_lines(&path)? {
            println!("{line}");
        }
        files.push((path, manifest.db_sha256));
    }

    let clis: Vec<(&str, PathBuf)> = ["age", "rage"]
        .iter()
        .filter_map(|c| which(c).map(|p| (*c, p)))
        .collect();
    if clis.is_empty() {
        println!("\nTO VERIFY: neither `age` nor `rage` is on PATH. Run:");
        println!(
            "  age -d -i recovery.txt -o backup.tar Harvey-….harvey-backup && tar tvf backup.tar && tar xf backup.tar"
        );
    }
    let (db_sha, _) = hash_file(&db).map_err(|e| e.to_string())?;
    for (cli, cli_path) in &clis {
        let version = Command::new(cli_path)
            .arg("--version")
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned())
            .unwrap_or_default();
        println!("\n## {cli} CLI ({version})");
        for (file, manifest_sha) in &files {
            let name = file_name(file);
            let tar = at(&format!("{name}.{cli}.tar"));
            let extract = at(&format!("{name}.{cli}.x"));
            std::fs::create_dir(&extract).map_err(|e| e.to_string())?;
            let ok = step(
                &format!("{cli} -d -i recovery.txt -o {} {name}", file_name(&tar)),
                Command::new(cli_path)
                    .arg("-d")
                    .arg("-i")
                    .arg(&key_file)
                    .arg("-o")
                    .arg(&tar)
                    .arg(file),
            );
            if !ok {
                println!("RESULT {name} with {cli}: FAIL (could not decrypt)");
                continue;
            }
            step(
                &format!("tar tvf {}", file_name(&tar)),
                Command::new("tar").arg("tvf").arg(&tar),
            );
            step(
                &format!("tar xf {} -C {}", file_name(&tar), file_name(&extract)),
                Command::new("tar")
                    .arg("xf")
                    .arg(&tar)
                    .arg("-C")
                    .arg(&extract),
            );
            // A failed `tar xf` leaves no file: report FAIL and go on.
            let restored_sha = hash_file(&extract.join("harvey.sqlite"))
                .map(|(sha, _)| sha)
                .unwrap_or_default();
            let manifest_ok = std::fs::read_to_string(extract.join("manifest.json"))
                .map(|m| m.contains(manifest_sha.as_str()))
                .unwrap_or(false);
            let pass = restored_sha == db_sha && manifest_ok;
            println!(
                "RESULT {name} with {cli}: {} (sha256(harvey.sqlite) {} input, manifest db_sha256 {})",
                if pass { "PASS" } else { "FAIL" },
                if restored_sha == db_sha { "==" } else { "!=" },
                if manifest_ok {
                    "matches"
                } else {
                    "does not match"
                }
            );
        }
        let wrong = step(
            &format!(
                "{cli} -d -i other.txt -o /dev/null x25519-first.harvey-backup   (wrong key, must fail)"
            ),
            Command::new(cli_path)
                .arg("-d")
                .arg("-i")
                .arg(&other_key_file)
                .arg("-o")
                .arg("/dev/null")
                .arg(&files[0].0),
        );
        println!(
            "RESULT wrong key with {cli}: {}",
            if wrong {
                "FAIL (decrypted!)"
            } else {
                "PASS (refused)"
            }
        );
    }

    println!("\n## scrypt (passphrase) recipient next to X25519");
    match opt_a::try_mixing_passphrase_with_x25519(&key) {
        Some(error) => println!("age::Encryptor::with_recipients refused: {error:?} ({error})"),
        None => println!("UNEXPECTED: age accepted a scrypt stanza next to an X25519 stanza"),
    }
    Ok(())
}

/// The `->` lines of the age header, without the (base64) bodies.
fn header_stanza_lines(path: &Path) -> Result<Vec<String>, String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let end = bytes
        .windows(4)
        .position(|w| w == b"\n---")
        .unwrap_or(bytes.len());
    Ok(String::from_utf8_lossy(&bytes[..end])
        .lines()
        .filter(|l| l.starts_with("age-encryption.org/") || l.starts_with("-> "))
        .map(str::to_owned)
        .collect())
}

fn step(shown: &str, command: &mut Command) -> bool {
    println!("$ {shown}");
    match command.output() {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            let stderr = String::from_utf8_lossy(&out.stderr);
            for line in stdout.lines().chain(stderr.lines()) {
                println!("  {line}");
            }
            println!(
                "  (exit {})",
                out.status
                    .code()
                    .map_or_else(|| "signal".to_owned(), |c| c.to_string())
            );
            out.status.success()
        }
        Err(e) => {
            println!("  (cannot run: {e})");
            false
        }
    }
}

fn which(name: &str) -> Option<PathBuf> {
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|dir| dir.join(name))
            .find(|candidate| candidate.is_file())
    })
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map_or_else(String::new, |n| n.to_string_lossy().into_owned())
}
