//! The scenario registry (spec #38 §4). Adding a scenario: one function, one row in [`SCENARIOS`], one name in the
//! `scenarios!` list of `tests/concurrency.rs` (and a `harvey-writer` mode if it needs one).

use std::panic::{AssertUnwindSafe, catch_unwind};

use harvey_core::Source;

use super::protocol::{IN_TX_FILE, VERSION_N, VERSION_N1};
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
        name: "maintenance_generation",
        run: maintenance_generation,
    },
    Scenario {
        name: "crash",
        run: crash,
    },
];

/// The shortest maintenance hold, whatever the scale: a client checks every 25 to 50 ms (`mcp` and `widget`
/// presets), so it is refused many times over and `maintenance_rejections > 0` never depends on timing luck.
const MIN_HOLD_MS: u64 = 1_000;
/// The shortest window before and after a maintenance hold, whatever the scale: room for writes to commit before the
/// hold, and for the clients to reconnect and write again after the release.
const MIN_WINDOW_MS: u64 = 300;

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

/// The maintenance hold of scenarios 3 and 4: 2 s scaled, at least [`MIN_HOLD_MS`].
fn hold_ms(env: &Env) -> u64 {
    env.ms(2_000).max(MIN_HOLD_MS)
}

/// A window before or after the maintenance hold of scenarios 3 and 4: `ms` scaled, at least [`MIN_WINDOW_MS`].
fn window_ms(env: &Env, ms: u64) -> u64 {
    env.ms(ms).max(MIN_WINDOW_MS)
}

/// Scenario 3: an MCP writer built for N runs while the app migrates to N+1 with a hold. MCP is refused while the
/// lock is held, then ends with `SchemaMismatch` once the migration is done; its rows from before are all there. The
/// schema is N+1 with T2 in full, and an MCP writer built for N+1 then commits.
fn migration_while_mcp_connected(env: &Env) -> Report {
    env.setup(VERSION_N);
    let (delay, hold) = (window_ms(env, 1_000), hold_ms(env));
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
    let [before, after] = migrator.generations_seen[..] else {
        panic!("migrate-0 generations {:?}", migrator.generations_seen);
    };
    assert_eq!(after, before + 1, "the migration bumps the generation once");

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
    verify::assert_no_busy(&writers);
    for s in &writers {
        assert!(s.errors.is_empty(), "{}: errors {:?}", s.writer, s.errors);
    }
    env.block_on(async {
        verify::assert_commits_present(&db, &writers).await;
        verify::assert_change_log_matches(&db, &writers).await;
        verify::assert_change_log_monotonic(&db).await;
        verify::assert_integrity(&db).await;
    });
    let mut summaries = writers;
    summaries.push(migrator);
    Report { summaries }
}

/// Scenario 4: MCP and the widget write while a `maintain-rewrite` (the restore stand-in) holds the database. Both
/// are refused during the hold, see the new generation afterwards and keep writing; nothing is lost; the
/// generation went up by exactly one and the row is idle.
fn maintenance_generation(env: &Env) -> Report {
    env.setup(VERSION_N);
    let (delay, hold) = (window_ms(env, 1_000), hold_ms(env));
    let d = delay + hold + window_ms(env, 2_000);
    let running = [env.spawn(mcp("mcp-0", d)), env.spawn(widget("widget-0", d))];
    let rewriter = env.spawn(
        Writer::new("maintain-rewrite", Source::App, "rewrite-0")
            .hold_ms(hold)
            .delay_ms(delay),
    );
    env.go();
    let rewriter = rewriter.wait();
    let writers: Vec<Summary> = running.into_iter().map(Running::wait).collect();

    let [before, after] = rewriter.generations_seen[..] else {
        panic!("rewrite-0 generations {:?}", rewriter.generations_seen);
    };
    assert_eq!(after, before + 1, "the rewrite bumps the generation once");
    assert!(rewriter.committed > 0, "the rewrite found no rows");
    for s in &writers {
        assert!(
            s.maintenance_rejections > 0,
            "{} was never refused during the {hold} ms hold",
            s.writer
        );
        assert_eq!(
            s.generations_seen,
            [before, after],
            "{}: generations seen",
            s.writer
        );
    }

    let db = env.db(VERSION_N);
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
    for s in &writers {
        // `finish` stamps `updated_at` when it releases: rows created after it landed after the release.
        let [landed] = env.block_on(verify::ints(
            &db,
            "SELECT count(*) FROM concurrency_item \
             WHERE writer = ? AND created_at > (SELECT updated_at FROM maintenance WHERE id = 1)",
            &[&s.writer],
        ));
        assert!(
            landed > 0,
            "{}: no write landed after the release",
            s.writer
        );
    }
    env.block_on(verify::assert_all(&db, &writers));
    let mut summaries = writers;
    summaries.push(rewriter);
    Report { summaries }
}
