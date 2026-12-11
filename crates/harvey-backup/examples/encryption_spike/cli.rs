//! Command line. Prints manifests and paths, never key material.

use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use zeroize::Zeroizing;

use crate::container::{Manifest, SnapshotInfo};
use crate::error::SpikeError;
use crate::opt_a::AgeKey;
use crate::output::parent_dir;
use crate::recovery::RecoveryKey;
use crate::{bench, interop, opt_a, opt_b};

const USAGE: &str = "usage:
  encryption_spike gen <size> <path>
  encryption_spike encrypt --opt a|b --key <file> <in> <out>
  encryption_spike decrypt --opt a|b --key <file> [--tmp-dir <dir>] <in> <out>
  encryption_spike bench [--sizes 200M,2G] [--runs 3] [--dir <dir>] [--timer rusage|time-l]
  encryption_spike interop [--dir <dir>]
  encryption_spike keychain-probe [--keep yes]   (macOS only)
<size>: bytes, or with a decimal suffix K, M or G (200M = 200 000 000).
encrypt creates the key file (mode 0600) when it does not exist.";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Opt {
    A,
    B,
}

impl Opt {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "a" | "A" => Ok(Self::A),
            "b" | "B" => Ok(Self::B),
            other => Err(format!("--opt: expected a or b, got {other:?}")),
        }
    }

    pub fn flag(self) -> &'static str {
        match self {
            Self::A => "a",
            Self::B => "b",
        }
    }
}

pub fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("error: {message}");
            ExitCode::FAILURE
        }
    }
}

fn run(args: &[String]) -> Result<(), String> {
    let (command, rest) = args.split_first().ok_or_else(|| USAGE.to_owned())?;
    let mut parsed = Args::parse(rest)?;
    match command.as_str() {
        "gen" => {
            let [size, path] = parsed.positionals::<2>()?;
            let size = parse_size(&size)?;
            gen_random(Path::new(&path), size)
                .map_err(|e| format!("gen: {}", SpikeError::from(e)))?;
            println!("wrote {size} random bytes to {path}");
            Ok(())
        }
        "encrypt" => {
            let opt = Opt::parse(&parsed.required("--opt")?)?;
            let key = PathBuf::from(parsed.required("--key")?);
            let [input, output] = parsed.positionals::<2>()?;
            let manifest = encrypt(opt, &key, Path::new(&input), Path::new(&output))
                .map_err(|e| e.to_string())?;
            print_manifest(&manifest);
            Ok(())
        }
        "decrypt" => {
            let opt = Opt::parse(&parsed.required("--opt")?)?;
            let key = PathBuf::from(parsed.required("--key")?);
            let tmp_dir = parsed.optional("--tmp-dir").map(PathBuf::from);
            let [input, output] = parsed.positionals::<2>()?;
            let output = PathBuf::from(output);
            let tmp_dir = tmp_dir.unwrap_or_else(|| parent_dir(&output));
            let manifest = decrypt(opt, &key, Path::new(&input), &output, &tmp_dir)
                .map_err(|e| e.to_string())?;
            print_manifest(&manifest);
            Ok(())
        }
        "bench" => {
            let sizes = parsed
                .optional("--sizes")
                .unwrap_or_else(|| "200M,2G".to_owned());
            let sizes = sizes
                .split(',')
                .map(parse_size)
                .collect::<Result<Vec<_>, _>>()?;
            let runs = parsed.optional("--runs").map_or(Ok(3), |r| {
                r.parse::<usize>()
                    .map_err(|_| "--runs: not a number".to_owned())
            })?;
            if runs == 0 {
                return Err("--runs: must be at least 1".to_owned());
            }
            let dir = parsed
                .optional("--dir")
                .map_or_else(std::env::temp_dir, PathBuf::from);
            let timer = parsed
                .optional("--timer")
                .map_or(Ok(bench::Timer::Rusage), |t| bench::Timer::parse(&t))?;
            parsed.positionals::<0>()?;
            bench::run(&sizes, runs, &dir, timer)
        }
        "interop" => {
            let dir = parsed
                .optional("--dir")
                .map_or_else(std::env::temp_dir, PathBuf::from);
            parsed.positionals::<0>()?;
            interop::run(&dir)
        }
        #[cfg(target_os = "macos")]
        "keychain-probe" => {
            let keep = parsed.optional("--keep").is_some_and(|v| v == "yes");
            parsed.positionals::<0>()?;
            crate::keychain::probe(keep);
            Ok(())
        }
        _ => Err(USAGE.to_owned()),
    }
}

pub fn encrypt(
    opt: Opt,
    key_path: &Path,
    input: &Path,
    output: &Path,
) -> Result<Manifest, SpikeError> {
    let info = SnapshotInfo::spike();
    match opt {
        Opt::A => opt_a::encrypt(input, output, &load_or_create_age_key(key_path)?, &info),
        Opt::B => opt_b::encrypt(
            input,
            output,
            &load_or_create_recovery_key(key_path)?,
            &info,
        ),
    }
}

pub fn decrypt(
    opt: Opt,
    key_path: &Path,
    input: &Path,
    output: &Path,
    tmp_dir: &Path,
) -> Result<Manifest, SpikeError> {
    let text = read_key_file(key_path)?;
    match opt {
        Opt::A => opt_a::decrypt(input, output, tmp_dir, &AgeKey::from_identity_file(&text)?),
        Opt::B => opt_b::decrypt(input, output, tmp_dir, &RecoveryKey::decode(&text)?),
    }
}

/// Loads the key file for `opt` at `path`, creating it (mode 0600) if missing.
pub fn ensure_key_file(opt: Opt, path: &Path) -> Result<(), SpikeError> {
    match opt {
        Opt::A => load_or_create_age_key(path).map(drop),
        Opt::B => load_or_create_recovery_key(path).map(drop),
    }
}

fn load_or_create_age_key(path: &Path) -> Result<AgeKey, SpikeError> {
    if path.exists() {
        return AgeKey::from_identity_file(&read_key_file(path)?);
    }
    let key = AgeKey::generate();
    write_key_file(path, &key.to_identity_file())?;
    eprintln!(
        "generated a new age identity in {} (recipient {})",
        path.display(),
        key.recipient()
    );
    Ok(key)
}

fn load_or_create_recovery_key(path: &Path) -> Result<RecoveryKey, SpikeError> {
    if path.exists() {
        return RecoveryKey::decode(&read_key_file(path)?);
    }
    let key = RecoveryKey::generate()?;
    write_key_file(
        path,
        &Zeroizing::new(format!("{}\n", key.encode().as_str())),
    )?;
    eprintln!(
        "generated a new recovery key in {} ({key:?})",
        path.display()
    );
    Ok(key)
}

fn read_key_file(path: &Path) -> Result<Zeroizing<String>, SpikeError> {
    let mut text = Zeroizing::new(String::new());
    File::open(path)?.read_to_string(&mut text)?;
    Ok(text)
}

pub fn write_key_file(path: &Path, text: &str) -> Result<(), SpikeError> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()?;
    Ok(())
}

fn print_manifest(manifest: &Manifest) {
    match serde_json::to_string_pretty(manifest) {
        Ok(json) => println!("{json}"),
        Err(_) => println!("{manifest:?}"),
    }
}

/// `12345`, `64K`, `200M`, `2G` (decimal multiples).
pub fn parse_size(text: &str) -> Result<u64, String> {
    let text = text.trim();
    let (digits, multiplier) = match text.chars().last() {
        Some('K' | 'k') => (&text[..text.len() - 1], 1_000),
        Some('M' | 'm') => (&text[..text.len() - 1], 1_000_000),
        Some('G' | 'g') => (&text[..text.len() - 1], 1_000_000_000),
        _ => (text, 1),
    };
    digits
        .parse::<u64>()
        .ok()
        .and_then(|n| n.checked_mul(multiplier))
        .ok_or_else(|| format!("invalid size {text:?}"))
}

/// Writes `size` bytes of OS randomness to `path`, 1 MiB at a time.
pub fn gen_random(path: &Path, size: u64) -> io::Result<()> {
    let mut file = io::BufWriter::new(File::create(path)?);
    let mut block = vec![0_u8; 1 << 20];
    let mut left = size;
    while left > 0 {
        let n = usize::try_from(left.min(block.len() as u64)).unwrap_or(block.len());
        getrandom::fill(&mut block[..n]).map_err(|_| io::Error::other("no system randomness"))?;
        file.write_all(&block[..n])?;
        left -= n as u64;
    }
    file.into_inner()
        .map_err(io::IntoInnerError::into_error)?
        .sync_all()
}

/// `--flag value` pairs and positionals, in any order.
#[derive(Debug)]
struct Args {
    flags: Vec<(String, String)>,
    positionals: Vec<String>,
}

impl Args {
    fn parse(args: &[String]) -> Result<Self, String> {
        let mut flags = Vec::new();
        let mut positionals = Vec::new();
        let mut iter = args.iter();
        while let Some(arg) = iter.next() {
            if arg.starts_with("--") {
                let value = iter.next().ok_or_else(|| format!("{arg}: missing value"))?;
                flags.push((arg.clone(), value.clone()));
            } else {
                positionals.push(arg.clone());
            }
        }
        Ok(Self { flags, positionals })
    }

    fn optional(&mut self, name: &str) -> Option<String> {
        let index = self.flags.iter().position(|(flag, _)| flag == name)?;
        Some(self.flags.remove(index).1)
    }

    fn required(&mut self, name: &str) -> Result<String, String> {
        self.optional(name)
            .ok_or_else(|| format!("{name} is required\n{USAGE}"))
    }

    fn positionals<const N: usize>(&mut self) -> Result<[String; N], String> {
        if let Some((flag, _)) = self.flags.first() {
            return Err(format!("unknown flag {flag}\n{USAGE}"));
        }
        std::mem::take(&mut self.positionals)
            .try_into()
            .map_err(|_| format!("expected {N} positional argument(s)\n{USAGE}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_sizes() {
        assert_eq!(parse_size("200M"), Ok(200_000_000));
        assert_eq!(parse_size("2G"), Ok(2_000_000_000));
        assert_eq!(parse_size("64k"), Ok(64_000));
        assert_eq!(parse_size("12345"), Ok(12_345));
        assert!(parse_size("2T").is_err());
        assert!(parse_size("").is_err());
    }

    #[test]
    fn parses_flags_and_positionals() {
        let args: Vec<String> = ["--opt", "a", "in", "--key", "k", "out"]
            .map(String::from)
            .to_vec();
        let mut parsed = Args::parse(&args).unwrap();
        assert_eq!(parsed.required("--opt").unwrap(), "a");
        assert_eq!(parsed.required("--key").unwrap(), "k");
        assert_eq!(
            parsed.positionals::<2>().unwrap(),
            ["in".to_owned(), "out".to_owned()]
        );
    }

    #[test]
    fn rejects_unknown_flags() {
        let args: Vec<String> = ["--nope", "x"].map(String::from).to_vec();
        assert!(Args::parse(&args).unwrap().positionals::<0>().is_err());
        assert!(Opt::parse("c").is_err());
    }

    #[test]
    fn gen_writes_the_requested_size() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("r");
        gen_random(&path, 1_500_000).unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().len(), 1_500_000);
    }
}
