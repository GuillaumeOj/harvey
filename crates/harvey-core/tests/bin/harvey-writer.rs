//! `harvey-writer`: one stand-in process of the multi-process concurrency harness (spec #38 §1,
//! `docs/testing-concurrency.md`).
//!
//! It opens the live database through the real factory (`ManagedDb::open`, `check()` before each operation) and
//! writes through the real mutation pipeline (`Ctx::write` + `WriteTx::record`). One mode per `--scenario`; a
//! summary JSON object on stdout, logs on stderr. Test code only: built with `test-util` and `migrate`.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::{Duration, Instant};

use harvey_core::migrate::{HookFuture, MigrationHooks, MigrationOutcome, NoopHooks, run_with};
use harvey_core::{Actor, Change, Clock, CoreError, Ctx, Id, SystemClock, UtcInstant};
use harvey_db::{
    DataDir, Db, DbConfig, DbError, Generation, MaintenanceGuard, MaintenanceHooks, MaintenanceOp,
    ManagedDb, OpenRole,
};
use serde_json::{Value, json};
use sqlx::Row as _;

#[path = "../concurrency/test_set.rs"]
mod test_set;

const USAGE: &str = "usage: harvey-writer --data-dir <dir> --scenario <mode> [--role app|mcp|widget] \
[--schema-version <n>] [--ops <n>] [--duration-ms <ms>] [--rate <ops/s>] [--burst <k>] [--seed <u64>] \
[--writer-id <text>] [--go-file <path>] [--hold-ms <ms>] [--delay-ms <ms>]";

/// Sleep after a `Maintenance` refusal before trying the same `seq` again.
const MAINTENANCE_BACKOFF: Duration = Duration::from_millis(20);
/// Sleep after any other failed operation.
const ERROR_BACKOFF: Duration = Duration::from_millis(10);
/// The file a `crash` writer creates inside its open transaction, holding the uncommitted `seq`.
const IN_TX_FILE: &str = "in-tx";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Role {
    App,
    Mcp,
    Widget,
}

impl Role {
    fn parse(s: &str) -> Option<Self> {
        match s {
            "app" => Some(Self::App),
            "mcp" => Some(Self::Mcp),
            "widget" => Some(Self::Widget),
            _ => None,
        }
    }

    const fn name(self) -> &'static str {
        match self {
            Self::App => "app",
            Self::Mcp => "mcp",
            Self::Widget => "widget",
        }
    }

    const fn actor(self) -> Actor {
        match self {
            Self::App => Actor::app(),
            Self::Mcp => Actor::mcp(),
            Self::Widget => Actor::widget(),
        }
    }

    /// `App { latest_version }` for the app, `Client { expected_version }` for mcp and the widget.
    const fn open_role(self, version: u32) -> OpenRole {
        match self {
            Self::App => OpenRole::App {
                latest_version: version,
            },
            Self::Mcp | Self::Widget => OpenRole::Client {
                expected_version: version,
            },
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    Setup,
    Write,
    ReadHold,
    MaintainMigrate,
    MaintainRewrite,
    Crash,
}

impl Mode {
    fn parse(s: &str) -> Option<Self> {
        match s {
            "setup" => Some(Self::Setup),
            "write" => Some(Self::Write),
            "read-hold" => Some(Self::ReadHold),
            "maintain-migrate" => Some(Self::MaintainMigrate),
            "maintain-rewrite" => Some(Self::MaintainRewrite),
            "crash" => Some(Self::Crash),
            _ => None,
        }
    }
}

#[derive(Debug)]
struct Args {
    data_dir: PathBuf,
    mode: Mode,
    role: Role,
    schema_version: u32,
    ops: Option<u64>,
    duration: Option<Duration>,
    rate: u32,
    burst: u32,
    seed: u64,
    writer_id: String,
    go_file: Option<PathBuf>,
    hold: Duration,
    delay: Duration,
}

/// Hand-rolled: every flag takes one value; an unknown flag, a missing value or a bad number is a usage error.
fn parse_args(raw: impl Iterator<Item = String>) -> Result<Args, String> {
    let mut map = BTreeMap::new();
    let mut raw = raw;
    while let Some(flag) = raw.next() {
        const FLAGS: [&str; 13] = [
            "--data-dir",
            "--scenario",
            "--role",
            "--schema-version",
            "--ops",
            "--duration-ms",
            "--rate",
            "--burst",
            "--seed",
            "--writer-id",
            "--go-file",
            "--hold-ms",
            "--delay-ms",
        ];
        if !FLAGS.contains(&flag.as_str()) {
            return Err(format!("unknown argument {flag}"));
        }
        let value = raw.next().ok_or_else(|| format!("{flag} needs a value"))?;
        map.insert(flag, value);
    }
    let take = |k: &str| map.get(k).cloned();
    fn num<T: std::str::FromStr>(k: &str, v: Option<String>) -> Result<Option<T>, String> {
        v.map(|v| v.parse().map_err(|_| format!("{k}: not a number")))
            .transpose()
    }
    let mode_text = take("--scenario").ok_or("--scenario is required")?;
    let mode = Mode::parse(&mode_text).ok_or_else(|| format!("unknown scenario {mode_text}"))?;
    let role = match take("--role") {
        Some(r) => Role::parse(&r).ok_or_else(|| format!("unknown role {r}"))?,
        None => Role::App,
    };
    let ms = |k: &str| num::<u64>(k, take(k)).map(|v| v.map(Duration::from_millis));
    Ok(Args {
        data_dir: take("--data-dir").ok_or("--data-dir is required")?.into(),
        mode,
        role,
        schema_version: num("--schema-version", take("--schema-version"))?
            .unwrap_or(test_set::VERSION_N),
        ops: num("--ops", take("--ops"))?,
        duration: ms("--duration-ms")?,
        rate: num("--rate", take("--rate"))?.unwrap_or(0),
        burst: num("--burst", take("--burst"))?.unwrap_or(1).max(1),
        seed: num("--seed", take("--seed"))?.unwrap_or(1),
        writer_id: take("--writer-id").unwrap_or_else(|| role.name().to_owned()),
        go_file: take("--go-file").map(PathBuf::from),
        hold: ms("--hold-ms")?.unwrap_or_default(),
        delay: ms("--delay-ms")?.unwrap_or_default(),
    })
}

fn main() -> ExitCode {
    let args = match parse_args(std::env::args().skip(1)) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("harvey-writer: {e}\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .build()
        .expect("tokio runtime");
    let result = rt.block_on(run(&args));
    // Also on an early return or an error before the barrier: the harness is waiting for this file to write the go
    // file.
    signal_ready(&args);
    match result {
        Ok(summary) => {
            println!("{summary}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("harvey-writer[{}]: {e}", args.writer_id);
            ExitCode::FAILURE
        }
    }
}

/// What every mode reports; mode-specific fields go in `extra`.
#[derive(Debug, Default)]
struct Summary {
    committed: u64,
    busy_retries: u64,
    maintenance_rejections: u64,
    schema_mismatch: u64,
    generations_seen: Vec<i64>,
    errors: BTreeMap<String, u64>,
    extra: serde_json::Map<String, Value>,
}

impl Summary {
    fn error(&mut self, kind: String) {
        *self.errors.entry(kind).or_default() += 1;
    }

    fn saw(&mut self, generation: Generation) {
        if self.generations_seen.last() != Some(&generation.0) {
            self.generations_seen.push(generation.0);
        }
    }

    fn to_json(&self, args: &Args, elapsed: Duration) -> Value {
        let mut v = json!({
            "writer": args.writer_id,
            "role": args.role.name(),
            "seed": args.seed,
            "committed": self.committed,
            "busy_retries": self.busy_retries,
            "maintenance_rejections": self.maintenance_rejections,
            "schema_mismatch": self.schema_mismatch,
            "generations_seen": self.generations_seen,
            "errors": self.errors,
            "elapsed_ms": u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX),
        });
        v.as_object_mut()
            .expect("object")
            .extend(self.extra.clone());
        v
    }
}

async fn run(args: &Args) -> Result<Value, String> {
    let data_dir = DataDir::from_path(&args.data_dir).map_err(|e| format!("data dir: {e}"))?;
    let clock: Arc<dyn Clock> = Arc::new(SystemClock);
    let mut summary = Summary::default();
    let started = match args.mode {
        Mode::Setup => {
            let started = Instant::now();
            setup(args, &data_dir, &clock, &mut summary).await?;
            started
        }
        Mode::MaintainMigrate => {
            wait_for_go(args).await;
            let started = Instant::now();
            maintain_migrate(args, &data_dir, &clock, &mut summary).await?;
            started
        }
        Mode::MaintainRewrite => {
            wait_for_go(args).await;
            let started = Instant::now();
            maintain_rewrite(args, &data_dir, &clock, &mut summary).await?;
            started
        }
        Mode::Write | Mode::Crash | Mode::ReadHold => {
            let config = DbConfig::new(data_dir, args.role.open_role(args.schema_version));
            let Some(managed) = open_managed(config, &mut summary).await? else {
                // Opened against another schema version: reported, nothing to do.
                return Ok(summary.to_json(args, Duration::ZERO));
            };
            summary.saw(managed.generation());
            // Connected before the barrier: every writer is ready when the go file appears.
            wait_for_go(args).await;
            let started = Instant::now();
            match args.mode {
                Mode::ReadHold => read_hold(args, &managed, &clock, &mut summary).await?,
                Mode::Crash => {
                    write_loop(args, &managed, &clock, &mut summary).await;
                    crash(args, &managed, &clock, summary.committed + 1).await?;
                }
                _ => write_loop(args, &managed, &clock, &mut summary).await,
            }
            managed.close().await;
            started
        }
    };
    Ok(summary.to_json(args, started.elapsed()))
}

/// `ManagedDb::open` with the loop's rules: `Maintenance` is counted and retried, `SchemaMismatch` is counted and
/// gives `None`, anything else fails the process.
async fn open_managed(
    config: DbConfig,
    summary: &mut Summary,
) -> Result<Option<ManagedDb>, String> {
    loop {
        match ManagedDb::open(config.clone()).await {
            Ok(managed) => return Ok(Some(managed)),
            Err(DbError::Maintenance) => {
                summary.maintenance_rejections += 1;
                tokio::time::sleep(MAINTENANCE_BACKOFF).await;
            }
            Err(DbError::SchemaMismatch { .. }) => {
                summary.schema_mismatch += 1;
                return Ok(None);
            }
            Err(e) => return Err(format!("open: {e}")),
        }
    }
}

/// `<go file>.<writer id>.ready`: written once the writer is ready (connected) and waiting for the go file. The
/// harness writes the go file only when every spawned writer's ready file exists.
fn ready_file(go: &Path, writer_id: &str) -> PathBuf {
    let mut path = go.as_os_str().to_owned();
    path.push(format!(".{writer_id}.ready"));
    PathBuf::from(path)
}

/// Writes the ready file (no-op without `--go-file`). Idempotent.
fn signal_ready(args: &Args) {
    if let Some(go) = &args.go_file
        && let Err(e) = std::fs::write(ready_file(go, &args.writer_id), b"ready")
    {
        eprintln!("harvey-writer[{}]: ready file: {e}", args.writer_id);
    }
}

/// Signals ready, polls for the go file (no-op without `--go-file`), then sleeps `--delay-ms`.
async fn wait_for_go(args: &Args) {
    if let Some(go) = &args.go_file {
        signal_ready(args);
        while !go.exists() {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    }
    tokio::time::sleep(args.delay).await;
}

/// `setup`: the app migrates to `--schema-version` under the real maintenance hooks.
async fn setup(
    args: &Args,
    data_dir: &DataDir,
    clock: &Arc<dyn Clock>,
    summary: &mut Summary,
) -> Result<(), String> {
    let db = open_app(data_dir, args.schema_version).await?;
    let hooks = MaintenanceHooks::new(data_dir, &db, Arc::clone(clock), &NoopHooks);
    let outcome = run_with(&db, &hooks, &test_set::up_to(args.schema_version)).await;
    db.close().await;
    summary.extra.insert(
        "outcome".into(),
        outcome_json(&outcome.map_err(|e| e.to_string())?),
    );
    Ok(())
}

/// `maintain-migrate`: like `setup`, with the lock held at least `--hold-ms` before the migration transaction.
async fn maintain_migrate(
    args: &Args,
    data_dir: &DataDir,
    clock: &Arc<dyn Clock>,
    summary: &mut Summary,
) -> Result<(), String> {
    let db = open_app(data_dir, args.schema_version).await?;
    summary.saw(generation(&db).await?);
    let hooks = HoldHooks {
        inner: MaintenanceHooks::new(data_dir, &db, Arc::clone(clock), &NoopHooks),
        hold: args.hold,
    };
    let outcome = run_with(&db, &hooks, &test_set::up_to(args.schema_version)).await;
    let outcome = outcome.map_err(|e| format!("migrate: {e}"))?;
    summary.saw(generation(&db).await?);
    db.close().await;
    summary
        .extra
        .insert("outcome".into(), outcome_json(&outcome));
    Ok(())
}

/// [`MaintenanceHooks`] plus a hook-free sleep after `acquire`: the hold is the test's knob, not the write path.
struct HoldHooks<'a> {
    inner: MaintenanceHooks<'a>,
    hold: Duration,
}

impl MigrationHooks for HoldHooks<'_> {
    fn acquire_maintenance(&self) -> HookFuture<'_> {
        Box::pin(async move {
            self.inner.acquire_maintenance().await?;
            tokio::time::sleep(self.hold).await;
            Ok(())
        })
    }

    fn pre_migration_snapshot<'a>(&'a self, db: &'a Db, from: u32, to: u32) -> HookFuture<'a> {
        self.inner.pre_migration_snapshot(db, from, to)
    }

    fn release_maintenance(&self) -> HookFuture<'_> {
        self.inner.release_maintenance()
    }
}

/// `maintain-rewrite`: under a `Restore` guard, one transaction copies `concurrency_item` to a scratch table, deletes
/// every row and inserts them back unchanged (the stand-in for #65's online-backup copy); then holds `--hold-ms` and
/// finishes (generation + 1). `committed` = the rows rewritten.
async fn maintain_rewrite(
    args: &Args,
    data_dir: &DataDir,
    clock: &Arc<dyn Clock>,
    summary: &mut Summary,
) -> Result<(), String> {
    let db = open_app(data_dir, args.schema_version).await?;
    let guard = MaintenanceGuard::acquire(data_dir, &db, MaintenanceOp::Restore, Arc::clone(clock))
        .await
        .map_err(|e| format!("acquire: {e}"))?;
    summary.saw(guard.generation_before());
    let rewritten = harvey_db::write(&db, |c| {
        Box::pin(async move {
            for sql in [
                "CREATE TEMP TABLE concurrency_scratch AS SELECT * FROM concurrency_item",
                "DELETE FROM concurrency_item",
                "INSERT INTO concurrency_item SELECT * FROM concurrency_scratch",
            ] {
                sqlx::query(sql).execute(&mut *c).await?;
            }
            let n: i64 = sqlx::query_scalar("SELECT count(*) FROM concurrency_scratch")
                .fetch_one(&mut *c)
                .await?;
            sqlx::query("DROP TABLE concurrency_scratch")
                .execute(&mut *c)
                .await?;
            Ok::<_, DbError>(n)
        })
    })
    .await;
    tokio::time::sleep(args.hold).await;
    // Finish on success and on error, so the row is never left non-idle.
    let after = guard.finish().await.map_err(|e| format!("finish: {e}"))?;
    let rewritten = rewritten.map_err(|e| format!("rewrite: {e}"))?;
    summary.committed = u64::try_from(rewritten).unwrap_or_default();
    summary.saw(after);
    db.close().await;
    Ok(())
}

/// A plain app-role `Db` (the holder side works on one, not on a `ManagedDb`).
async fn open_app(data_dir: &DataDir, version: u32) -> Result<Db, String> {
    Db::open(DbConfig::new(
        data_dir.clone(),
        OpenRole::App {
            latest_version: version,
        },
    ))
    .await
    .map_err(|e| format!("open: {e}"))
}

async fn generation(db: &Db) -> Result<Generation, String> {
    let g: i64 = harvey_db::read(db, |c| {
        Box::pin(async move {
            Ok::<_, DbError>(
                sqlx::query_scalar("SELECT generation FROM maintenance WHERE id = 1")
                    .fetch_one(c)
                    .await?,
            )
        })
    })
    .await
    .map_err(|e| format!("generation: {e}"))?;
    Ok(Generation(g))
}

fn outcome_json(outcome: &MigrationOutcome) -> Value {
    match *outcome {
        MigrationOutcome::UpToDate { version } => json!({ "up_to_date": version }),
        MigrationOutcome::Migrated { from, to, .. } => json!({ "from": from, "to": to }),
    }
}

/// The writer loop: until `--ops` transactions committed or `--duration-ms` elapsed (whichever comes first; neither
/// given = one transaction). `seq` advances only on a commit.
async fn write_loop(
    args: &Args,
    managed: &ManagedDb,
    clock: &Arc<dyn Clock>,
    summary: &mut Summary,
) {
    let started = Instant::now();
    let mut payloads = Filler(args.seed | 1);
    let ops = match (args.ops, args.duration) {
        (None, None) => Some(1),
        (ops, _) => ops,
    };
    let mut done = 0u64;
    loop {
        if ops.is_some_and(|n| done >= n) || args.duration.is_some_and(|d| started.elapsed() >= d) {
            return;
        }
        if args.rate > 0 {
            let due = started + Duration::from_secs_f64(done as f64 / f64::from(args.rate));
            tokio::time::sleep_until(due.into()).await;
        }
        let db = match managed.check().await {
            Ok(db) => db,
            Err(DbError::Maintenance) => {
                summary.maintenance_rejections += 1;
                tokio::time::sleep(MAINTENANCE_BACKOFF).await;
                continue;
            }
            Err(DbError::SchemaMismatch { .. }) => {
                summary.schema_mismatch += 1;
                return;
            }
            Err(e) => {
                summary.error(format!("check: {e}"));
                tokio::time::sleep(ERROR_BACKOFF).await;
                continue;
            }
        };
        summary.saw(managed.generation());
        let rows = if args.role == Role::App {
            args.burst
        } else {
            1
        };
        let rows: Vec<Item> = (0..u64::from(rows))
            .map(|i| Item {
                id: Id::new(),
                seq: summary.committed + 1 + i,
                payload: payloads.text(),
            })
            .collect();
        let ctx = Ctx::new(db, Arc::clone(clock), args.role.actor());
        match insert(&ctx, &args.writer_id, &rows, None).await {
            Ok(()) => {
                summary.committed += rows.len() as u64;
                done += 1;
            }
            Err(CoreError::Maintenance) => {
                summary.maintenance_rejections += 1;
                tokio::time::sleep(MAINTENANCE_BACKOFF).await;
            }
            Err(CoreError::SchemaMismatch) => {
                summary.schema_mismatch += 1;
                return;
            }
            // The pipeline exposes no retry counter: a `Storage` error is a write that stayed busy after all of
            // `RetryPolicy`'s retries.
            Err(CoreError::Storage) => {
                summary.busy_retries += 1;
                tokio::time::sleep(ERROR_BACKOFF).await;
            }
            Err(e) => {
                summary.error(format!("write: {e}"));
                tokio::time::sleep(ERROR_BACKOFF).await;
            }
        }
    }
}

/// `crash`: one more write that, after its `INSERT` and before returning, writes `<data dir>/in-tx` (the uncommitted
/// `seq`) and never returns. The harness `SIGKILL`s the process.
async fn crash(
    args: &Args,
    managed: &ManagedDb,
    clock: &Arc<dyn Clock>,
    seq: u64,
) -> Result<(), String> {
    let db = managed.check().await.map_err(|e| format!("check: {e}"))?;
    let ctx = Ctx::new(db, Arc::clone(clock), args.role.actor());
    let item = Item {
        id: Id::new(),
        seq,
        payload: Filler(args.seed ^ seq).text(),
    };
    let marker = args.data_dir.join(IN_TX_FILE);
    insert(&ctx, &args.writer_id, &[item], Some(&marker))
        .await
        .map_err(|e| format!("crash write returned: {e}"))
}

/// One `concurrency_item` row to insert.
#[derive(Debug)]
struct Item {
    id: Id,
    seq: u64,
    payload: String,
}

/// One write transaction: every row and its `change_log` row. With `crash_marker`, the closure writes the marker
/// after the inserts and then waits forever, holding the transaction open.
async fn insert(
    ctx: &Ctx,
    writer: &str,
    rows: &[Item],
    crash_marker: Option<&Path>,
) -> Result<(), CoreError> {
    ctx.write(|tx| {
        Box::pin(async move {
            for item in rows {
                let seq = i64::try_from(item.seq).map_err(|_| CoreError::Internal)?;
                let now: UtcInstant = tx.now();
                sqlx::query(
                    "INSERT INTO concurrency_item (id, writer, seq, payload, created_at) \
                     VALUES (?, ?, ?, ?, ?)",
                )
                .bind(item.id)
                .bind(writer)
                .bind(seq)
                .bind(&item.payload)
                .bind(now)
                .execute(tx.conn())
                .await?;
                tx.record(Change::create(
                    "concurrency_item",
                    item.id,
                    json!({
                        "id": item.id.to_string(),
                        "writer": writer,
                        "seq": seq,
                        "payload": item.payload,
                        "created_at": now.to_string(),
                    }),
                ))
                .await?;
            }
            if let Some(marker) = crash_marker {
                let seq = rows.last().map_or(0, |r| r.seq);
                std::fs::write(marker, seq.to_string()).map_err(|_| CoreError::Internal)?;
                std::future::pending::<()>().await;
            }
            Ok(())
        })
    })
    .await
}

/// `read-hold`: one read transaction; count and checksum, sleep `--hold-ms`, read again. Both reads and the hold
/// window (wall clock) go in the summary.
async fn read_hold(
    args: &Args,
    managed: &ManagedDb,
    clock: &Arc<dyn Clock>,
    summary: &mut Summary,
) -> Result<(), String> {
    let db = managed.check().await.map_err(|e| format!("check: {e}"))?;
    let ctx = Ctx::new(db, Arc::clone(clock), args.role.actor());
    let hold = args.hold;
    let (first, second, from, to) = ctx
        .read(|c| {
            Box::pin(async move {
                let first = snapshot(&mut *c).await?;
                let from = clock.now();
                tokio::time::sleep(hold).await;
                let to = clock.now();
                let second = snapshot(&mut *c).await?;
                Ok((first, second, from, to))
            })
        })
        .await
        .map_err(|e| format!("read: {e}"))?;
    let extra = &mut summary.extra;
    extra.insert("first".into(), first);
    extra.insert("second".into(), second);
    extra.insert("hold_from".into(), from.to_string().into());
    extra.insert("hold_to".into(), to.to_string().into());
    Ok(())
}

/// `{count, seq_sum, max_id, change_log}` of the current snapshot.
async fn snapshot(c: &mut sqlx::SqliteConnection) -> Result<Value, CoreError> {
    let row = sqlx::query(
        "SELECT count(*), coalesce(sum(seq), 0), coalesce(max(id), ''), \
         (SELECT count(*) FROM change_log) FROM concurrency_item",
    )
    .fetch_one(c)
    .await?;
    Ok(json!({
        "count": row.get::<i64, _>(0),
        "seq_sum": row.get::<i64, _>(1),
        "max_id": row.get::<String, _>(2),
        "change_log": row.get::<i64, _>(3),
    }))
}

/// Seeded filler text for `payload` (xorshift64): no personal data, reproducible from `--seed`.
#[derive(Debug)]
struct Filler(u64);

impl Filler {
    fn next(&mut self) -> u64 {
        let mut x = self.0.max(1);
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    /// 16 to 79 hex characters.
    fn text(&mut self) -> String {
        let len = 16 + (self.next() % 64) as usize;
        let mut s = String::with_capacity(len + 16);
        while s.len() < len {
            s.push_str(&format!("{:016x}", self.next()));
        }
        s.truncate(len);
        s
    }
}
