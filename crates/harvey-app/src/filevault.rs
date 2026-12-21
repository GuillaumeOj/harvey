//! Whether FileVault protects the startup disk (NFR-02, #46): shown on the onboarding's welcome step and in
//! Settings › À propos. A warning when off, never a blocker.
//!
//! - Real (macOS, not `fake-platform`): `/usr/bin/fdesetup isactive`, run directly (absolute path, no shell, empty
//!   environment), killed after [`TIMEOUT`]. Exit 0 with `true` → active; exit 1 with `false` → inactive; anything
//!   else → unknown. At most [`MAX_OUTPUT`] bytes of stdout are read, and never logged.
//! - Fake (`fake-platform`, every other OS): `HARVEY_FAKE_FILEVAULT` = `active` | `inactive` | `unknown`, read once
//!   at startup; unset → `active`.
//!
//! The parser sits behind [`FileVaultProbe`], so it is tested with a fake probe; [`FileVaultCheck`] caches the result
//! for [`CACHE_TTL`] in `AppState`.

use std::fmt;
use std::sync::Arc;
use std::time::{Duration, Instant};

use harvey_core::onboarding::FileVaultStatus;
use tokio::sync::Mutex;

/// How long `fdesetup` may run before it is killed.
pub const TIMEOUT: Duration = Duration::from_secs(2);

/// How long a result is reused: `onboarding_state` and `settings_about` may be called often.
pub const CACHE_TTL: Duration = Duration::from_secs(60);

/// The most stdout bytes read: `true\n` or `false\n` fit.
pub const MAX_OUTPUT: u64 = 16;

/// How one run of the check ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunOutcome {
    /// It exited with `code`; `stdout` holds at most [`MAX_OUTPUT`] bytes.
    Exited { code: i32, stdout: Vec<u8> },
    /// A signal ended it.
    Signaled,
    /// It could not be started (or waited for).
    SpawnFailed,
    /// It ran past [`TIMEOUT`] and was killed.
    TimedOut,
}

/// Runs the check once. Blocking: [`FileVaultCheck`] calls it on the blocking pool.
pub trait FileVaultProbe: Send + Sync {
    fn probe(&self) -> RunOutcome;
}

/// The status a run means. An `unknown` logs `filevault.check_failed` with its reason kind only.
pub fn status_of(outcome: &RunOutcome) -> FileVaultStatus {
    let failed = |reason: &'static str| {
        tracing::warn!(reason, "filevault.check_failed");
        FileVaultStatus::Unknown
    };
    match outcome {
        RunOutcome::Exited { code, stdout } => {
            let text = std::str::from_utf8(stdout).map(str::trim);
            match (code, text) {
                (0, Ok("true")) => FileVaultStatus::Active,
                (1, Ok("false")) => FileVaultStatus::Inactive,
                (0 | 1, _) => failed("output"),
                _ => failed("exit"),
            }
        }
        RunOutcome::Signaled => failed("exit"),
        RunOutcome::SpawnFailed => failed("spawn"),
        RunOutcome::TimedOut => failed("timeout"),
    }
}

/// The FileVault status, cached for [`CACHE_TTL`].
pub struct FileVaultCheck {
    probe: Arc<dyn FileVaultProbe>,
    /// Held across a probe, so concurrent callers share one run.
    last: Mutex<Option<(Instant, FileVaultStatus)>>,
}

impl fmt::Debug for FileVaultCheck {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("FileVaultCheck").finish_non_exhaustive()
    }
}

impl FileVaultCheck {
    pub fn new(probe: Arc<dyn FileVaultProbe>) -> Self {
        Self {
            probe,
            last: Mutex::new(None),
        }
    }

    /// The check of this build: `fdesetup` on macOS, the fake otherwise or with `fake-platform`.
    pub fn platform() -> Self {
        #[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
        let probe = Arc::new(real::Fdesetup);
        #[cfg(any(not(target_os = "macos"), feature = "fake-platform"))]
        let probe = Arc::new(FakeProbe::from_env());
        Self::new(probe)
    }

    /// The status, from the cache when younger than [`CACHE_TTL`].
    pub async fn status(&self) -> FileVaultStatus {
        self.status_at(Instant::now()).await
    }

    async fn status_at(&self, now: Instant) -> FileVaultStatus {
        let mut last = self.last.lock().await;
        if let Some((at, status)) = *last
            && now.saturating_duration_since(at) < CACHE_TTL
        {
            return status;
        }
        let probe = Arc::clone(&self.probe);
        let outcome = tokio::task::spawn_blocking(move || probe.probe())
            .await
            .unwrap_or(RunOutcome::SpawnFailed);
        let status = status_of(&outcome);
        *last = Some((now, status));
        status
    }
}

/// The fake check: built for `fake-platform`, every other OS, and the tests.
#[cfg(any(test, not(target_os = "macos"), feature = "fake-platform"))]
mod fake {
    use harvey_core::onboarding::FileVaultStatus;

    use super::{FileVaultProbe, RunOutcome};

    /// The fake's environment variable.
    pub const FAKE_ENV: &str = "HARVEY_FAKE_FILEVAULT";

    /// The fake check: a fixed status, from `HARVEY_FAKE_FILEVAULT`.
    #[derive(Debug, Clone, Copy)]
    pub struct FakeProbe(FileVaultStatus);
    impl FakeProbe {
        pub const fn new(status: FileVaultStatus) -> Self {
            Self(status)
        }

        /// Reads [`FAKE_ENV`] once.
        pub fn from_env() -> Self {
            Self(fake_status(std::env::var(FAKE_ENV).ok().as_deref()))
        }
    }

    impl FileVaultProbe for FakeProbe {
        /// What `fdesetup` would answer for the status.
        fn probe(&self) -> RunOutcome {
            match self.0 {
                FileVaultStatus::Active => RunOutcome::Exited {
                    code: 0,
                    stdout: b"true\n".to_vec(),
                },
                FileVaultStatus::Inactive => RunOutcome::Exited {
                    code: 1,
                    stdout: b"false\n".to_vec(),
                },
                FileVaultStatus::Unknown => RunOutcome::TimedOut,
            }
        }
    }

    /// The fake's status for a value of [`FAKE_ENV`]: unset → active; an unrecognised value → active, with a warning
    /// naming the variable only.
    pub fn fake_status(value: Option<&str>) -> FileVaultStatus {
        match value {
            None | Some("active") => FileVaultStatus::Active,
            Some("inactive") => FileVaultStatus::Inactive,
            Some("unknown") => FileVaultStatus::Unknown,
            Some(_) => {
                tracing::warn!(
                    var = FAKE_ENV,
                    "unrecognised fake FileVault status; using active"
                );
                FileVaultStatus::Active
            }
        }
    }
}

#[cfg(any(test, not(target_os = "macos"), feature = "fake-platform"))]
pub use fake::{FAKE_ENV, FakeProbe, fake_status};

#[cfg(all(target_os = "macos", not(feature = "fake-platform")))]
mod real {
    use std::io::Read;
    use std::path::Path;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    use super::{FileVaultProbe, MAX_OUTPUT, RunOutcome, TIMEOUT};

    /// `fdesetup`'s absolute path: never resolved through `PATH`.
    const FDESETUP: &str = "/usr/bin/fdesetup";

    /// How often a running child is polled.
    const POLL: Duration = Duration::from_millis(20);

    /// `/usr/bin/fdesetup isactive`.
    #[derive(Debug, Clone, Copy)]
    pub struct Fdesetup;

    impl FileVaultProbe for Fdesetup {
        fn probe(&self) -> RunOutcome {
            run(Path::new(FDESETUP), &["isactive"], TIMEOUT)
        }
    }

    /// Runs `program` directly (no shell, empty environment, no stdin), waits at most `timeout`, then kills it. Reads
    /// at most [`MAX_OUTPUT`] bytes of stdout once it exited (the pipe holds far more, so the child never blocks on
    /// it); stderr is discarded.
    pub fn run(program: &Path, args: &[&str], timeout: Duration) -> RunOutcome {
        let spawned = Command::new(program)
            .args(args)
            .env_clear()
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn();
        let Ok(mut child) = spawned else {
            return RunOutcome::SpawnFailed;
        };
        let deadline = Instant::now() + timeout;
        loop {
            match child.try_wait() {
                Ok(Some(status)) => {
                    let mut stdout = Vec::new();
                    if let Some(pipe) = child.stdout.take() {
                        // A read error leaves what was read: the parser then says `output`.
                        let _ = pipe.take(MAX_OUTPUT).read_to_end(&mut stdout);
                    }
                    return status
                        .code()
                        .map_or(RunOutcome::Signaled, |code| RunOutcome::Exited {
                            code,
                            stdout,
                        });
                }
                Ok(None) if Instant::now() < deadline => std::thread::sleep(POLL),
                waited => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return if waited.is_ok() {
                        RunOutcome::TimedOut
                    } else {
                        RunOutcome::SpawnFailed
                    };
                }
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn sh(script: &str, timeout: Duration) -> RunOutcome {
            run(Path::new("/bin/sh"), &["-c", script], timeout)
        }

        #[test]
        fn an_exit_code_and_its_output_are_reported() {
            assert_eq!(
                sh("echo true", TIMEOUT),
                RunOutcome::Exited {
                    code: 0,
                    stdout: b"true\n".to_vec()
                }
            );
            assert_eq!(
                sh("echo false; exit 1", TIMEOUT),
                RunOutcome::Exited {
                    code: 1,
                    stdout: b"false\n".to_vec()
                }
            );
        }

        #[test]
        fn the_output_is_capped() {
            let RunOutcome::Exited { stdout, .. } = sh("printf '%0100d' 0", TIMEOUT) else {
                panic!("expected an exit");
            };
            assert_eq!(stdout.len() as u64, MAX_OUTPUT);
        }

        #[test]
        fn the_environment_is_empty() {
            let RunOutcome::Exited { stdout, .. } = sh("printf %s \"${HOME:-none}\"", TIMEOUT)
            else {
                panic!("expected an exit");
            };
            assert_eq!(stdout, b"none");
        }

        #[test]
        fn a_slow_child_is_killed_at_the_timeout() {
            let started = Instant::now();
            assert_eq!(
                run(Path::new("/bin/sleep"), &["5"], Duration::from_millis(100)),
                RunOutcome::TimedOut
            );
            assert!(started.elapsed() < Duration::from_secs(4));
        }

        #[test]
        fn a_signal_is_not_an_exit_code() {
            assert_eq!(sh("kill -9 $$", TIMEOUT), RunOutcome::Signaled);
        }

        #[test]
        fn a_missing_program_is_a_spawn_failure() {
            assert_eq!(
                run(Path::new("/nonexistent/fdesetup"), &[], TIMEOUT),
                RunOutcome::SpawnFailed
            );
        }

        #[test]
        fn fdesetup_answers_something_the_parser_reads() {
            // Whatever this Mac's FileVault state, the real tool exits within the timeout.
            assert_ne!(Fdesetup.probe(), RunOutcome::TimedOut);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;

    fn exited(code: i32, stdout: &str) -> RunOutcome {
        RunOutcome::Exited {
            code,
            stdout: stdout.as_bytes().to_vec(),
        }
    }

    #[test]
    fn exit_0_with_true_is_active_and_exit_1_with_false_is_inactive() {
        assert_eq!(status_of(&exited(0, "true\n")), FileVaultStatus::Active);
        assert_eq!(status_of(&exited(0, "  true ")), FileVaultStatus::Active);
        assert_eq!(status_of(&exited(1, "false\n")), FileVaultStatus::Inactive);
    }

    #[test]
    fn an_expected_exit_with_unexpected_output_is_unknown() {
        assert_eq!(status_of(&exited(0, "false")), FileVaultStatus::Unknown);
        assert_eq!(status_of(&exited(0, "")), FileVaultStatus::Unknown);
        assert_eq!(status_of(&exited(1, "true")), FileVaultStatus::Unknown);
        assert_eq!(
            status_of(&exited(1, "FileVault is Off.")),
            FileVaultStatus::Unknown
        );
        let not_utf8 = RunOutcome::Exited {
            code: 0,
            stdout: vec![0xff, 0xfe],
        };
        assert_eq!(status_of(&not_utf8), FileVaultStatus::Unknown);
    }

    #[test]
    fn any_other_end_is_unknown() {
        assert_eq!(status_of(&exited(2, "true")), FileVaultStatus::Unknown);
        assert_eq!(status_of(&exited(-1, "")), FileVaultStatus::Unknown);
        assert_eq!(status_of(&RunOutcome::Signaled), FileVaultStatus::Unknown);
        assert_eq!(
            status_of(&RunOutcome::SpawnFailed),
            FileVaultStatus::Unknown
        );
        assert_eq!(status_of(&RunOutcome::TimedOut), FileVaultStatus::Unknown);
    }

    #[test]
    fn the_fake_reads_its_variable_with_active_by_default() {
        assert_eq!(fake_status(None), FileVaultStatus::Active);
        assert_eq!(fake_status(Some("active")), FileVaultStatus::Active);
        assert_eq!(fake_status(Some("inactive")), FileVaultStatus::Inactive);
        assert_eq!(fake_status(Some("unknown")), FileVaultStatus::Unknown);
        assert_eq!(fake_status(Some("off")), FileVaultStatus::Active);
    }

    #[test]
    fn the_fake_reads_the_environment() {
        // The variable is unset in tests, or set by whoever runs them: either way a status.
        let _ = FakeProbe::from_env().probe();
    }

    #[test]
    fn the_fake_answers_like_fdesetup() {
        for status in [
            FileVaultStatus::Active,
            FileVaultStatus::Inactive,
            FileVaultStatus::Unknown,
        ] {
            assert_eq!(status_of(&FakeProbe::new(status).probe()), status);
        }
    }

    /// Counts its runs.
    struct Counting {
        runs: AtomicUsize,
        outcome: RunOutcome,
    }

    impl FileVaultProbe for Counting {
        fn probe(&self) -> RunOutcome {
            self.runs.fetch_add(1, Ordering::SeqCst);
            self.outcome.clone()
        }
    }

    #[tokio::test]
    async fn the_result_is_cached_for_a_minute() {
        let probe = Arc::new(Counting {
            runs: AtomicUsize::new(0),
            outcome: exited(1, "false\n"),
        });
        let check = FileVaultCheck::new(probe.clone());
        let t0 = Instant::now();
        assert_eq!(check.status_at(t0).await, FileVaultStatus::Inactive);
        assert_eq!(
            check
                .status_at(t0 + CACHE_TTL - Duration::from_millis(1))
                .await,
            FileVaultStatus::Inactive
        );
        assert_eq!(probe.runs.load(Ordering::SeqCst), 1);
        check.status_at(t0 + CACHE_TTL).await;
        assert_eq!(probe.runs.load(Ordering::SeqCst), 2);
        // `status()` goes through the same cache.
        check.status().await;
        assert!(probe.runs.load(Ordering::SeqCst) <= 3);
        assert!(format!("{check:?}").starts_with("FileVaultCheck"));
    }

    #[tokio::test]
    async fn the_platform_check_answers() {
        // The fake (default active) or the real tool: either way a status, never a panic.
        let _ = FileVaultCheck::platform().status().await;
    }
}
