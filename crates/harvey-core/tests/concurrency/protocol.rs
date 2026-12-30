//! The contract between the harness and `harvey-writer` (spec #38 §1–§2), included by both with `#[path]`: the test
//! migration set, the summary line, and the marker files.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use harvey_core::Source;
use harvey_db::{Generation, LATEST_SCHEMA_VERSION, MIGRATIONS, Migration};
use serde::{Deserialize, Serialize};

/// "Version N": the production schema plus `concurrency_item`.
pub const VERSION_N: u32 = LATEST_SCHEMA_VERSION + 1;
/// "Version N+1": plus a nullable column and an index, so a client built for N sees `SchemaMismatch`.
pub const VERSION_N1: u32 = LATEST_SCHEMA_VERSION + 2;

/// Creates `concurrency_item`. The restore scenario runs it on the production schema without moving its version: the
/// restore engine only opens a database at `LATEST_SCHEMA_VERSION`.
pub const T1: &str = include_str!("migrations/t1_concurrency_item.sql");
const T2: &str = include_str!("migrations/t2_concurrency_item_note.sql");

/// Every migration up to `version` (`1..=version`): the production ones, then `T1` (`concurrency_item`) and `T2`
/// (additive). Production migrations are not touched.
pub fn up_to(version: u32) -> Vec<Migration<'static>> {
    MIGRATIONS
        .iter()
        .copied()
        .chain([
            Migration {
                version: VERSION_N,
                name: "concurrency_item",
                sql: T1,
            },
            Migration {
                version: VERSION_N1,
                name: "concurrency_item_note",
                sql: T2,
            },
        ])
        .filter(|m| m.version <= version)
        .collect()
}

/// The file a `crash` writer creates in the data dir inside its open transaction, holding the uncommitted `seq`.
pub const IN_TX_FILE: &str = "in-tx";

/// The file in the data dir where `restore` leaves its safety copy, decrypted: its key lives in that process alone.
pub const SAFETY_DB_FILE: &str = "safety-copy.sqlite";

/// `<go file>.<writer id>.ready`: a process given `--go-file` writes it once connected (or when it ends before the
/// barrier); the harness writes the go file once every such process's ready file exists.
pub fn ready_file(go: &Path, writer_id: &str) -> PathBuf {
    let mut path = go.as_os_str().to_owned();
    path.push(format!(".{writer_id}.ready"));
    PathBuf::from(path)
}

/// One process's summary: one JSON line on stdout. Mode-specific parts are optional fields.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Summary {
    pub writer: String,
    pub role: Source,
    pub seed: u64,
    /// Rows committed (`seq = 1..=committed`); for `restore`, the `concurrency_item` rows of the restored
    /// backup.
    pub committed: u64,
    /// The pipeline exposes no retry counter: the operations that stayed busy after all of `RetryPolicy`'s retries
    /// (a `Storage` write, a busy `check`).
    pub busy_retries: u64,
    pub maintenance_rejections: u64,
    pub schema_mismatch: u64,
    /// Every maintenance generation seen, in order, without repeats.
    pub generations_seen: Vec<i64>,
    /// Any other failure, by kind.
    pub errors: BTreeMap<String, u64>,
    pub elapsed_ms: u64,
    /// `setup`, `maintain-migrate`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<Outcome>,
    /// `read-hold`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub read_hold: Option<ReadHold>,
}

impl Summary {
    pub fn new(writer: &str, role: Source, seed: u64) -> Self {
        Self {
            writer: writer.to_owned(),
            role,
            seed,
            committed: 0,
            busy_retries: 0,
            maintenance_rejections: 0,
            schema_mismatch: 0,
            generations_seen: Vec::new(),
            errors: BTreeMap::new(),
            elapsed_ms: 0,
            outcome: None,
            read_hold: None,
        }
    }

    pub fn error(&mut self, kind: String) {
        *self.errors.entry(kind).or_default() += 1;
    }

    pub fn saw(&mut self, generation: Generation) {
        if self.generations_seen.last() != Some(&generation.0) {
            self.generations_seen.push(generation.0);
        }
    }
}

/// A migration run: `from == to` when already up to date.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Outcome {
    pub from: u32,
    pub to: u32,
}

/// `read-hold`: both reads of the one transaction and the hold window (`UtcInstant` text, comparable with
/// `created_at`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReadHold {
    pub first: Snapshot,
    pub second: Snapshot,
    pub hold_from: String,
    pub hold_to: String,
}

/// What a reader sees of `concurrency_item` and `change_log` in one snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snapshot {
    pub count: i64,
    pub seq_sum: i64,
    pub max_id: String,
    pub change_log: i64,
}
