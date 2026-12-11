mod common;

use std::os::unix::fs::PermissionsExt;

use common::*;
use harvey_db::{Db, DbConfig, DbError, OpenRole, OpenStatus};

fn client(root: &std::path::Path, expected: u32) -> DbConfig {
    DbConfig::new(
        data_dir(root),
        OpenRole::Client {
            expected_version: expected,
        },
    )
}

fn mode(p: &std::path::Path) -> u32 {
    std::fs::metadata(p).unwrap().permissions().mode() & 0o777
}

#[tokio::test]
async fn client_never_creates_anything() {
    let tmp = tempfile::tempdir().unwrap();
    let err = Db::open(client(tmp.path(), 1)).await.unwrap_err();
    assert_eq!(err, DbError::NotInitialised);
    assert!(!data_dir(tmp.path()).dir().exists());

    // Directory present, file absent: still nothing created.
    std::fs::create_dir_all(data_dir(tmp.path()).dir()).unwrap();
    let err = Db::open(client(tmp.path(), 1)).await.unwrap_err();
    assert_eq!(err, DbError::NotInitialised);
    assert_eq!(
        std::fs::read_dir(data_dir(tmp.path()).dir())
            .unwrap()
            .count(),
        0
    );
}

#[tokio::test]
async fn client_version_matrix() {
    let tmp = tempfile::tempdir().unwrap();
    seed(tmp.path(), 0).await;
    assert_eq!(
        Db::open(client(tmp.path(), 2)).await.unwrap_err(),
        DbError::NotInitialised
    );

    seed(tmp.path(), 3).await;
    assert_eq!(
        Db::open(client(tmp.path(), 2)).await.unwrap_err(),
        DbError::SchemaMismatch {
            found: 3,
            expected: 2
        }
    );
    assert_eq!(
        Db::open(client(tmp.path(), 4)).await.unwrap_err(),
        DbError::SchemaMismatch {
            found: 3,
            expected: 4
        }
    );
    let db = Db::open(client(tmp.path(), 3)).await.unwrap();
    assert_eq!(db.status(), OpenStatus::Ready);
    db.close().await;
}

#[tokio::test]
async fn app_fresh_creates_private_files() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = data_dir(tmp.path());
    let db = open_app(tmp.path(), 5).await;
    assert_eq!(db.status(), OpenStatus::NeedsMigration { from: 0 });
    assert_eq!(mode(dir.dir()), 0o700);
    assert_eq!(mode(&dir.database()), 0o600);
    db.close().await;
}

#[tokio::test]
async fn app_version_matrix() {
    let tmp = tempfile::tempdir().unwrap();
    seed(tmp.path(), 2).await;
    let db = open_app(tmp.path(), 5).await;
    assert_eq!(db.status(), OpenStatus::NeedsMigration { from: 2 });
    db.close().await;

    seed(tmp.path(), 5).await;
    let db = open_app(tmp.path(), 5).await;
    assert_eq!(db.status(), OpenStatus::Ready);
    db.close().await;
}

#[tokio::test]
async fn app_refuses_a_newer_schema_and_leaves_the_file_alone() {
    let tmp = tempfile::tempdir().unwrap();
    seed(tmp.path(), 9).await;
    let file = data_dir(tmp.path()).database();
    let before = std::fs::read(&file).unwrap();
    let err = Db::open(app_config(tmp.path(), 5)).await.unwrap_err();
    assert_eq!(
        err,
        DbError::SchemaMismatch {
            found: 9,
            expected: 5
        }
    );
    assert_eq!(std::fs::read(&file).unwrap(), before);
}

#[tokio::test]
async fn app_keeps_an_existing_directory_and_file() {
    let tmp = tempfile::tempdir().unwrap();
    seed(tmp.path(), 1).await;
    let dir = data_dir(tmp.path());
    std::fs::set_permissions(dir.dir(), std::fs::Permissions::from_mode(0o755)).unwrap();
    let db = open_app(tmp.path(), 1).await;
    assert_eq!(mode(dir.dir()), 0o755);
    db.close().await;
}

#[tokio::test]
async fn a_closed_db_reports_a_stable_error() {
    let tmp = tempfile::tempdir().unwrap();
    let db = open_app(tmp.path(), 1).await;
    db.close().await;
    let err = harvey_db::write::<_, DbError, _>(&db, |_| Box::pin(async move { Ok(()) }))
        .await
        .unwrap_err();
    assert_eq!(err, DbError::Other("db.pool_closed"));
}

#[tokio::test]
async fn open_failure_reports_io_kind_only() {
    let tmp = tempfile::tempdir().unwrap();
    // The data dir path is under a regular file: creating it fails.
    let file = tmp.path().join("jeanne.txt");
    std::fs::write(&file, b"x").unwrap();
    let err = Db::open(app_config(&file, 1)).await.unwrap_err();
    assert!(matches!(err, DbError::Io(_)), "{err:?}");
    assert_no_leak(&err, &["jeanne", tmp.path().to_str().unwrap()]);
}

#[tokio::test]
async fn client_leaves_an_empty_file_untouched() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = data_dir(tmp.path());
    std::fs::create_dir_all(dir.dir()).unwrap();
    std::fs::write(dir.database(), b"").unwrap();
    let err = Db::open(client(tmp.path(), 1)).await.unwrap_err();
    assert_eq!(err, DbError::NotInitialised);
    assert_eq!(std::fs::metadata(dir.database()).unwrap().len(), 0);
    assert_eq!(std::fs::read_dir(dir.dir()).unwrap().count(), 1);
}
