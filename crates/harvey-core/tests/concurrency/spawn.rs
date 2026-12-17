//! The test environment and the writer processes: a temp data dir, `setup`, spawning `harvey-writer`, the go-file
//! barrier, per-process timeouts, seeds and scale.

use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use harvey_db::{DataDir, Db, DbConfig, OpenRole};
use serde::Deserialize;
use serde_json::{Map, Value};

/// Every process gets this long on top of its own run time (`--duration-ms` + `--delay-ms` + `--hold-ms`) before it
/// is killed and the test fails.
const TIMEOUT_MARGIN: Duration = Duration::from_secs(30);
/// Lines of a writer's stderr kept in a failure message.
const STDERR_TAIL: usize = 20;

/// One writer's summary line (spec #38 §1). Mode-specific fields (`first`, `hold_from`, `outcome`, …) are in `extra`.
#[derive(Debug, Clone, Deserialize)]
#[allow(
    dead_code,
    reason = "every field is printed (Debug) in reports; scenarios read the ones they assert on"
)]
pub struct Summary {
    pub writer: String,
    pub role: String,
    pub seed: u64,
    pub committed: u64,
    pub busy_retries: u64,
    pub maintenance_rejections: u64,
    pub schema_mismatch: u64,
    pub generations_seen: Vec<i64>,
    pub errors: BTreeMap<String, u64>,
    pub elapsed_ms: u64,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

/// A `harvey-writer` invocation. Durations and counts are passed as given: scale them with [`Env::ms`] and
/// [`Env::n`].
#[derive(Debug, Clone)]
pub struct Writer {
    pub id: String,
    mode: &'static str,
    role: &'static str,
    version: u32,
    ops: Option<u64>,
    duration_ms: Option<u64>,
    rate: u32,
    burst: u32,
    hold_ms: u64,
    delay_ms: u64,
}

impl Writer {
    /// `--scenario mode --role role --writer-id id`, at schema version N.
    pub fn new(mode: &'static str, role: &'static str, id: &str) -> Self {
        Self {
            id: id.to_owned(),
            mode,
            role,
            version: crate::test_set::VERSION_N,
            ops: None,
            duration_ms: None,
            rate: 0,
            burst: 1,
            hold_ms: 0,
            delay_ms: 0,
        }
    }

    /// A `write` loop.
    pub fn write(role: &'static str, id: &str) -> Self {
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

    fn timeout(&self) -> Duration {
        Duration::from_millis(self.duration_ms.unwrap_or(0) + self.hold_ms + self.delay_ms)
            + TIMEOUT_MARGIN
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
    pub seed: u64,
    pub scale: f64,
    next_index: Cell<u64>,
    /// `(writer id, ready file)` of every writer spawned since the last [`go`](Self::go) that waits for it.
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
        self.spawn(Writer::new("setup", "app", "setup").version(version))
            .wait()
    }

    /// Spawns a writer with seed `base + index`. It connects, then waits for [`go`](Self::go).
    pub fn spawn(&self, w: Writer) -> Running<'_> {
        let index = self.next_index.get();
        self.next_index.set(index + 1);
        let seed = self.seed.wrapping_add(index);
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_harvey-writer"));
        cmd.arg("--data-dir")
            .arg(&self.data_dir)
            .arg("--go-file")
            .arg(&self.go_file)
            .args(["--scenario", w.mode, "--role", w.role, "--writer-id", &w.id])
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
            ]);
        if let Some(n) = w.ops {
            cmd.args(["--ops", &n.to_string()]);
        }
        if let Some(ms) = w.duration_ms {
            cmd.args(["--duration-ms", &ms.to_string()]);
        }
        if w.mode != "setup" {
            // `setup` never waits for the go file; every other mode writes its ready file once connected.
            let mut ready = self.go_file.as_os_str().to_owned();
            ready.push(format!(".{}.ready", w.id));
            self.pending_ready
                .borrow_mut()
                .push((w.id.clone(), PathBuf::from(ready)));
        }
        let mut child = cmd
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn harvey-writer");
        let mut out = child.stdout.take().expect("stdout");
        let stdout = std::thread::spawn(move || {
            let mut s = String::new();
            let _ = out.read_to_string(&mut s);
            s
        });
        let stderr = Arc::new(Mutex::new(Vec::new()));
        let mut err = child.stderr.take().expect("stderr");
        let sink = Arc::clone(&stderr);
        let stderr_reader = std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while let Ok(n) = err.read(&mut buf) {
                if n == 0 {
                    break;
                }
                sink.lock().unwrap().extend_from_slice(&buf[..n]);
            }
        });
        Running {
            env: self,
            timeout: w.timeout(),
            id: w.id,
            started: Instant::now(),
            child: Some(child),
            stdout: Some(stdout),
            stderr,
            stderr_reader: Some(stderr_reader),
        }
    }

    /// Waits until every writer spawned since the last call is connected (its ready file exists; panics after
    /// [`TIMEOUT_MARGIN`]), then releases them all at once.
    pub fn go(&self) {
        let pending = std::mem::take(&mut *self.pending_ready.borrow_mut());
        let deadline = Instant::now() + TIMEOUT_MARGIN;
        loop {
            let missing: Vec<&str> = pending
                .iter()
                .filter(|(_, path)| !path.exists())
                .map(|(id, _)| id.as_str())
                .collect();
            if missing.is_empty() {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "writers never became ready: {missing:?}"
            );
            std::thread::sleep(Duration::from_millis(1));
        }
        std::fs::write(&self.go_file, b"go").expect("go file");
    }

    /// Waits (polling) until `path` exists; panics after `timeout`.
    pub fn wait_for_file(&self, path: &Path, timeout: Duration) -> String {
        let deadline = Instant::now() + timeout;
        loop {
            if let Ok(text) = std::fs::read_to_string(path)
                && !text.is_empty()
            {
                return text;
            }
            assert!(
                Instant::now() < deadline,
                "{} never appeared",
                path.display()
            );
            std::thread::sleep(Duration::from_millis(1));
        }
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
    stdout: Option<JoinHandle<String>>,
    stderr: Arc<Mutex<Vec<u8>>>,
    stderr_reader: Option<JoinHandle<()>>,
}

impl Running<'_> {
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
        let stdout = self
            .stdout
            .take()
            .map(|h| h.join().unwrap_or_default())
            .unwrap_or_default();
        if let Some(h) = self.stderr_reader.take() {
            let _ = h.join();
        }
        let outcome = match stdout.lines().last() {
            Some(line) => format!("{status}, summary {line}"),
            None => status,
        };
        self.env
            .record(&self.id, outcome, &self.stderr.lock().unwrap());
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
