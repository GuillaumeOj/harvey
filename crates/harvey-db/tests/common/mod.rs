#![allow(dead_code)]

pub mod migrations;

use std::future::Future;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use harvey_db::id::{Id, SEEDED_USER_ID};
use harvey_db::migrate::{MigrationOutcome, NoopHooks, run, testing};
use harvey_db::repos::client::ClientRow;
use harvey_db::repos::company::CompanyRow;
use harvey_db::repos::contact_point::{self as points, ContactPointRow, Owner};
use harvey_db::repos::matter::MatterRow;
use harvey_db::repos::person::PersonRow;
use harvey_db::repos::ref_value::{self as ref_values, RefValueRow};
use harvey_db::time::{Clock, FakeClock, UtcInstant, fixtures};
use harvey_db::{
    DataDir, Db, DbConfig, DbError, Jitter, LATEST_SCHEMA_VERSION, MIGRATIONS, OpenRole,
    RetryPolicy,
};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode};
use sqlx::{AssertSqlSafe, Connection, Executor, SqliteConnection};

pub fn data_dir(root: &Path) -> DataDir {
    DataDir::from_path(root.join("Harvey")).unwrap()
}

fn middle() -> f64 {
    0.5
}

/// Short timings so busy tests stay fast; no jitter so they are deterministic.
pub fn fast_retry() -> RetryPolicy {
    RetryPolicy {
        max_retries: 3,
        backoff: vec![
            Duration::from_millis(20),
            Duration::from_millis(40),
            Duration::from_millis(80),
        ],
        jitter: Jitter {
            ratio: 0.0,
            source: middle,
        },
    }
}

pub fn app_config(root: &Path, latest: u32) -> DbConfig {
    DbConfig::new(
        data_dir(root),
        OpenRole::App {
            latest_version: latest,
        },
    )
}

pub fn client_config(root: &Path, expected: u32) -> DbConfig {
    DbConfig::new(
        data_dir(root),
        OpenRole::Client {
            expected_version: expected,
        },
    )
}

pub async fn open_app(root: &Path, latest: u32) -> Db {
    Db::open(app_config(root, latest)).await.unwrap()
}

/// A database at the latest version, and a plain connection to it.
pub async fn latest() -> (tempfile::TempDir, SqliteConnection) {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), LATEST_SCHEMA_VERSION).await;
    run(&db, &NoopHooks).await.unwrap();
    db.close().await;
    let conn = raw_conn(tmp.path()).await;
    (tmp, conn)
}

/// Checks that the migrations after `version` make the tables, indexes and triggers `expected`, from an empty database and
/// from one at `version`.
pub async fn assert_created_since(version: u32, expected: &[impl AsRef<str>]) {
    let empty = tempfile::tempdir().unwrap();
    let db = open_app(empty.path(), LATEST_SCHEMA_VERSION).await;
    run(&db, &NoopHooks).await.unwrap();
    db.close().await;

    let released = tempfile::tempdir().unwrap();
    let db = testing::migrated_to(data_dir(released.path()), version, MIGRATIONS)
        .await
        .unwrap();
    assert_eq!(
        run(&db, &NoopHooks).await.unwrap(),
        MigrationOutcome::Migrated {
            from: version,
            to: LATEST_SCHEMA_VERSION,
            applied: (version + 1..=LATEST_SCHEMA_VERSION).collect()
        }
    );
    db.close().await;

    for root in [empty.path(), released.path()] {
        let (_, names) = observe(root).await;
        for name in expected {
            let name = name.as_ref();
            assert!(names.iter().any(|n| n == name), "{name} in {names:?}");
        }
    }
}

/// The SQLite message of a refused statement.
pub async fn refused(c: &mut SqliteConnection, sql: &str) -> String {
    match sqlx::query(AssertSqlSafe(sql.to_owned())).execute(c).await {
        Err(sqlx::Error::Database(e)) => e.message().to_owned(),
        other => panic!("not refused: {sql}: {other:?}"),
    }
}

/// Opens a fresh file, trying again when it is busy.
pub async fn open_retrying(config: DbConfig) -> Db {
    // With the short busy_timeouts some tests need, opening a fresh file can itself hit Busy on a loaded runner
    // (CI ubuntu under llvm-cov; reproduced locally with 8 parallel runs). Nothing else holds this file yet, so
    // retrying the open is safe and keeps the timeouts the tests are about.
    let mut attempts = 0;
    loop {
        match Db::open(config.clone()).await {
            Err(DbError::Busy) if attempts < 10 => attempts += 1,
            other => return other.unwrap(),
        }
    }
}

/// Creates a WAL database file with the given `user_version` (and its directory).
pub async fn seed(root: &Path, user_version: u32) {
    let dir = data_dir(root);
    std::fs::create_dir_all(dir.dir()).unwrap();
    let opts = SqliteConnectOptions::new()
        .filename(dir.database())
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal);
    let mut c = SqliteConnection::connect_with(&opts).await.unwrap();
    sqlx::query(AssertSqlSafe(format!(
        "PRAGMA user_version = {user_version}"
    )))
    .execute(&mut c)
    .await
    .unwrap();
    c.close().await.unwrap();
}

pub fn assert_no_leak(e: &DbError, forbidden: &[&str]) {
    let text = format!("{e} | {e:?}");
    for f in forbidden {
        assert!(!text.contains(f), "{f:?} leaked in {text}");
    }
}

/// A plain connection to the database of `root`, outside the `Db` (another process, an observer).
pub async fn raw_conn(root: &Path) -> SqliteConnection {
    let opts = SqliteConnectOptions::new().filename(data_dir(root).database());
    SqliteConnection::connect_with(&opts).await.unwrap()
}

/// Runs `sql` (several statements allowed) on a plain connection, outside the `Db`.
pub async fn exec(root: &Path, sql: &str) {
    let mut c = raw_conn(root).await;
    c.execute(AssertSqlSafe(sql.to_owned())).await.unwrap();
    c.close().await.unwrap();
}

/// What a client sees: a shared probe through its own open file description, released when the file closes.
pub fn lock_held(dir: &DataDir) -> bool {
    let Ok(f) = std::fs::File::open(dir.maintenance_lock()) else {
        return false;
    };
    match f.try_lock_shared() {
        Ok(()) => false,
        Err(std::fs::TryLockError::WouldBlock) => true,
        Err(std::fs::TryLockError::Error(e)) => panic!("{e}"),
    }
}

/// `(user_version, sorted names in sqlite_master)` read on a fresh connection, outside the `Db`.
pub async fn observe(root: &Path) -> (u32, Vec<String>) {
    let mut c = raw_conn(root).await;
    let state = observe_on(&mut c).await;
    c.close().await.unwrap();
    state
}

/// Same as [`observe`], in one read transaction on `c`.
pub async fn observe_on(c: &mut SqliteConnection) -> (u32, Vec<String>) {
    let mut tx = c.begin().await.unwrap();
    let version: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    let names: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .fetch_all(&mut *tx)
    .await
    .unwrap();
    tx.commit().await.unwrap();
    (u32::try_from(version).unwrap(), names)
}

/// `PRAGMA foreign_keys` on the `Db`'s writer connection.
pub async fn writer_foreign_keys(db: &Db) -> i64 {
    harvey_db::write::<_, DbError, _>(db, |c| {
        Box::pin(async move {
            Ok(sqlx::query_scalar("PRAGMA foreign_keys")
                .fetch_one(&mut *c)
                .await?)
        })
    })
    .await
    .unwrap()
}

pub const T0: &str = "2026-01-01T00:00:00.000Z";

pub fn at(text: &str) -> UtcInstant {
    text.parse().unwrap()
}

/// A company with nothing but its name, which is also its search name.
pub fn company(name: &str) -> CompanyRow {
    CompanyRow {
        id: Id::new(),
        name: name.into(),
        legal_form: None,
        siren: None,
        siret: None,
        vat_number: None,
        website: None,
        notes_json: None,
        notes_text: None,
        search_name: name.into(),
        archived_at: None,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

pub fn point(owner: Owner, kind: &str, value: &str) -> ContactPointRow {
    let address = kind == "address";
    ContactPointRow {
        id: Id::new(),
        owner,
        kind: kind.into(),
        label: None,
        value: (!address).then(|| value.into()),
        value_key: matches!(kind, "email" | "phone").then(|| value.into()),
        address_line1: address.then(|| value.into()),
        address_line2: None,
        postal_code: None,
        city: None,
        country: address.then(|| "FR".into()),
        is_primary: false,
        position: 0,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

pub async fn add_point(c: &mut SqliteConnection, row: ContactPointRow) -> Id {
    points::insert(c, &row).await.unwrap();
    row.id
}

/// A clock stopped at a fixed instant.
pub fn clock() -> Arc<dyn Clock> {
    Arc::new(FakeClock::new(fixtures::DST_START))
}

/// Polls `check` (no fixed sleep for the result itself) until it holds, for at most 5 s.
pub async fn eventually<F: Future<Output = bool>>(mut check: impl FnMut() -> F) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while !check().await {
        assert!(Instant::now() < deadline, "condition not met in time");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

pub const CHECK: i32 = 275;
pub const FOREIGN_KEY: i32 = 787;
pub const UNIQUE: i32 = 2067;

/// The SQLite code of a refused call.
pub fn code(result: Result<impl std::fmt::Debug, DbError>) -> i32 {
    match result {
        Err(DbError::Sqlite { code, .. }) => code,
        other => panic!("not refused: {other:?}"),
    }
}

/// A list value with nothing but its list and label.
pub fn ref_value(list: &str, label: &str) -> RefValueRow {
    RefValueRow {
        id: Id::new(),
        list: list.into(),
        label: label.into(),
        code: None,
        color: "ocre".into(),
        position: 0,
        semantic: None,
        is_default: false,
        active: true,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

/// A person with nothing but a last name and a search name.
pub fn person(last_name: &str, search_name: &str) -> PersonRow {
    PersonRow {
        id: Id::new(),
        civility: None,
        first_name: None,
        last_name: last_name.into(),
        birth_date: None,
        birth_place: None,
        nationality: None,
        profession: None,
        notes_json: None,
        notes_text: None,
        search_name: search_name.into(),
        archived_at: None,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

/// A `change_log` row written as is, from the app, at [`T0`].
pub async fn log_row(
    c: &mut SqliteConnection,
    entity: &str,
    id: Id,
    action: &str,
    before: Option<String>,
    after: Option<String>,
) {
    sqlx::query(
        "INSERT INTO change_log (entity, entity_id, action, source, user_id, at, before_json, after_json) \
         VALUES (?, ?, ?, 'app', ?, ?, ?, ?)",
    )
    .bind(entity)
    .bind(id)
    .bind(action)
    .bind(SEEDED_USER_ID)
    .bind(T0)
    .bind(before)
    .bind(after)
    .execute(c)
    .await
    .unwrap();
}

/// Inserts a value of `list` at `position`, labelled by its id.
pub async fn add_value(
    c: &mut SqliteConnection,
    list: &str,
    semantic: Option<&str>,
    position: i64,
) -> Id {
    let mut row = ref_value(list, "");
    row.label = row.id.to_string();
    row.color = "pin".into();
    row.position = position;
    row.semantic = semantic.map(Into::into);
    ref_values::insert(c, &row).await.unwrap();
    row.id
}

/// A client record of `owner` with the client status `status`, and nothing optional.
pub fn client(owner: Owner, status: Id) -> ClientRow {
    ClientRow {
        id: Id::new(),
        owner,
        stage: "client".into(),
        prospect_status_id: None,
        client_status_id: Some(status),
        lost_reason: None,
        source_id: None,
        expected_area_id: None,
        first_contact_date: None,
        converted_at: None,
        short_code: None,
        is_professional: false,
        billing_name: None,
        billing_address_line1: None,
        billing_address_line2: None,
        billing_postal_code: None,
        billing_city: None,
        billing_country: None,
        billing_siren: None,
        billing_vat_number: None,
        mcp_excluded: false,
        archived_at: None,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}

/// Inserts a [`client`] record of `owner`, with a client status of its own.
pub async fn add_client(c: &mut SqliteConnection, owner: Owner) -> Id {
    let status = add_value(c, "client_status", Some("active"), 0).await;
    let row = client(owner, status);
    harvey_db::repos::client::insert(c, &row).await.unwrap();
    row.id
}

/// A prospect record of `owner` with the prospect status `status`, and nothing optional.
pub fn prospect(owner: Owner, status: Id) -> ClientRow {
    ClientRow {
        stage: "prospect".into(),
        prospect_status_id: Some(status),
        client_status_id: None,
        ..client(owner, status)
    }
}

/// A matter of `client_id` with the status `status`, opened on 2026-01-01, and nothing optional. Its title is its
/// reference.
pub fn matter(client_id: Id, status: Id, reference: &str) -> MatterRow {
    MatterRow {
        id: Id::new(),
        reference: reference.into(),
        client_id,
        title: reference.into(),
        search_title: reference.into(),
        practice_area_id: None,
        status_id: status,
        opened_date: "2026-01-01".parse().unwrap(),
        closed_at: None,
        summary_json: None,
        summary_text: None,
        mcp_excluded: false,
        archived_at: None,
        created_at: at(T0),
        updated_at: at(T0),
        created_by: SEEDED_USER_ID,
        updated_by: SEEDED_USER_ID,
    }
}
