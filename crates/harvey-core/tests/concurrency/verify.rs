//! Reusable verifiers (spec #38 §3). Each takes the database (opened with [`Env::db`](super::spawn::Env::db)) and
//! the summaries of the writers whose rows it checks: pass only writers that print a summary and own
//! `concurrency_item` rows under their `writer` id (not `read-hold` or `maintain-*` processes).

use harvey_db::{Db, DbError};
use sqlx::Row as _;

use super::spawn::Summary;

/// Runs `sql` with `binds` on a read snapshot and returns the first row's `N` integer columns.
pub async fn ints<const N: usize>(db: &Db, sql: &'static str, binds: &[&str]) -> [i64; N] {
    harvey_db::read(db, |c| {
        Box::pin(async move {
            let mut q = sqlx::query(sql);
            for b in binds {
                q = q.bind(*b);
            }
            let row = q.fetch_one(c).await?;
            (0..row.len())
                .map(|i| row.try_get::<i64, _>(i).map_err(DbError::from))
                .collect::<Result<Vec<_>, _>>()
        })
    })
    .await
    .unwrap_or_else(|e| panic!("verifier query failed: {e}"))
    .try_into()
    .unwrap_or_else(|v: Vec<i64>| panic!("expected {N} columns, got {}", v.len()))
}

/// Per writer: `count(*)` = `committed` and `seq` spans `1..=committed` (with `UNIQUE (writer, seq)`, exactly those).
pub async fn assert_commits_present(db: &Db, summaries: &[Summary]) {
    for s in summaries {
        let r = ints(
            db,
            "SELECT count(*), coalesce(min(seq), 0), coalesce(max(seq), 0) FROM concurrency_item WHERE writer = ?",
            &[&s.writer],
        )
        .await;
        let committed = i64::try_from(s.committed).expect("committed fits i64");
        let expected = if committed == 0 {
            [0, 0, 0]
        } else {
            [committed, 1, committed]
        };
        assert_eq!(
            r, expected,
            "{}: (count, min seq, max seq) differs from committed = {committed}",
            s.writer
        );
    }
}

/// Exactly one `create` `change_log` row per `concurrency_item` row, with the writer's source; no row twice and no
/// `change_log` row without its item (over the whole table, writers without a summary included).
pub async fn assert_change_log_matches(db: &Db, summaries: &[Summary]) {
    for s in summaries {
        let [logged] = ints(
            db,
            "SELECT count(*) FROM concurrency_item AS i \
             INNER JOIN change_log AS c ON c.entity = 'concurrency_item' AND c.entity_id = i.id \
             WHERE i.writer = ? AND c.source = ? AND c.action = 'create'",
            &[&s.writer, s.role.as_str()],
        )
        .await;
        assert_eq!(
            u64::try_from(logged).ok(),
            Some(s.committed),
            "{}: change_log rows with source {} differ from committed",
            s.writer,
            s.role.as_str()
        );
    }
    let [items, logged, twice, orphans] = ints(
        db,
        "SELECT \
           (SELECT count(*) FROM concurrency_item), \
           (SELECT count(*) FROM change_log WHERE entity = 'concurrency_item'), \
           (SELECT count(*) FROM (SELECT entity_id FROM change_log WHERE entity = 'concurrency_item' \
              GROUP BY entity_id HAVING count(*) > 1)), \
           (SELECT count(*) FROM change_log AS c WHERE c.entity = 'concurrency_item' \
              AND NOT EXISTS (SELECT 1 FROM concurrency_item AS i WHERE i.id = c.entity_id))",
        &[],
    )
    .await;
    assert_eq!(
        (logged, twice, orphans),
        (items, 0, 0),
        "change_log: (rows, ids logged twice, rows without an item) for {items} items"
    );
}

/// `change_log.id` has no gap and no duplicate (nothing deletes from it, and a rolled-back insert does not consume
/// an `AUTOINCREMENT` value), and each writer's rows appear in `seq` order: one writer's commits are ordered.
/// `at` is not compared: separate processes, separate clocks.
pub async fn assert_change_log_monotonic(db: &Db) {
    let [rows, distinct, span] = ints(
        db,
        "SELECT count(*), count(DISTINCT id), coalesce(max(id) - min(id) + 1, 0) FROM change_log",
        &[],
    )
    .await;
    assert_eq!(rows, distinct, "change_log: duplicate ids");
    assert_eq!(rows, span, "change_log: ids have gaps");
    let order: Vec<(String, i64)> = harvey_db::read(db, |c| {
        Box::pin(async move {
            Ok::<_, DbError>(
                sqlx::query_as(
                    "SELECT i.writer, i.seq FROM change_log AS c \
                     INNER JOIN concurrency_item AS i ON i.id = c.entity_id \
                     WHERE c.entity = 'concurrency_item' ORDER BY c.id",
                )
                .fetch_all(c)
                .await?,
            )
        })
    })
    .await
    .expect("change_log order");
    let mut last = std::collections::HashMap::new();
    for (writer, seq) in order {
        let prev = match last.get_mut(&writer) {
            Some(prev) => std::mem::replace(prev, seq),
            None => {
                last.insert(writer.clone(), seq);
                0
            }
        };
        assert!(
            seq > prev,
            "{writer}: change_log order has seq {seq} after {prev}"
        );
    }
}

/// `PRAGMA integrity_check` is `ok` and `PRAGMA foreign_key_check` returns nothing.
pub async fn assert_integrity(db: &Db) {
    let (integrity, fk): (Vec<String>, usize) = harvey_db::read(db, |c| {
        Box::pin(async move {
            let integrity = sqlx::query_scalar("PRAGMA integrity_check")
                .fetch_all(&mut *c)
                .await?;
            let fk = sqlx::query("PRAGMA foreign_key_check")
                .fetch_all(&mut *c)
                .await?
                .len();
            Ok::<_, DbError>((integrity, fk))
        })
    })
    .await
    .expect("integrity");
    assert_eq!(integrity, ["ok"], "integrity_check");
    assert_eq!(fk, 0, "foreign_key_check found violations");
}

/// No writer saw an operation stay busy after the pipeline's retries (`busy_retries`: the writer classifies every
/// busy or locked error there, never in `errors`).
pub fn assert_no_busy(summaries: &[Summary]) {
    for s in summaries {
        assert_eq!(s.busy_retries, 0, "{}: busy after retries", s.writer);
    }
}

/// All five, on writers that must have committed something and seen no error at all.
pub async fn assert_all(db: &Db, writers: &[Summary]) {
    for s in writers {
        assert!(s.committed > 0, "{}: committed nothing", s.writer);
        assert!(s.errors.is_empty(), "{}: errors {:?}", s.writer, s.errors);
    }
    assert_no_busy(writers);
    assert_commits_present(db, writers).await;
    assert_change_log_matches(db, writers).await;
    assert_change_log_monotonic(db).await;
    assert_integrity(db).await;
}
