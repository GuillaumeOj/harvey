//! Multi-process concurrency harness (#38): real OS processes (`harvey-writer`) on one SQLite file prove that the
//! app, `harvey-mcp` and the widget can write together with no "database locked", nothing committed lost, and
//! `change_log` one row per mutation, in order.
//!
//! Run alone: `cargo test -p harvey-core --test concurrency --features test-util`. Env: `HARVEY_CONCURRENCY_SEED`
//! (replay a run), `HARVEY_CONCURRENCY_SCALE` (e.g. `0.2` for a quick local run). See
//! `docs/testing-concurrency.md`.

#[path = "concurrency/protocol.rs"]
#[allow(
    dead_code,
    reason = "shared with harvey-writer, which uses the migration set and the summary builders"
)]
mod protocol;
#[path = "concurrency/scenarios.rs"]
mod scenarios;
#[path = "concurrency/spawn.rs"]
mod spawn;
#[path = "concurrency/verify.rs"]
mod verify;

/// One `#[test]` per scenario, all through the shared runner; `registry_has_a_test_per_scenario` checks this list
/// against `SCENARIOS`. The tests are `concurrency_harness::<name>`: CI's coverage run skips that prefix (it runs in
/// its own step, see `docs/ci.md`).
macro_rules! scenarios {
    ($($name:ident),* $(,)?) => {
        const TESTED: &[&str] = &[$(stringify!($name)),*];
        mod concurrency_harness {
            $(
                #[test]
                fn $name() {
                    super::scenarios::run(stringify!($name));
                }
            )*
        }
    };
}

scenarios!(
    three_writers,
    long_reader,
    migration_while_mcp_connected,
    maintenance_generation,
    crash,
);

#[test]
fn registry_has_a_test_per_scenario() {
    let mut registered: Vec<&str> = scenarios::SCENARIOS.iter().map(|s| s.name).collect();
    let mut tested = TESTED.to_vec();
    registered.sort_unstable();
    tested.sort_unstable();
    assert_eq!(registered, tested);
}
