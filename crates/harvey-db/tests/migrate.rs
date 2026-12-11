mod common;

use std::time::Duration;

use common::migrations::{Fail, Fixture, Recorder};
use common::*;
use harvey_db::migrate::{HookFuture, MigrationOutcome, NoopHooks, run, run_with, testing};
use harvey_db::{Db, DbConfig, DbError, Migration, OpenRole, OpenStatus};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{Connection, SqliteConnection};

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| (*s).to_owned()).collect()
}

/// The `basic` fixture's schema at version 4 (`observe` leaves out `sqlite_autoindex_*`).
fn basic_names() -> Vec<String> {
    names(&[
        "matter",
        "note",
        "note_count_delete",
        "note_count_insert",
        "note_matter",
    ])
}

#[tokio::test]
async fn from_empty_skips_the_snapshot() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("basic");
    let db = open_app(tmp.path(), fx.latest()).await;
    assert_eq!(db.status(), OpenStatus::NeedsMigration { from: 0 });
    let hooks = Recorder::default();

    let outcome = run_with(&db, &hooks, &fx.migrations()).await.unwrap();
    assert_eq!(
        outcome,
        MigrationOutcome::Migrated {
            from: 0,
            to: 4,
            applied: vec![1, 2, 3, 4]
        }
    );
    assert_eq!(hooks.calls(), names(&["acquire", "release"]));
    assert_eq!(db.status(), OpenStatus::Ready);
    assert_eq!(writer_foreign_keys(&db).await, 1);
    db.close().await;
    assert_eq!(observe(tmp.path()).await, (4, basic_names()));
}

#[tokio::test]
async fn from_an_intermediate_version() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("basic");
    let db = testing::migrated_to(data_dir(tmp.path()), 2, &fx.migrations())
        .await
        .unwrap();
    assert_eq!(observe(tmp.path()).await.0, 2);
    let hooks = Recorder::default();
    let outcome = run_with(&db, &hooks, &fx.migrations()).await.unwrap();
    assert_eq!(
        outcome,
        MigrationOutcome::Migrated {
            from: 2,
            to: 4,
            applied: vec![3, 4]
        }
    );
    assert_eq!(
        hooks.calls(),
        names(&["acquire", "snapshot 2->4", "release"])
    );
    db.close().await;
    assert_eq!(observe(tmp.path()).await, (4, basic_names()));
}

/// §11: from each released schema, rows written against it survive a run to the latest version.
#[tokio::test]
async fn rows_survive_from_each_released_schema() {
    let fx = Fixture::load("basic");
    for k in 1..=fx.latest() {
        let tmp = tempfile::tempdir().unwrap();
        let db = testing::migrated_to(data_dir(tmp.path()), k, &fx.migrations())
            .await
            .unwrap();
        harvey_db::write::<_, DbError, _>(&db, |c| {
            Box::pin(async move {
                sqlx::query("INSERT INTO matter (id, reference) VALUES (1, 'M-1'), (2, 'M-2')")
                    .execute(&mut *c)
                    .await?;
                if k >= 2 {
                    sqlx::query("INSERT INTO note (matter_id, body) VALUES (1, 'a'), (1, 'b')")
                        .execute(&mut *c)
                        .await?;
                }
                Ok(())
            })
        })
        .await
        .unwrap();

        run_with(&db, &NoopHooks, &fx.migrations()).await.unwrap();

        let rows: Vec<(i64, String, i64)> = harvey_db::read::<_, DbError, _>(&db, |c| {
            Box::pin(async move {
                Ok(sqlx::query_as(
                    "SELECT id, reference, (SELECT count(*) FROM note WHERE matter_id = matter.id) \
                     FROM matter ORDER BY id",
                )
                .fetch_all(&mut *c)
                .await?)
            })
        })
        .await
        .unwrap();
        let notes = if k >= 2 { 2 } else { 0 };
        assert_eq!(
            rows,
            vec![(1, "M-1".into(), notes), (2, "M-2".into(), 0)],
            "from {k}"
        );
        db.close().await;
    }
}

#[tokio::test]
async fn migrated_to_rejects_an_unknown_version() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("basic");
    let err = testing::migrated_to(data_dir(tmp.path()), 9, &fx.migrations())
        .await
        .unwrap_err();
    assert_eq!(err, DbError::Other("db.migration_unknown_version"));
    // A failing run is returned too (and the database closed).
    let bad = Fixture::load("syntax_error");
    let err = testing::migrated_to(data_dir(tmp.path()), 3, &bad.migrations())
        .await
        .unwrap_err();
    assert_eq!(err, DbError::MigrationFailed { version: 3 });
}

#[tokio::test]
async fn up_to_date_calls_no_hook() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("basic");
    let db = testing::migrated_to(data_dir(tmp.path()), 4, &fx.migrations())
        .await
        .unwrap();
    let hooks = Recorder::default();
    assert_eq!(
        run_with(&db, &hooks, &fx.migrations()).await.unwrap(),
        MigrationOutcome::UpToDate { version: 4 }
    );
    assert!(hooks.calls().is_empty());
    assert_eq!(db.status(), OpenStatus::Ready);
    db.close().await;
}

#[tokio::test]
async fn embedded_set_runs() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), harvey_db::LATEST_SCHEMA_VERSION).await;
    assert_eq!(
        run(&db, &NoopHooks).await.unwrap(),
        MigrationOutcome::Migrated {
            from: 0,
            to: harvey_db::LATEST_SCHEMA_VERSION,
            applied: (1..=harvey_db::LATEST_SCHEMA_VERSION).collect(),
        }
    );
    assert_eq!(db.status(), OpenStatus::Ready);
    db.close().await;
}

#[tokio::test]
async fn newer_database_is_refused_before_any_hook() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("basic");
    seed(tmp.path(), 5).await;
    let file = data_dir(tmp.path()).database();
    let before = std::fs::read(&file).unwrap();
    // The role allows 9, the list stops at 4: the runner itself must refuse.
    let db = open_app(tmp.path(), 9).await;
    let hooks = Recorder::default();
    assert_eq!(
        run_with(&db, &hooks, &fx.migrations()).await.unwrap_err(),
        DbError::SchemaMismatch {
            found: 5,
            expected: 4
        }
    );
    assert!(hooks.calls().is_empty());
    db.close().await;
    assert_eq!(std::fs::read(&file).unwrap(), before);
    assert_eq!(observe(tmp.path()).await, (5, vec![]));
}

#[tokio::test]
async fn syntax_error_rolls_back_the_whole_run() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("syntax_error");
    let db = open_app(tmp.path(), 3).await;
    let hooks = Recorder::default();
    let err = run_with(&db, &hooks, &fx.migrations()).await.unwrap_err();
    assert_eq!(err, DbError::MigrationFailed { version: 3 });
    assert_no_leak(&err, &["SELEKT", "harvey.sqlite"]);
    // 0001 and 0002 ran in the same transaction: gone too. user_version was never visible as 3.
    assert_eq!(observe(tmp.path()).await, (0, vec![]));
    assert_eq!(hooks.calls(), names(&["acquire", "release"]));
    assert_eq!(db.status(), OpenStatus::NeedsMigration { from: 0 });
    assert_eq!(writer_foreign_keys(&db).await, 1);

    // From an intermediate version: 0003 fails, 0001-0002 stay as they were.
    db.close().await;
    let tmp = tempfile::tempdir().unwrap();
    let db = testing::migrated_to(data_dir(tmp.path()), 2, &fx.migrations())
        .await
        .unwrap();
    let err = run_with(&db, &NoopHooks, &fx.migrations())
        .await
        .unwrap_err();
    assert_eq!(err, DbError::MigrationFailed { version: 3 });
    assert_eq!(observe(tmp.path()).await, (2, names(&["a", "b"])));
    db.close().await;
}

#[tokio::test]
async fn foreign_key_violation_is_caught_and_rolled_back() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("fk_violation");
    let db = open_app(tmp.path(), 2).await;
    let err = run_with(&db, &NoopHooks, &fx.migrations())
        .await
        .unwrap_err();
    assert_eq!(err, DbError::MigrationFailed { version: 2 });
    assert_eq!(observe(tmp.path()).await, (0, vec![]));
    assert_eq!(writer_foreign_keys(&db).await, 1);
    db.close().await;
}

#[tokio::test]
async fn table_rebuild_runs_with_foreign_keys_off() {
    let fx = Fixture::load("rebuild");

    // Control: the same SQL fails with foreign_keys ON, so the runner really turns them off.
    let tmp = tempfile::tempdir().unwrap();
    let mut c = SqliteConnection::connect_with(
        &SqliteConnectOptions::new()
            .filename(tmp.path().join("control.sqlite"))
            .create_if_missing(true)
            .foreign_keys(true),
    )
    .await
    .unwrap();
    let m = fx.migrations();
    sqlx::raw_sql(sqlx::AssertSqlSafe(m[0].sql))
        .execute(&mut c)
        .await
        .unwrap();
    assert!(
        sqlx::raw_sql(sqlx::AssertSqlSafe(m[1].sql))
            .execute(&mut c)
            .await
            .is_err()
    );
    c.close().await.unwrap();

    let db = open_app(tmp.path(), 2).await;
    run_with(&db, &NoopHooks, &m).await.unwrap();
    let rows: Vec<(i64, i64, String)> = harvey_db::read::<_, DbError, _>(&db, |c| Box::pin(async move {
        Ok(sqlx::query_as(
            "SELECT child.id, parent.id, parent.label FROM child JOIN parent ON parent.id = child.parent_id \
             ORDER BY child.id",
        )
        .fetch_all(&mut *c)
        .await?)
    }))
    .await
    .unwrap();
    assert_eq!(rows, vec![(10, 1, String::new()), (11, 2, String::new())]);
    assert_eq!(writer_foreign_keys(&db).await, 1);
    // FKs are enforced again on the rebuilt table.
    let orphan = harvey_db::write::<_, DbError, _>(&db, |c| {
        Box::pin(async move {
            sqlx::query("INSERT INTO child (id, parent_id) VALUES (12, 99)")
                .execute(&mut *c)
                .await?;
            Ok(())
        })
    })
    .await
    .unwrap_err();
    assert!(
        matches!(orphan, DbError::Sqlite { code: 787, .. }),
        "{orphan:?}"
    );
    db.close().await;
}

#[tokio::test]
async fn snapshot_failure_leaves_the_schema_and_releases() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("basic");
    let db = testing::migrated_to(data_dir(tmp.path()), 1, &fx.migrations())
        .await
        .unwrap();
    let hooks = Recorder::failing(Fail::Snapshot);
    assert_eq!(
        run_with(&db, &hooks, &fx.migrations()).await.unwrap_err(),
        DbError::SnapshotFailed
    );
    assert_eq!(
        hooks.calls(),
        names(&["acquire", "snapshot 1->4", "release"])
    );
    assert_eq!(observe(tmp.path()).await, (1, names(&["matter"])));
    assert_eq!(writer_foreign_keys(&db).await, 1);
    db.close().await;
}

#[tokio::test]
async fn acquire_failure_calls_nothing_else() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("basic");
    let db = testing::migrated_to(data_dir(tmp.path()), 1, &fx.migrations())
        .await
        .unwrap();
    let hooks = Recorder::failing(Fail::Acquire);
    assert_eq!(
        run_with(&db, &hooks, &fx.migrations()).await.unwrap_err(),
        DbError::Other("test.hook_failed")
    );
    assert_eq!(hooks.calls(), names(&["acquire"]));
    assert_eq!(observe(tmp.path()).await.0, 1);
    db.close().await;
}

#[tokio::test]
async fn release_runs_after_a_migration_error_which_wins() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("syntax_error");
    let db = testing::migrated_to(data_dir(tmp.path()), 1, &fx.migrations())
        .await
        .unwrap();
    let hooks = Recorder::failing(Fail::Release);
    assert_eq!(
        run_with(&db, &hooks, &fx.migrations()).await.unwrap_err(),
        DbError::MigrationFailed { version: 3 }
    );
    assert_eq!(
        hooks.calls(),
        names(&["acquire", "snapshot 1->3", "release"])
    );
    db.close().await;
}

#[tokio::test]
async fn release_error_after_success_is_returned_and_the_database_is_migrated() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("basic");
    let db = open_app(tmp.path(), 4).await;
    let hooks = Recorder::failing(Fail::Release);
    assert_eq!(
        run_with(&db, &hooks, &fx.migrations()).await.unwrap_err(),
        DbError::Other("test.hook_failed")
    );
    assert_eq!(db.status(), OpenStatus::Ready);
    assert_eq!(
        run_with(&db, &hooks, &fx.migrations()).await.unwrap(),
        MigrationOutcome::UpToDate { version: 4 }
    );
    db.close().await;
    assert_eq!(observe(tmp.path()).await.0, 4);
}

#[tokio::test]
async fn client_role_is_refused() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("basic");
    testing::migrated_to(data_dir(tmp.path()), 2, &fx.migrations())
        .await
        .unwrap()
        .close()
        .await;
    let db = Db::open(DbConfig::new(
        data_dir(tmp.path()),
        OpenRole::Client {
            expected_version: 2,
        },
    ))
    .await
    .unwrap();
    let hooks = Recorder::default();
    assert_eq!(
        run_with(&db, &hooks, &fx.migrations()).await.unwrap_err(),
        DbError::Other("db.migrate_client_role")
    );
    assert!(hooks.calls().is_empty());
    db.close().await;
    assert_eq!(observe(tmp.path()).await.0, 2);
}

#[tokio::test]
async fn invalid_content_is_refused_before_any_hook() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), 2).await;
    let hooks = Recorder::default();
    let list = [
        Migration {
            version: 1,
            name: "a",
            sql: "CREATE TABLE a (x);",
        },
        Migration {
            version: 2,
            name: "b",
            sql: "CREATE TABLE b (y); COMMIT;",
        },
    ];
    assert_eq!(
        run_with(&db, &hooks, &list).await.unwrap_err(),
        DbError::Other("db.migration_invalid")
    );
    assert!(hooks.calls().is_empty());
    db.close().await;
    assert_eq!(observe(tmp.path()).await, (0, vec![]));
}

/// Another writer slips in between the runner's first read and `BEGIN EXCLUSIVE` (the writer connection is free
/// while the snapshot hook runs).
fn bump_user_version(db: &Db) -> HookFuture<'_> {
    Box::pin(async move {
        harvey_db::write::<_, DbError, _>(db, |c| {
            Box::pin(async move {
                sqlx::query("PRAGMA user_version = 2")
                    .execute(&mut *c)
                    .await?;
                Ok(())
            })
        })
        .await
    })
}

#[tokio::test]
async fn a_concurrent_version_change_is_detected() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("basic");
    let db = testing::migrated_to(data_dir(tmp.path()), 1, &fx.migrations())
        .await
        .unwrap();
    let hooks = Recorder {
        snapshot_action: Some(bump_user_version),
        ..Recorder::default()
    };
    assert_eq!(
        run_with(&db, &hooks, &fx.migrations()).await.unwrap_err(),
        DbError::Other("db.migration_raced")
    );
    assert_eq!(
        hooks.calls(),
        names(&["acquire", "snapshot 1->4", "release"])
    );
    assert_eq!(observe(tmp.path()).await, (2, names(&["matter"])));
    assert_eq!(writer_foreign_keys(&db).await, 1);
    db.close().await;
}

#[tokio::test]
async fn busy_begin_exclusive_surfaces_as_busy() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("basic");
    let mut config = app_config(tmp.path(), 4);
    config.busy_timeout = Duration::from_millis(100);
    let db = Db::open(config).await.unwrap();
    let mut other = raw_conn(tmp.path()).await;
    sqlx::query("BEGIN IMMEDIATE")
        .execute(&mut other)
        .await
        .unwrap();
    let hooks = Recorder::default();
    assert_eq!(
        run_with(&db, &hooks, &fx.migrations()).await.unwrap_err(),
        DbError::Busy
    );
    assert_eq!(hooks.calls(), names(&["acquire", "release"]));
    sqlx::query("ROLLBACK").execute(&mut other).await.unwrap();
    other.close().await.unwrap();
    assert_eq!(writer_foreign_keys(&db).await, 1);
    assert_eq!(observe(tmp.path()).await, (0, vec![]));
    db.close().await;
}

/// A second connection polls `(user_version, schema)` in one read transaction while the runner works: it sees the
/// old pair or the new pair, never the new version with the old schema.
#[tokio::test]
async fn user_version_is_set_inside_the_transaction() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("slow");
    let db = open_app(tmp.path(), 2).await;
    let mut observer = raw_conn(tmp.path()).await;
    let (done_tx, mut done_rx) = tokio::sync::oneshot::channel::<()>();
    let poller = tokio::spawn(async move {
        let mut seen = Vec::new();
        loop {
            let finished = done_rx.try_recv().is_ok();
            seen.push(observe_on(&mut observer).await);
            if finished {
                return seen;
            }
            tokio::task::yield_now().await;
        }
    });
    run_with(&db, &NoopHooks, &fx.migrations()).await.unwrap();
    done_tx.send(()).unwrap();
    let seen = poller.await.unwrap();
    let old = (0, vec![]);
    let new = (2, names(&["big", "big_n", "more"]));
    assert!(seen.len() > 1);
    for state in &seen {
        assert!(*state == old || *state == new, "{state:?}");
    }
    assert_eq!(seen.last(), Some(&new));
    db.close().await;
}

/// A run dropped half-way (app quit, timeout) leaves no transaction and no FK-off connection in the pool.
#[tokio::test]
async fn a_cancelled_run_rolls_back_and_closes_the_connection() {
    let tmp = tempfile::tempdir().unwrap();
    let fx = Fixture::load("slow");
    let db = open_app(tmp.path(), 2).await;
    let m = fx.migrations();
    let cancelled =
        tokio::time::timeout(Duration::from_millis(20), run_with(&db, &NoopHooks, &m)).await;
    assert!(cancelled.is_err(), "the slow fixture finished in 20 ms");
    assert_eq!(writer_foreign_keys(&db).await, 1);
    db.close().await;
    assert_eq!(observe(tmp.path()).await, (0, vec![]));
}

/// Connection-scoped state a migration leaves behind (a temp table, a pragma) never reaches later writes: the writer
/// connection of the run is closed, and the next write gets a fresh one.
#[tokio::test]
async fn connection_state_of_a_migration_does_not_leak_into_the_pool() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), 1).await;
    let m = [Migration {
        version: 1,
        name: "leak",
        sql: "CREATE TABLE t (x INTEGER);\nCREATE TEMP TABLE leak (x INTEGER);\nPRAGMA recursive_triggers = ON;",
    }];
    run_with(&db, &NoopHooks, &m).await.unwrap();
    let (temp, recursive): (i64, i64) = harvey_db::write::<_, DbError, _>(&db, |c| {
        Box::pin(async move {
            let temp = sqlx::query_scalar("SELECT count(*) FROM temp.sqlite_master")
                .fetch_one(&mut *c)
                .await?;
            let recursive = sqlx::query_scalar("PRAGMA recursive_triggers")
                .fetch_one(&mut *c)
                .await?;
            Ok((temp, recursive))
        })
    })
    .await
    .unwrap();
    assert_eq!((temp, recursive), (0, 0));
    assert_eq!(writer_foreign_keys(&db).await, 1);
    db.close().await;
}
