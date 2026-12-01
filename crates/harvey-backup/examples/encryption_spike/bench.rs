//! `bench`: runs this binary's `encrypt` / `decrypt` as child processes for
//! each size, option and run, prints one raw line per run, then a Markdown
//! table of medians. Inputs are random files in `dir` (default `$TMPDIR`),
//! deleted at the end; nothing is kept.
//!
//! Two timers:
//! - `rusage` (default): wall clock around spawn → `wait4(2)`, and the child's
//!   `ru_utime`, `ru_stime`, `ru_maxrss` from that same `wait4` call. This is
//!   the data `/usr/bin/time -l` prints, read without `time` (which needs
//!   `sysctl kern.clockrate`, denied by the agent sandbox).
//! - `time-l`: runs the child under macOS `/usr/bin/time -l` and parses it.

use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Instant;

use zeroize::Zeroizing;

use crate::cli::{Opt, gen_random, write_key_file};
use crate::opt_a::AgeKey;
use crate::recovery::RecoveryKey;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Timer {
    Rusage,
    TimeL,
}

impl Timer {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "rusage" => Ok(Self::Rusage),
            "time-l" => Ok(Self::TimeL),
            other => Err(format!("--timer: expected rusage or time-l, got {other:?}")),
        }
    }
}

/// One measurement: seconds, and max RSS in bytes.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Sample {
    pub real: f64,
    pub user: f64,
    pub sys: f64,
    pub max_rss: u64,
}

/// Parses macOS `/usr/bin/time -l` output (`… real … user … sys` and
/// `… maximum resident set size`, in bytes).
pub fn parse_time_l(stderr: &str) -> Option<Sample> {
    let mut sample = Sample::default();
    let mut seen = (false, false);
    for line in stderr.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        if let [real, "real", user, "user", sys, "sys", ..] = words.as_slice() {
            sample.real = real.parse().ok()?;
            sample.user = user.parse().ok()?;
            sample.sys = sys.parse().ok()?;
            seen.0 = true;
        } else if line.trim_end().ends_with("maximum resident set size") {
            sample.max_rss = words.first()?.parse().ok()?;
            seen.1 = true;
        }
    }
    (seen.0 && seen.1).then_some(sample)
}

pub fn median(values: &mut [f64]) -> f64 {
    values.sort_by(f64::total_cmp);
    let mid = values.len() / 2;
    match values.len() {
        0 => 0.0,
        n if n % 2 == 0 => (values[mid - 1] + values[mid]) / 2.0,
        _ => values[mid],
    }
}

#[derive(Debug)]
struct Row {
    size: u64,
    opt: Opt,
    op: &'static str,
    samples: Vec<Sample>,
}

pub fn run(sizes: &[u64], runs: usize, dir: &Path, timer: Timer) -> Result<(), String> {
    // `-l` is the BSD `time` of macOS; GNU `time` on Linux has no such flag.
    if timer == Timer::TimeL && !cfg!(target_os = "macos") {
        return Err("--timer time-l needs macOS /usr/bin/time -l".to_owned());
    }
    println!("# encryption_spike bench: timer {timer:?}, {runs} run(s) per case");
    let exe = std::env::current_exe().map_err(|e| format!("current_exe: {e}"))?;
    let work = tempfile::Builder::new()
        .prefix("harvey-encryption-bench-")
        .tempdir_in(dir)
        .map_err(|e| format!("bench dir: {e}"))?;
    let path = |name: &str| work.path().join(name);
    let key_path = |opt: Opt| path(&format!("key-{}.txt", opt.flag()));
    // Keys are written up front, so the first timed `encrypt` does not also
    // generate and `fsync` its key file.
    for opt in [Opt::A, Opt::B] {
        write_key(opt, &key_path(opt))?;
    }
    let mut rows = Vec::new();

    for &size in sizes {
        let input = path(&format!("in-{size}.bin"));
        gen_random(&input, size).map_err(|e| format!("gen: {e}"))?;
        for opt in [Opt::A, Opt::B] {
            let key = key_path(opt);
            let mut enc = Vec::new();
            let mut dec = Vec::new();
            for run in 1..=runs {
                let cipher = path("out.harvey-backup");
                let plain = path("restored.sqlite");
                let label = format!("size={size} opt={} run={run}", opt.flag());
                let mut encrypt = child(&exe, "encrypt", opt, &key, &input, &cipher, None);
                enc.push(measure(timer, &label, "encrypt", &mut encrypt)?);
                let mut decrypt = child(
                    &exe,
                    "decrypt",
                    opt,
                    &key,
                    &cipher,
                    &plain,
                    Some(work.path()),
                );
                dec.push(measure(timer, &label, "decrypt", &mut decrypt)?);
                for file in [&cipher, &plain] {
                    std::fs::remove_file(file).map_err(|e| format!("cleanup: {e}"))?;
                }
            }
            for (op, samples) in [("encrypt", enc), ("decrypt", dec)] {
                rows.push(Row {
                    size,
                    opt,
                    op,
                    samples,
                });
            }
        }
        std::fs::remove_file(&input).map_err(|e| format!("cleanup: {e}"))?;
    }
    print_table(&rows, runs);
    Ok(())
}

/// Writes a fresh key file for `opt` (mode 0600), as `encrypt` would.
fn write_key(opt: Opt, path: &Path) -> Result<(), String> {
    let text = match opt {
        Opt::A => AgeKey::generate().to_identity_file(),
        Opt::B => {
            let key = RecoveryKey::generate().map_err(|e| format!("key: {e}"))?;
            Zeroizing::new(format!("{}\n", key.encode().as_str()))
        }
    };
    write_key_file(path, &text).map_err(|e| format!("key: {e}"))
}

fn child(
    exe: &Path,
    command: &str,
    opt: Opt,
    key: &Path,
    input: &Path,
    output: &PathBuf,
    tmp_dir: Option<&Path>,
) -> Command {
    let mut cmd = Command::new(exe);
    cmd.arg(command)
        .args(["--opt", opt.flag()])
        .arg("--key")
        .arg(key);
    if let Some(tmp) = tmp_dir {
        cmd.arg("--tmp-dir").arg(tmp);
    }
    cmd.arg(input).arg(output);
    cmd
}

fn measure(timer: Timer, label: &str, command: &str, cmd: &mut Command) -> Result<Sample, String> {
    let sample = match timer {
        Timer::Rusage => rusage(cmd),
        Timer::TimeL => time_l(cmd),
    }
    .map_err(|e| format!("{label} {command}: {e}"))?;
    println!(
        "{label} {command}: real {:.2} s, user {:.2} s, sys {:.2} s, max RSS {} bytes",
        sample.real, sample.user, sample.sys, sample.max_rss
    );
    Ok(sample)
}

/// Spawns `cmd`, reaps it with `wait4(2)` and returns its resource usage.
fn rusage(cmd: &mut Command) -> Result<Sample, String> {
    // The manifest on stdout is not needed; stderr is one short line at most,
    // so it fits the pipe buffer while we wait.
    cmd.stdout(Stdio::null()).stderr(Stdio::piped());
    let start = Instant::now();
    let mut child = cmd.spawn().map_err(|e| format!("spawn: {e}"))?;
    let pid = libc::pid_t::try_from(child.id()).map_err(|_| "pid out of range".to_owned())?;
    let mut status: libc::c_int = 0;
    // SAFETY: `rusage` is a plain C struct of integers and timevals; all-zero
    // is a valid value.
    let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
    let reaped = loop {
        // SAFETY: `pid` is our own child, not reaped yet (we never call
        // `Child::wait`); `status` and `usage` are valid, exclusive out-pointers.
        let ret = unsafe { libc::wait4(pid, &raw mut status, 0, &raw mut usage) };
        if ret == -1 && std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
            continue;
        }
        break ret;
    };
    let real = start.elapsed().as_secs_f64();
    if reaped != pid {
        return Err(format!("wait4: {}", std::io::Error::last_os_error()));
    }
    let mut stderr = String::new();
    if let Some(mut pipe) = child.stderr.take() {
        let _ = pipe.read_to_string(&mut stderr);
    }
    if !(libc::WIFEXITED(status) && libc::WEXITSTATUS(status) == 0) {
        return Err(format!("child failed: {}", stderr.trim()));
    }
    // `tv_usec` is `i32` on macOS and `i64` on Linux: `f64::from` only takes the former.
    let seconds = |t: libc::timeval| t.tv_sec as f64 + t.tv_usec as f64 / 1e6;
    // ru_maxrss is in bytes on macOS and in KiB on Linux.
    let rss_unit: u64 = if cfg!(target_os = "macos") { 1 } else { 1024 };
    Ok(Sample {
        real,
        user: seconds(usage.ru_utime),
        sys: seconds(usage.ru_stime),
        max_rss: u64::try_from(usage.ru_maxrss).unwrap_or(0) * rss_unit,
    })
}

/// Runs `cmd` under `/usr/bin/time -l` (macOS) and parses its report.
fn time_l(cmd: &mut Command) -> Result<Sample, String> {
    let mut timed = Command::new("/usr/bin/time");
    timed.arg("-l").arg(cmd.get_program()).args(cmd.get_args());
    let result = timed
        .output()
        .map_err(|e| format!("spawn /usr/bin/time: {e}"))?;
    let stderr = String::from_utf8_lossy(&result.stderr);
    if !result.status.success() {
        return Err(format!("failed: {}", stderr.trim()));
    }
    parse_time_l(&stderr).ok_or_else(|| "cannot parse /usr/bin/time -l output".to_owned())
}

#[allow(clippy::cast_precision_loss)]
fn print_table(rows: &[Row], runs: usize) {
    println!();
    println!("## Medians of {runs} run(s) (MB = 10^6 bytes, RSS in MiB)");
    println!();
    println!("| size | option | op | wall s | MB/s | user+sys s | max RSS MiB |");
    println!("|---:|:---:|:---|---:|---:|---:|---:|");
    for row in rows {
        let mut wall: Vec<f64> = row.samples.iter().map(|s| s.real).collect();
        let mut cpu: Vec<f64> = row.samples.iter().map(|s| s.user + s.sys).collect();
        let mut rss: Vec<f64> = row
            .samples
            .iter()
            .map(|s| s.max_rss as f64 / 1_048_576.0)
            .collect();
        let wall = median(&mut wall);
        let mb = row.size as f64 / 1_000_000.0;
        println!(
            "| {mb} MB | {} | {} | {wall:.2} | {:.0} | {:.2} | {:.1} |",
            row.opt.flag().to_ascii_uppercase(),
            row.op,
            if wall > 0.0 { mb / wall } else { 0.0 },
            median(&mut cpu),
            median(&mut rss),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "        1.52 real         0.98 user         0.41 sys
            12632064  maximum resident set size
                   0  average shared memory size
             1234567  peak memory footprint";

    #[test]
    fn parses_time_l_output() {
        let sample = parse_time_l(SAMPLE).unwrap();
        assert_eq!(
            sample,
            Sample {
                real: 1.52,
                user: 0.98,
                sys: 0.41,
                max_rss: 12_632_064
            }
        );
        assert!(parse_time_l("garbage").is_none());
    }

    #[test]
    fn median_of_three() {
        assert!((median(&mut [3.0, 1.0, 2.0]) - 2.0).abs() < f64::EPSILON);
    }

    #[test]
    fn median_of_an_even_count_is_the_mean_of_the_middle_two() {
        assert!((median(&mut [4.0, 1.0, 3.0, 2.0]) - 2.5).abs() < f64::EPSILON);
        assert!(median(&mut []).abs() < f64::EPSILON);
    }
}
