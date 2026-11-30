//! SPIKE(#27): drives `harvey-mcp-spike` over stdio with line-delimited JSON-RPC (D3).
//!
//! Hermetic: `HARVEY_DATA_DIR` points at a temp dir, so it runs on Linux and macOS. On macOS the
//! server also runs its `codesign` probe at start, so this test covers that path too.

use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Receiver, channel};
use std::thread::JoinHandle;
use std::time::Duration;

use harvey_mcp::spike::db::READ_ONLY_ENV;
use harvey_mcp::spike::paths::DATA_DIR_ENV;
use harvey_mcp::spike::{MSG_MISSING, MSG_UPDATE};
use serde_json::{Value, json};

const BIN: &str = env!("CARGO_BIN_EXE_harvey-mcp-spike");
const TIMEOUT: Duration = Duration::from_secs(20);

fn helper(dir: &Path, args: &[&str]) {
    let out = Command::new(BIN)
        .args(args)
        .env(DATA_DIR_ENV, dir)
        .output()
        .expect("run helper");
    assert!(
        out.status.success(),
        "helper {args:?} failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

struct Server {
    child: Child,
    stdin: Option<ChildStdin>,
    lines: Receiver<String>,
    stdout: Vec<String>,
    stderr: JoinHandle<String>,
    next_id: i64,
}

impl Server {
    fn start(dir: &Path, envs: &[(&str, &str)]) -> Self {
        let mut child = Command::new(BIN)
            .env(DATA_DIR_ENV, dir)
            .envs(envs.iter().copied())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn server");
        let stdout = child.stdout.take().expect("stdout");
        let (tx, lines) = channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        let mut stderr = child.stderr.take().expect("stderr");
        let stderr = std::thread::spawn(move || {
            let mut text = String::new();
            let _ = stderr.read_to_string(&mut text);
            text
        });
        let stdin = child.stdin.take();
        Self {
            child,
            stdin,
            lines,
            stdout: Vec::new(),
            stderr,
            next_id: 1,
        }
    }

    fn send(&mut self, message: &Value) {
        let stdin = self.stdin.as_mut().expect("stdin open");
        writeln!(stdin, "{message}").expect("write request");
        stdin.flush().expect("flush");
    }

    fn notify(&mut self, method: &str) {
        self.send(&json!({ "jsonrpc": "2.0", "method": method }));
    }

    /// Sends a request and returns the `result` of the response with the same id.
    fn request(&mut self, method: &str, params: &Value) -> Value {
        let id = self.next_id;
        self.next_id += 1;
        self.send(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
        loop {
            let line = self
                .lines
                .recv_timeout(TIMEOUT)
                .expect("server answered in time");
            self.stdout.push(line.clone());
            let message: Value = serde_json::from_str(&line).expect("stdout line is JSON");
            if message["id"] == json!(id) {
                assert!(message.get("error").is_none(), "JSON-RPC error: {message}");
                return message["result"].clone();
            }
        }
    }

    fn initialize(&mut self) {
        let result = self.request(
            "initialize",
            &json!({
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": { "name": "spike_stdio", "version": "0" }
            }),
        );
        // Whatever version the server negotiates, it must answer with one.
        assert!(
            result["protocolVersion"].is_string(),
            "initialize result: {result}"
        );
        assert!(
            result["capabilities"]["tools"].is_object(),
            "initialize result: {result}"
        );
        self.notify("notifications/initialized");
    }

    fn ping(&mut self) -> Value {
        self.request(
            "tools/call",
            &json!({ "name": "spike_ping", "arguments": {} }),
        )
    }

    /// Closes stdin, waits for exit, and returns (every stdout line, stderr).
    fn finish(mut self) -> (Vec<String>, String) {
        drop(self.stdin.take());
        let mut waited = Duration::ZERO;
        let status = loop {
            if let Some(status) = self.child.try_wait().expect("try_wait") {
                break status;
            }
            assert!(waited < TIMEOUT, "server did not exit after stdin closed");
            std::thread::sleep(Duration::from_millis(20));
            waited += Duration::from_millis(20);
        };
        assert!(status.success(), "server exit status");
        while let Ok(line) = self.lines.recv_timeout(Duration::from_millis(200)) {
            self.stdout.push(line);
        }
        let stderr = self.stderr.join().expect("stderr thread");
        (self.stdout, stderr)
    }
}

fn error_text(result: &Value) -> &str {
    assert_eq!(
        result["isError"],
        json!(true),
        "expected a tool error: {result}"
    );
    result["content"][0]["text"].as_str().expect("error text")
}

fn assert_protocol_only(stdout: &[String]) {
    assert!(!stdout.is_empty());
    for line in stdout {
        let message: Value =
            serde_json::from_str(line).unwrap_or_else(|e| panic!("not JSON ({e}): {line}"));
        assert_eq!(message["jsonrpc"], json!("2.0"), "not JSON-RPC 2.0: {line}");
    }
}

fn assert_clean_stderr(stderr: &str, dir: &Path) {
    assert!(!stderr.contains("item-"), "row data on stderr:\n{stderr}");
    assert!(
        !stderr.contains(&*dir.to_string_lossy()),
        "data dir path on stderr:\n{stderr}"
    );
    if let Some(home) = std::env::var_os("HOME").filter(|h| h.len() > 1) {
        assert!(
            !stderr.contains(&*home.to_string_lossy()),
            "home path on stderr:\n{stderr}"
        );
    }
}

#[test]
fn ping_then_version_mismatch() {
    let dir = tempfile::tempdir().expect("tempdir");
    helper(dir.path(), &["seed", "--rows", "3"]);

    let mut server = Server::start(dir.path(), &[]);
    server.initialize();

    let tools = server.request("tools/list", &json!({}));
    let tools = tools["tools"].as_array().expect("tools array");
    assert_eq!(tools.len(), 1);
    assert_eq!(tools[0]["name"], json!("spike_ping"));
    assert_eq!(tools[0]["annotations"]["readOnlyHint"], json!(true));

    let result = server.ping();
    assert_eq!(result["isError"], json!(false), "{result}");
    assert_eq!(
        result["structuredContent"],
        json!({ "schema_version": 1, "row_count": 3 })
    );

    // The app updates the schema while the server runs: every later call refuses.
    helper(dir.path(), &["bump-version", "2"]);
    for _ in 0..2 {
        assert_eq!(error_text(&server.ping()), MSG_UPDATE);
    }

    let (stdout, stderr) = server.finish();
    assert_protocol_only(&stdout);
    assert_clean_stderr(&stderr, dir.path());
    if cfg!(target_os = "macos") {
        assert!(
            stderr.contains("signature_probe="),
            "codesign probe did not run:\n{stderr}"
        );
    }
}

#[test]
fn missing_database_is_refused_and_never_created() {
    let dir = tempfile::tempdir().expect("tempdir");
    let mut server = Server::start(dir.path(), &[]);
    server.initialize();
    assert_eq!(error_text(&server.ping()), MSG_MISSING);
    let (stdout, stderr) = server.finish();
    assert_protocol_only(&stdout);
    assert_clean_stderr(&stderr, dir.path());
    assert_eq!(
        std::fs::read_dir(dir.path()).expect("read dir").count(),
        0,
        "the server created a file"
    );
}

/// ADR-004 evidence: a `SQLITE_OPEN_READONLY` connection on a WAL database with no writer open
/// (after `seed` exits, `-wal` and `-shm` are gone) still reads, but creates `-wal` / `-shm` and
/// cannot remove them on close. The server's default rw + `query_only` connection leaves none.
#[test]
fn read_only_connection_without_writer() {
    let dir = tempfile::tempdir().expect("tempdir");
    helper(dir.path(), &["seed", "--rows", "2"]);
    let sidecars = |d: &Path| ["spike.sqlite-wal", "spike.sqlite-shm"].map(|f| d.join(f).exists());
    assert_eq!(sidecars(dir.path()), [false, false]);

    let mut server = Server::start(dir.path(), &[]);
    server.initialize();
    assert_eq!(server.ping()["structuredContent"]["row_count"], json!(2));
    let (stdout, _) = server.finish();
    assert_protocol_only(&stdout);
    assert_eq!(
        sidecars(dir.path()),
        [false, false],
        "rw + query_only left sidecar files"
    );

    let mut server = Server::start(dir.path(), &[(READ_ONLY_ENV, "1")]);
    server.initialize();
    assert_eq!(server.ping()["structuredContent"]["row_count"], json!(2));
    let (stdout, stderr) = server.finish();
    assert_protocol_only(&stdout);
    assert!(stderr.contains("db_open_mode=read-only"));
    assert_eq!(
        sidecars(dir.path()),
        [true, true],
        "read-only connection sidecar behaviour changed"
    );
}
