// SPIKE(#26): replaced by #87.

use std::path::Path;

use super::storage;

/// A second, independent connection to a spike database, to change it under an open store.
/// Uses `sqlx` when variant A is compiled, `rusqlite` otherwise.
#[cfg(feature = "spike-async")]
struct Sql {
    runtime: tokio::runtime::Runtime,
    conn: sqlx::SqliteConnection,
}

#[cfg(feature = "spike-async")]
impl Sql {
    fn open(db: &Path) -> Self {
        use sqlx::Connection;
        let runtime = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        let options = sqlx::sqlite::SqliteConnectOptions::new().filename(db);
        let conn = runtime
            .block_on(sqlx::SqliteConnection::connect_with(&options))
            .unwrap();
        Self { runtime, conn }
    }

    fn exec(&mut self, sql: &'static str) {
        use sqlx::Executor;
        self.runtime.block_on(self.conn.execute(sql)).unwrap();
    }
}

#[cfg(not(feature = "spike-async"))]
struct Sql(rusqlite::Connection);

#[cfg(not(feature = "spike-async"))]
impl Sql {
    fn open(db: &Path) -> Self {
        Self(rusqlite::Connection::open(db).unwrap())
    }

    fn exec(&mut self, sql: &'static str) {
        self.0.execute_batch(sql).unwrap();
    }
}

/// Store-level tests, run against every compiled variant (A, B, or both with `--all-features`).
/// The data-dir rules (`NotInitialized`) live in `spike_open` and are tested in
/// `tests/spike_api.rs`.
macro_rules! store_tests {
    ($name:ident, $store:path) => {
        mod $name {
            use std::thread;

            use $store as Store;

            use super::*;
            use crate::spike::DB_FILE;

            fn open(dir: &Path) -> Store {
                Store::open(&dir.join(DB_FILE)).expect("open")
            }

            #[test]
            fn open_get_increment() {
                let dir = tempfile::tempdir().unwrap();
                let mut store = open(dir.path());
                assert_eq!(store.get(), Ok(0));
                assert_eq!(store.increment(), Ok(1));
                assert_eq!(store.increment(), Ok(2));
                assert_eq!(store.get(), Ok(2));
                assert!(dir.path().join(DB_FILE).is_file());
            }

            #[test]
            fn open_twice_on_same_file_is_harmless() {
                let dir = tempfile::tempdir().unwrap();
                let mut first = open(dir.path());
                assert_eq!(first.increment(), Ok(1));
                let mut second = open(dir.path());
                assert_eq!(second.get(), Ok(1));
            }

            #[test]
            fn increment_persists_across_reopen() {
                let dir = tempfile::tempdir().unwrap();
                {
                    let mut store = open(dir.path());
                    for _ in 0..3 {
                        store.increment().unwrap();
                    }
                }
                assert_eq!(open(dir.path()).get(), Ok(3));
            }

            #[test]
            fn user_version_is_read() {
                let dir = tempfile::tempdir().unwrap();
                let mut store = open(dir.path());
                assert_eq!(store.user_version(), Ok(0));
                store.set_user_version(7).unwrap();
                assert_eq!(open(dir.path()).user_version(), Ok(7));
            }

            #[test]
            fn open_in_a_missing_directory_is_a_storage_error() {
                let dir = tempfile::tempdir().unwrap();
                let db = dir.path().join("missing").join(DB_FILE);
                assert_eq!(Store::open(&db).unwrap_err(), storage("open"));
                assert!(!db.exists());
            }

            #[test]
            fn missing_table_fails_get_and_increment() {
                let dir = tempfile::tempdir().unwrap();
                let mut store = open(dir.path());
                assert_eq!(store.increment(), Ok(1));
                // Another connection drops the table under the open store.
                Sql::open(&dir.path().join(DB_FILE)).exec("DROP TABLE spike_counter");
                assert_eq!(store.get(), Err(storage("get")));
                assert_eq!(store.increment(), Err(storage("increment")));
            }

            #[test]
            fn begin_fails_while_another_connection_holds_the_write_lock() {
                let dir = tempfile::tempdir().unwrap();
                let mut store = open(dir.path());
                let mut writer = Sql::open(&dir.path().join(DB_FILE));
                writer.exec("BEGIN IMMEDIATE");
                // Waits for the store's busy timeout, then gives up.
                assert_eq!(store.increment(), Err(storage("begin")));
                writer.exec("ROLLBACK");
                assert_eq!(store.increment(), Ok(1));
            }

            #[test]
            fn concurrent_increments_from_two_connections_sum_up() {
                const PER_THREAD: i64 = 50;
                let dir = tempfile::tempdir().unwrap();
                let handles: Vec<_> = (0..2)
                    .map(|_| {
                        let mut store = open(dir.path());
                        thread::spawn(move || {
                            for _ in 0..PER_THREAD {
                                store.increment().expect("increment under contention");
                            }
                        })
                    })
                    .collect();
                for handle in handles {
                    handle.join().unwrap();
                }
                assert_eq!(open(dir.path()).get(), Ok(2 * PER_THREAD));
            }
        }
    };
}

#[cfg(feature = "spike-async")]
store_tests!(variant_a, crate::spike::store_async::Store);
#[cfg(feature = "spike-sync")]
store_tests!(variant_b, crate::spike::store_sync::Store);

#[cfg(unix)]
#[test]
fn data_dir_missing_is_not_initialized_but_unreadable_is_storage() {
    use std::fs::Permissions;
    use std::os::unix::fs::PermissionsExt;

    let root = tempfile::tempdir().unwrap();
    assert_eq!(
        super::existing_dir(&root.path().join("missing")),
        Err(super::FfiError::NotInitialized)
    );
    let locked = root.path().join("locked");
    let dir = locked.join("Harvey-spike");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::set_permissions(&locked, Permissions::from_mode(0o000)).unwrap();
    let result = super::existing_dir(&dir);
    std::fs::set_permissions(&locked, Permissions::from_mode(0o700)).unwrap();
    assert_eq!(result, Err(super::storage("data_dir")));
}

#[test]
fn uniffi_version_matches_lockfile() {
    let lock = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../Cargo.lock"))
        .expect("workspace Cargo.lock");
    let entry = format!(
        "name = \"uniffi\"\nversion = \"{}\"\n",
        super::UNIFFI_VERSION
    );
    assert!(
        lock.contains(&entry),
        "UNIFFI_VERSION is out of sync with Cargo.lock"
    );
}
