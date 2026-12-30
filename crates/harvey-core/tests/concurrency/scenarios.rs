//! The scenario registry (spec #38 §4). Adding a scenario: one function, one row in [`SCENARIOS`], one name in the
//! `scenarios!` list of `tests/concurrency.rs` (and a `harvey-writer` mode if it needs one).

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::time::Duration;

use harvey_core::Source;
use harvey_db::LATEST_SCHEMA_VERSION;

use super::protocol::{IN_TX_FILE, SAFETY_DB_FILE, T1, VERSION_N, VERSION_N1};
use super::spawn::{Env, Running, Summary, Writer};
use super::verify;

/// What a passing scenario hands back: every summary, printed with `--nocapture`.
#[derive(Debug)]
pub struct Report {
    pub summaries: Vec<Summary>,
}

#[derive(Debug)]
pub struct Scenario {
    pub name: &'static str,
    pub run: fn(&Env) -> Report,
}

pub const SCENARIOS: &[Scenario] = &[
    Scenario {
        name: "three_writers",
        run: three_writers,
    },
    Scenario {
        name: "long_reader",
        run: long_reader,
    },
    Scenario {
        name: "migration_while_mcp_connected",
        run: migration_while_mcp_connected,
    },
    Scenario {
        name: "restore_while_mcp_writes",
        run: restore_while_mcp_writes,
    },
    Scenario {
        name: "crash",
        run: crash,
    },
];

/// The shared runner of every `#[test]`: a fresh [`Env`], the scenario, and on failure a message with the base
/// seed, every summary and every writer's stderr tail.
pub fn run(name: &str) {
    let scenario = SCENARIOS
        .iter()
        .find(|s| s.name == name)
        .unwrap_or_else(|| panic!("no scenario {name} in SCENARIOS"));
    let env = Env::new();
    match catch_unwind(AssertUnwindSafe(|| (scenario.run)(&env))) {
        Ok(report) => {
            eprintln!("{name}: passed (seed {}, scale {})", env.seed, env.scale);
            for s in &report.summaries {
                eprintln!("  {s:?}");
            }
        }
        Err(panic) => {
            let msg = panic
                .downcast_ref::<String>()
                .map(String::as_str)
                .or_else(|| panic.downcast_ref::<&str>().copied())
                .unwrap_or("(non-string panic)");
            panic!(
                "scenario {name} failed: {msg}\n\
                 base seed {seed} (replay with HARVEY_CONCURRENCY_SEED={seed}), scale {scale}\n{dump}",
                seed = env.seed,
                scale = env.scale,
                dump = env.dump(),
            );
        }
    }
}

/// The app's write loop: fast bursts of `burst` rows.
fn app(id: &str, duration_ms: u64) -> Writer {
    Writer::write(Source::App, id)
        .duration_ms(duration_ms)
        .rate(100)
        .burst(5)
}

/// MCP: a steady rate, one row per transaction.
fn mcp(id: &str, duration_ms: u64) -> Writer {
    Writer::write(Source::Mcp, id)
        .duration_ms(duration_ms)
        .rate(40)
}

/// The widget: single rows, slower.
fn widget(id: &str, duration_ms: u64) -> Writer {
    Writer::write(Source::Widget, id)
        .duration_ms(duration_ms)
        .rate(20)
}

/// Scenario 1: app, MCP and widget write together for ≈ 10 s: no busy, no error, all five verifiers.
fn three_writers(env: &Env) -> Report {
    env.setup(VERSION_N);
    let d = env.ms(10_000);
    let running = [
        env.spawn(app("app-0", d)),
        env.spawn(mcp("mcp-0", d)),
        env.spawn(widget("widget-0", d)),
    ];
    env.go();
    let summaries: Vec<Summary> = running.into_iter().map(Running::wait).collect();
    for s in &summaries {
        assert_eq!(
            (s.maintenance_rejections, s.schema_mismatch),
            (0, 0),
            "{}",
            s.writer
        );
    }
    let db = env.db(VERSION_N);
    env.block_on(verify::assert_all(&db, &summaries));
    Report { summaries }
}

/// Scenario 2: a reader holds one read transaction ≈ 3 s while the app and MCP write: both its reads are equal, and each
/// writer keeps committing during the hold (at least a quarter of its nominal rate).
fn long_reader(env: &Env) -> Report {
    env.setup(VERSION_N);
    let (delay, hold) = (env.ms(1_000), env.ms(3_000));
    let d = delay + hold + env.ms(1_000);
    let app_w = app("app-0", d);
    let mcp_w = mcp("mcp-0", d);
    let running = [env.spawn(app_w), env.spawn(mcp_w)];
    let reader = env.spawn(
        Writer::new("read-hold", Source::Widget, "reader-0")
            .hold_ms(hold)
            .delay_ms(delay),
    );
    env.go();
    let reader = reader.wait();
    let writers: Vec<Summary> = running.into_iter().map(Running::wait).collect();

    let read = reader
        .read_hold
        .as_ref()
        .expect("read-hold reports its reads");
    assert_eq!(
        read.first, read.second,
        "the reader's snapshot moved during its transaction"
    );
    assert!(read.first.count > 0, "the reader started before any write");

    let db = env.db(VERSION_N);
    // Nominal rows per second: app 100 tx/s × 5 rows, mcp 40.
    for (s, rows_per_s) in writers.iter().zip([500, 40]) {
        let [during] = env.block_on(verify::ints(
            &db,
            "SELECT count(*) FROM concurrency_item WHERE writer = ? AND created_at > ? AND created_at < ?",
            &[&s.writer, &read.hold_from, &read.hold_to],
        ));
        let floor = rows_per_s * i64::try_from(hold).expect("hold fits i64") / 4_000;
        assert!(
            during >= floor,
            "{}: {during} rows during the {hold} ms hold, expected at least {floor}",
            s.writer
        );
    }
    env.block_on(verify::assert_all(&db, &writers));
    let mut summaries = writers;
    summaries.push(reader);
    Report { summaries }
}

/// Scenario 5: a writer is `SIGKILL`ed inside an open write transaction while the app and the widget write: the others finish
/// with no error, the killed writer's in-flight `seq` is absent and its earlier commits are all there (contiguous
/// `seq`), and the verifiers pass.
fn crash(env: &Env) -> Report {
    env.setup(VERSION_N);
    let d = env.ms(4_000);
    let running = [env.spawn(app("app-0", d)), env.spawn(widget("widget-0", d))];
    let crasher = env.spawn(
        Writer::new("crash", Source::Mcp, "crash-0")
            .ops(env.n(20))
            .rate(20)
            .delay_ms(env.ms(500)),
    );
    env.go();
    let marker = env.data_dir().join(IN_TX_FILE);
    let in_flight: i64 = env
        .wait_for_file(&marker, crasher.timeout())
        .trim()
        .parse()
        .expect("in-tx holds a seq");
    crasher.kill();
    let writers: Vec<Summary> = running.into_iter().map(Running::wait).collect();

    let db = env.db(VERSION_N);
    let [count, max, at_in_flight, logged] = env.block_on(verify::ints(
        &db,
        "SELECT count(*), coalesce(max(seq), 0), count(*) FILTER (WHERE seq = ?), \
         (SELECT count(*) FROM change_log AS c INNER JOIN concurrency_item AS i \
            ON i.id = c.entity_id WHERE i.writer = 'crash-0' AND c.source = 'mcp') \
         FROM concurrency_item WHERE writer = 'crash-0'",
        &[&in_flight.to_string()],
    ));
    assert_eq!(
        at_in_flight, 0,
        "the in-flight seq {in_flight} was committed"
    );
    assert_eq!(
        (count, max, logged),
        (in_flight - 1, in_flight - 1, in_flight - 1),
        "the killed writer's (rows, max seq, change_log rows) before its in-flight seq {in_flight}"
    );
    env.block_on(verify::assert_all(&db, &writers));
    Report { summaries: writers }
}

/// Scenarios 3 and 4: `(delay, hold)` of the maintenance process. The hold is at least 1 s at any scale: a client
/// checks every 25 to 50 ms (`mcp` and `widget` presets), so `maintenance_rejections > 0` never depends on timing
/// luck. The delay is at least 300 ms, like scenario 4's window after the release: room to commit before the hold,
/// and to reconnect and write again after it.
fn maintenance_timing(env: &Env) -> (u64, u64) {
    (env.ms_at_least(1_000, 300), env.ms_at_least(2_000, 1_000))
}

/// The holder's `generations_seen` is exactly `[before, before + 1]`: one bump. Returns `(before, after)`.
fn bumped_once(holder: &Summary) -> (i64, i64) {
    let [before, after] = holder.generations_seen[..] else {
        panic!(
            "{} generations {:?}",
            holder.writer, holder.generations_seen
        );
    };
    assert_eq!(after, before + 1, "{}: one generation bump", holder.writer);
    (before, after)
}

/// Scenario 3: an MCP writer built for N runs while the app migrates to N+1 with a hold. MCP is refused while the
/// lock is held, then ends with `SchemaMismatch` once the migration is done; its rows from before are all there. The
/// schema is N+1 with T2 in full, and an MCP writer built for N+1 then commits.
fn migration_while_mcp_connected(env: &Env) -> Report {
    env.setup(VERSION_N);
    let (delay, hold) = maintenance_timing(env);
    // Ends on `SchemaMismatch` right after the migration: the duration is only an upper bound.
    let old = env.spawn(mcp("mcp-n", delay + hold + 10_000));
    let migrator = env.spawn(
        Writer::new("maintain-migrate", Source::App, "migrate-0")
            .version(VERSION_N1)
            .hold_ms(hold)
            .delay_ms(delay),
    );
    env.go();
    let migrator = migrator.wait();
    let old = old.wait();

    assert!(
        old.maintenance_rejections > 0,
        "mcp-n was never refused during the {hold} ms hold"
    );
    assert_eq!(
        old.schema_mismatch, 1,
        "mcp-n did not stop on SchemaMismatch"
    );
    assert!(
        old.committed > 0,
        "mcp-n committed nothing before the migration"
    );
    assert_eq!(
        migrator.outcome.map(|o| (o.from, o.to)),
        Some((VERSION_N, VERSION_N1))
    );
    let (_, after) = bumped_once(&migrator);

    let db = env.db(VERSION_N1);
    // T2 in full: the version, the column and the index. A partial migration cannot exist (one transaction).
    let [version, column, index] = env.block_on(verify::ints(
        &db,
        "SELECT (SELECT user_version FROM pragma_user_version), \
           (SELECT count(*) FROM pragma_table_info('concurrency_item') WHERE name = 'note'), \
           (SELECT count(*) FROM sqlite_schema WHERE type = 'index' AND name = 'ix_concurrency_item_created_at')",
        &[],
    ));
    assert_eq!(
        (version, column, index),
        (i64::from(VERSION_N1), 1, 1),
        "(user_version, note column, index) after the migration"
    );

    let new = env.spawn(
        Writer::write(Source::Mcp, "mcp-n1")
            .version(VERSION_N1)
            .ops(env.n(20)),
    );
    env.go();
    let new = new.wait();
    assert_eq!(
        (new.committed, new.schema_mismatch),
        (env.n(20), 0),
        "mcp-n1 (committed, schema_mismatch) at N+1"
    );
    assert_eq!(
        new.generations_seen,
        [after],
        "mcp-n1 opened at the new generation"
    );
    let writers = vec![old, new];
    env.block_on(verify::assert_all(&db, &writers));
    let mut summaries = writers;
    summaries.push(migrator);
    Report { summaries }
}

/// Scenario 4: MCP and the widget write while the real restore engine puts a backup, made a moment before, in place of
/// the live database. Both are refused while it holds the lock, reconnect to the new generation and write again, and
/// what they write then is there. The restore drops the rows written since the backup, and every one of them is in the
/// safety copy: no acknowledged write is lost. The generation went up by exactly one and the row is idle.
fn restore_while_mcp_writes(env: &Env) -> Report {
    env.setup(LATEST_SCHEMA_VERSION);
    let db = env.db(LATEST_SCHEMA_VERSION);
    env.block_on(harvey_db::write(&db, |c| {
        Box::pin(async move {
            sqlx::raw_sql(T1).execute(c).await?;
            Ok::<_, harvey_db::DbError>(())
        })
    }))
    .expect("concurrency_item");

    let (delay, hold) = maintenance_timing(env);
    // Between the backup and the restore: writes that only the safety copy will have.
    let gap = env.ms_at_least(1_000, 300);
    // The engine takes its own time, so the writers are stopped rather than timed.
    let writing = |w: Writer| {
        env.spawn(
            w.version(LATEST_SCHEMA_VERSION)
                .duration_ms(60_000)
                .stoppable(),
        )
    };
    let running = [writing(mcp("mcp-0", 0)), writing(widget("widget-0", 0))];
    let restorer = env.spawn(
        Writer::new("restore", Source::App, "restore-0")
            .version(LATEST_SCHEMA_VERSION)
            .delay_ms(delay)
            .gap_ms(gap)
            .hold_ms(hold),
    );
    env.go();
    let restorer = restorer.wait();
    // Room to reconnect and write again.
    std::thread::sleep(Duration::from_millis(env.ms_at_least(2_000, 500)));
    env.stop();
    let writers: Vec<Summary> = running.into_iter().map(Running::wait).collect();

    let (before, after) = bumped_once(&restorer);
    assert!(restorer.committed > 0, "the backup held no rows");
    for s in &writers {
        assert!(
            s.maintenance_rejections > 0,
            "{} was never refused during the {hold} ms hold",
            s.writer
        );
        assert_eq!(s.schema_mismatch, 0, "{}: schema mismatch", s.writer);
        assert_eq!(
            s.generations_seen,
            [before, after],
            "{}: generations seen",
            s.writer
        );
    }

    let [generation, idle] = env.block_on(verify::ints(
        &db,
        "SELECT generation, state = 'idle' FROM maintenance WHERE id = 1",
        &[],
    ));
    assert_eq!(
        (generation, idle),
        (after, 1),
        "maintenance row (generation, idle)"
    );
    env.block_on(verify::assert_restored(
        &db,
        &env.data_dir().join(SAFETY_DB_FILE),
        restorer.committed,
        &writers,
    ));
    let mut summaries = writers;
    summaries.push(restorer);
    Report { summaries }
}
