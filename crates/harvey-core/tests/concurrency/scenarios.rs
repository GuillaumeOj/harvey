//! The scenario registry (spec #38 §4). Adding a scenario: one function, one row in [`SCENARIOS`], one name in the
//! `scenarios!` list of `tests/concurrency.rs` (and a `harvey-writer` mode if it needs one).

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::time::Duration;

use super::spawn::{Env, Running, Summary, Writer};
use super::test_set::VERSION_N;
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
    Writer::write("app", id)
        .duration_ms(duration_ms)
        .rate(100)
        .burst(5)
}

/// MCP: a steady rate, one row per transaction.
fn mcp(id: &str, duration_ms: u64) -> Writer {
    Writer::write("mcp", id).duration_ms(duration_ms).rate(40)
}

/// The widget: single rows, slower.
fn widget(id: &str, duration_ms: u64) -> Writer {
    Writer::write("widget", id)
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
        Writer::new("read-hold", "widget", "reader-0")
            .hold_ms(hold)
            .delay_ms(delay),
    );
    env.go();
    let reader = reader.wait();
    let writers: Vec<Summary> = running.into_iter().map(Running::wait).collect();

    let (first, second) = (&reader.extra["first"], &reader.extra["second"]);
    assert_eq!(
        first, second,
        "the reader's snapshot moved during its transaction"
    );
    assert!(
        first["count"].as_i64() > Some(0),
        "the reader started before any write"
    );
    let from = reader.extra["hold_from"].as_str().expect("hold_from");
    let to = reader.extra["hold_to"].as_str().expect("hold_to");

    let db = env.db(VERSION_N);
    // Nominal rows per second: app 100 tx/s × 5 rows, mcp 40.
    for (s, rows_per_s) in writers.iter().zip([500.0, 40.0]) {
        let during: i64 = env.block_on(harvey_db::read(&db, |c| {
            Box::pin(async move {
                Ok::<_, harvey_db::DbError>(
                    sqlx::query_scalar(
                        "SELECT count(*) FROM concurrency_item WHERE writer = ? AND created_at > ? AND created_at < ?",
                    )
                    .bind(&s.writer)
                    .bind(from)
                    .bind(to)
                    .fetch_one(c)
                    .await?,
                )
            })
        }))
        .expect("rows during the hold");
        #[allow(clippy::cast_precision_loss)]
        let floor = rows_per_s * Duration::from_millis(hold).as_secs_f64() / 4.0;
        #[allow(clippy::cast_precision_loss)]
        let during_f = during as f64;
        assert!(
            during_f >= floor,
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
        Writer::new("crash", "mcp", "crash-0")
            .ops(env.n(20))
            .rate(20)
            .delay_ms(env.ms(500)),
    );
    env.go();
    let marker = env.data_dir().join("in-tx");
    let in_flight: i64 = env
        .wait_for_file(&marker, Duration::from_millis(d) + Duration::from_secs(30))
        .trim()
        .parse()
        .expect("in-tx holds a seq");
    crasher.kill();
    let writers: Vec<Summary> = running.into_iter().map(Running::wait).collect();

    let db = env.db(VERSION_N);
    let (count, max, at_in_flight, logged): (i64, i64, i64, i64) = env
        .block_on(harvey_db::read(&db, |c| {
            Box::pin(async move {
                Ok::<_, harvey_db::DbError>(
                    sqlx::query_as(
                        "SELECT count(*), coalesce(max(seq), 0), count(*) FILTER (WHERE seq = ?), \
                         (SELECT count(*) FROM change_log AS c INNER JOIN concurrency_item AS i \
                            ON i.id = c.entity_id WHERE i.writer = 'crash-0' AND c.source = 'mcp') \
                         FROM concurrency_item WHERE writer = 'crash-0'",
                    )
                    .bind(in_flight)
                    .fetch_one(c)
                    .await?,
                )
            })
        }))
        .expect("the killed writer's rows");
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
