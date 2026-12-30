//! The test environment and the writer processes: a temp data dir, `setup`, spawning `harvey-writer`, the go-file
//! barrier, per-process timeouts, seeds and scale.

use std::cell::{Cell, RefCell};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use harvey_core::Source;
use harvey_db::{DataDir, Db, DbConfig, OpenRole};

pub use crate::protocol::Summary;
use crate::protocol::{VERSION_N, ready_file};

/// Every process gets this long on top of its own expected run time ([`Writer::expected_run`]) before it is killed
/// and the test fails; also the longest [`Env::go`] waits for writers to connect.
pub const TIMEOUT_MARGIN: Duration = Duration::from_secs(30);
/// Lines of a writer's stderr kept in a failure message.
const STDERR_TAIL: usize = 20;

/// A `harvey-writer` invocation. Durations and counts are passed as given: scale them with [`Env::ms`] and
/// [`Env::n`].
#[derive(Debug, Clone)]
pub struct Writer {
    pub id: String,
    mode: &'static str,
    role: Source,
    version: u32,
    /// Takes part in the start barrier (`--go-file`): every mode but `setup`.
    barrier: bool,
    ops: Option<u64>,
    duration_ms: Option<u64>,
    rate: u32,
    burst: u32,
    hold_ms: u64,
    delay_ms: u64,
    gap_ms: u64,
    /// Also ends at [`Env::stop`].
    stoppable: bool,
}

impl Writer {
    /// `--scenario mode --role role --writer-id id`, at schema version N.
    pub fn new(mode: &'static str, role: Source, id: &str) -> Self {
        Self {
            id: id.to_owned(),
            mode,
            role,
            version: VERSION_N,
            barrier: true,
            ops: None,
            duration_ms: None,
            rate: 0,
            burst: 1,
            hold_ms: 0,
            delay_ms: 0,
            gap_ms: 0,
            stoppable: false,
        }
    }

    /// A `write` loop.
    pub fn write(role: Source, id: &str) -> Self {
        Self::new("write", role, id)
    }

    pub fn version(mut self, v: u32) -> Self {
        self.version = v;
        self
    }
    pub fn ops(mut self, n: u64) -> Self {
        self.ops = Some(n);
        self
    }
    pub fn duration_ms(mut self, ms: u64) -> Self {
        self.duration_ms = Some(ms);
        self
    }
    pub fn rate(mut self, per_s: u32) -> Self {
        self.rate = per_s;
        self
    }
    pub fn burst(mut self, k: u32) -> Self {
        self.burst = k;
        self
    }
    pub fn hold_ms(mut self, ms: u64) -> Self {
        self.hold_ms = ms;
        self
    }
    pub fn delay_ms(mut self, ms: u64) -> Self {
        self.delay_ms = ms;
        self
    }
    pub fn gap_ms(mut self, ms: u64) -> Self {
        self.gap_ms = ms;
        self
    }
    /// The loop also ends at [`Env::stop`], for a scenario that cannot tell its length in advance: `--duration-ms` is
    /// then only the upper bound.
    pub fn stoppable(mut self) -> Self {
        self.stoppable = true;
        self
    }

    /// How long the process should run after the go file: `--duration-ms` (or `--ops` at `--rate`), plus
    /// `--delay-ms`, `--gap-ms` and `--hold-ms`.
    fn expected_run(&self) -> Duration {
        let paced = match (self.ops, self.rate) {
            (Some(n), r) if r > 0 => n * 1000 / u64::from(r),
            _ => 0,
        };
        // The loop stops at whichever of `--duration-ms` and `--ops` comes first.
        let run = match (self.duration_ms, paced) {
            (Some(d), p) if p > 0 => d.min(p),
            (Some(d), _) => d,
            (None, p) => p,
        };
        Duration::from_millis(run + self.hold_ms + self.delay_ms + self.gap_ms)
    }
}

/// What the failure message shows of one process: its summary line or exit status, and its stderr tail.
#[derive(Debug)]
struct Finished {
    writer: String,
    outcome: String,
    stderr_tail: String,
}

/// One scenario run: its own temp data dir and go file, the base seed and scale, and a log of every process for the
/// failure message.
#[derive(Debug)]
pub struct Env {
    _tmp: tempfile::TempDir,
    data_dir: PathBuf,
    go_file: PathBuf,
    stop_file: PathBuf,
    pub seed: u64,
    pub scale: f64,
    next_index: Cell<u64>,
    /// `(writer id, ready file)` of every barrier writer spawned since the last [`go`](Self::go).
    pending_ready: RefCell<Vec<(String, PathBuf)>>,
    log: RefCell<Vec<Finished>>,
    rt: tokio::runtime::Runtime,
}

impl Env {
    pub fn new() -> Self {
        let tmp = tempfile::tempdir().expect("tempdir");
        let seed = match std::env::var("HARVEY_CONCURRENCY_SEED") {
            Ok(s) => s.parse().expect("HARVEY_CONCURRENCY_SEED: a u64"),
            Err(_) => {
                let nanos = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos();
                // The low bits vary; keep it short enough to type back.
                u64::try_from(nanos % 1_000_000_000_000).unwrap_or(1)
            }
        };
        let scale = match std::env::var("HARVEY_CONCURRENCY_SCALE") {
            Ok(s) => s
                .parse::<f64>()
                .ok()
                .filter(|f| f.is_finite() && *f > 0.0)
                .expect("HARVEY_CONCURRENCY_SCALE: a positive number"),
            Err(_) => 1.0,
        };
        Self {
            data_dir: tmp.path().join("Harvey"),
            go_file: tmp.path().join("go"),
            stop_file: tmp.path().join("stop"),
            _tmp: tmp,
            seed,
            scale,
            next_index: Cell::new(0),
            pending_ready: RefCell::new(Vec::new()),
            log: RefCell::new(Vec::new()),
            rt: tokio::runtime::Builder::new_current_thread()
                .enable_time()
                .build()
                .expect("tokio runtime"),
        }
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    /// `ms` milliseconds scaled by `HARVEY_CONCURRENCY_SCALE` (at least 1).
    pub fn ms(&self, ms: u64) -> u64 {
        self.n(ms)
    }

    /// `ms` scaled, but never below `floor`: for waits that must outlast unscaled intervals (a client's check period).
    pub fn ms_at_least(&self, ms: u64, floor: u64) -> u64 {
        self.ms(ms).max(floor)
    }

    /// A count scaled by `HARVEY_CONCURRENCY_SCALE` (at least 1).
    pub fn n(&self, n: u64) -> u64 {
        #[allow(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            clippy::cast_precision_loss
        )]
        let scaled = (n as f64 * self.scale).round() as u64;
        scaled.max(1)
    }

    /// Runs `setup` (the app migrates to `version`) and waits for it.
    pub fn setup(&self, version: u32) -> Summary {
        let mut w = Writer::new("setup", Source::App, "setup").version(version);
        w.barrier = false;
        self.spawn(w).wait()
    }

    /// Spawns a writer with seed `base + index`. It connects, then waits for [`go`](Self::go).
    pub fn spawn(&self, w: Writer) -> Running<'_> {
        let index = self.next_index.get();
        self.next_index.set(index + 1);
        let seed = self.seed.wrapping_add(index);
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_harvey-writer"));
        cmd.arg("--data-dir")
            .arg(&self.data_dir)
            .args([
                "--scenario",
                w.mode,
                "--role",
                w.role.as_str(),
                "--writer-id",
                &w.id,
            ])
            .args(["--schema-version", &w.version.to_string()])
            .args(["--seed", &seed.to_string()])
            .args([
                "--rate",
                &w.rate.to_string(),
                "--burst",
                &w.burst.to_string(),
            ])
            .args([
                "--hold-ms",
                &w.hold_ms.to_string(),
                "--delay-ms",
                &w.delay_ms.to_string(),
                "--gap-ms",
                &w.gap_ms.to_string(),
            ]);
        if w.stoppable {
            cmd.arg("--stop-file").arg(&self.stop_file);
        }
        if let Some(n) = w.ops {
            cmd.args(["--ops", &n.to_string()]);
        }
        if let Some(ms) = w.duration_ms {
            cmd.args(["--duration-ms", &ms.to_string()]);
        }
        if w.barrier {
            cmd.arg("--go-file").arg(&self.go_file);
            self.pending_ready
                .borrow_mut()
                .push((w.id.clone(), ready_file(&self.go_file, &w.id)));
        }
        let mut child = cmd
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn harvey-writer");
        // Drained on threads so a full pipe never blocks the writer.
        let stdout = read_all(child.stdout.take().expect("stdout"));
        let stderr = read_all(child.stderr.take().expect("stderr"));
        Running {
            env: self,
            timeout: w.expected_run() + TIMEOUT_MARGIN,
            id: w.id,
            started: Instant::now(),
            child: Some(child),
            stdout: Some(stdout),
            stderr: Some(stderr),
        }
    }

    /// Waits until every writer spawned since the last call is connected (its ready file exists; panics after
    /// [`TIMEOUT_MARGIN`]), then releases them all at once.
    pub fn go(&self) {
        let pending = std::mem::take(&mut *self.pending_ready.borrow_mut());
        if !poll(TIMEOUT_MARGIN, || pending.iter().all(|(_, p)| p.exists())) {
            let missing: Vec<&str> = pending
                .iter()
                .filter(|(_, p)| !p.exists())
                .map(|(id, _)| id.as_str())
                .collect();
            panic!("writers never became ready: {missing:?}");
        }
        std::fs::write(&self.go_file, b"go").expect("go file");
    }

    /// Ends the loop of every [`stoppable`](Writer::stoppable) writer.
    pub fn stop(&self) {
        std::fs::write(&self.stop_file, b"stop").expect("stop file");
    }

    /// Waits (polling) until `path` exists; panics after `timeout`.
    pub fn wait_for_file(&self, path: &Path, timeout: Duration) -> String {
        let mut text = String::new();
        let found = poll(timeout, || {
            text = std::fs::read_to_string(path).unwrap_or_default();
            !text.is_empty()
        });
        assert!(found, "{} never appeared", path.display());
        text
    }

    /// Opens the database as a client built for `version`, for the verifiers.
    pub fn db(&self, version: u32) -> Db {
        let dir = DataDir::from_path(&self.data_dir).expect("data dir");
        self.block_on(Db::open(DbConfig::new(
            dir,
            OpenRole::Client {
                expected_version: version,
            },
        )))
        .expect("open for verification")
    }

    pub fn block_on<F: Future>(&self, f: F) -> F::Output {
        self.rt.block_on(f)
    }

    /// Every process so far: summary or status, and stderr tail.
    pub fn dump(&self) -> String {
        let mut s = String::new();
        for f in self.log.borrow().iter() {
            s.push_str(&format!("--- {}: {}\n", f.writer, f.outcome));
            if !f.stderr_tail.is_empty() {
                s.push_str(&format!("    stderr tail:\n{}\n", f.stderr_tail));
            }
        }
        s
    }

    fn record(&self, writer: &str, outcome: String, stderr: &[u8]) {
        let text = String::from_utf8_lossy(stderr);
        let lines: Vec<&str> = text.lines().collect();
        let tail = lines[lines.len().saturating_sub(STDERR_TAIL)..]
            .iter()
            .map(|l| format!("      {l}"))
            .collect::<Vec<_>>()
            .join("\n");
        self.log.borrow_mut().push(Finished {
            writer: writer.to_owned(),
            outcome,
            stderr_tail: tail,
        });
    }
}

/// A spawned writer. Dropping it before [`wait`](Self::wait) or [`kill`](Self::kill) (a panicking scenario) kills
/// the process and logs it.
#[derive(Debug)]
pub struct Running<'e> {
    env: &'e Env,
    pub id: String,
    timeout: Duration,
    started: Instant,
    child: Option<Child>,
    stdout: Option<JoinHandle<Vec<u8>>>,
    stderr: Option<JoinHandle<Vec<u8>>>,
}

impl Running<'_> {
    /// The process's own deadline: its expected run time plus [`TIMEOUT_MARGIN`].
    pub fn timeout(&self) -> Duration {
        self.timeout
    }

    /// Waits for the process (killed + test failure past its timeout), checks exit 0 and parses its summary.
    pub fn wait(mut self) -> Summary {
        let mut child = self.child.take().expect("not waited yet");
        let status = loop {
            if let Some(status) = child.try_wait().expect("try_wait") {
                break status;
            }
            if self.started.elapsed() > self.timeout {
                let _ = child.kill();
                let _ = child.wait();
                self.finish(format!("killed: timed out after {:?}", self.timeout));
                panic!("{} timed out after {:?}", self.id, self.timeout);
            }
            std::thread::sleep(Duration::from_millis(5));
        };
        let stdout = self.finish(describe(status));
        assert!(status.success(), "{} exited with {status}", self.id);
        let line = stdout.lines().last().unwrap_or_default();
        serde_json::from_str(line)
            .unwrap_or_else(|e| panic!("{}: summary is not valid JSON ({e}): {line:?}", self.id))
    }

    /// `SIGKILL` (`Child::kill` on Unix), then reap.
    pub fn kill(mut self) {
        let mut child = self.child.take().expect("not waited yet");
        child.kill().expect("kill");
        let status = child.wait().expect("wait");
        self.finish(format!("killed by the harness ({})", describe(status)));
    }

    /// Joins the readers and logs the outcome (the summary line when there is one). Returns stdout.
    fn finish(&mut self, status: String) -> String {
        let join =
            |h: Option<JoinHandle<Vec<u8>>>| h.and_then(|h| h.join().ok()).unwrap_or_default();
        let stdout = String::from_utf8_lossy(&join(self.stdout.take())).into_owned();
        let stderr = join(self.stderr.take());
        let outcome = match stdout.lines().last() {
            Some(line) => format!("{status}, summary {line}"),
            None => status,
        };
        self.env.record(&self.id, outcome, &stderr);
        stdout
    }
}

impl Drop for Running<'_> {
    fn drop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
            self.finish("killed: scenario ended before waiting for it".into());
        }
    }
}

fn describe(status: ExitStatus) -> String {
    use std::os::unix::process::ExitStatusExt;
    match (status.code(), status.signal()) {
        (Some(code), _) => format!("exit {code}"),
        (None, Some(sig)) => format!("signal {sig}"),
        _ => status.to_string(),
    }
}

/// Reads `pipe` to its end on a thread.
fn read_all(mut pipe: impl Read + Send + 'static) -> JoinHandle<Vec<u8>> {
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = pipe.read_to_end(&mut buf);
        buf
    })
}

/// Polls `done` every millisecond until it holds (`true`) or `timeout` passes (`false`).
fn poll(timeout: Duration, mut done: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        if done() {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(1));
    }
}
