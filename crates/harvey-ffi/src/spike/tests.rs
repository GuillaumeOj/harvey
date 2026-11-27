// SPIKE(#26): replaced by #87.

use std::path::Path;

use super::FfiError;

/// Store-level tests, run against every compiled variant (A, B, or both with `--all-features`).
macro_rules! store_tests {
    ($name:ident, $store:path) => {
        mod $name {
            use std::sync::Arc;
            use std::thread;

            use $store as Store;

            use super::*;

            fn open(dir: &Path) -> Store {
                Store::open(dir).expect("open")
            }

            #[test]
            fn open_get_increment() {
                let dir = tempfile::tempdir().unwrap();
                let store = open(dir.path());
                assert_eq!(store.get(), Ok(0));
                assert_eq!(store.increment(), Ok(1));
                assert_eq!(store.increment(), Ok(2));
                assert_eq!(store.get(), Ok(2));
                assert!(dir.path().join(crate::spike::DB_FILE).is_file());
            }

            #[test]
            fn open_twice_on_same_file_is_harmless() {
                let dir = tempfile::tempdir().unwrap();
                let first = open(dir.path());
                assert_eq!(first.increment(), Ok(1));
                let second = open(dir.path());
                assert_eq!(second.get(), Ok(1));
            }

            #[test]
            fn increment_persists_across_reopen() {
                let dir = tempfile::tempdir().unwrap();
                {
                    let store = open(dir.path());
                    for _ in 0..3 {
                        store.increment().unwrap();
                    }
                }
                assert_eq!(open(dir.path()).get(), Ok(3));
            }

            #[test]
            fn missing_dir_is_not_initialized() {
                let dir = tempfile::tempdir().unwrap();
                let missing = dir.path().join("Harvey-spike");
                assert_eq!(Store::open(&missing).err(), Some(FfiError::NotInitialized));
                assert!(
                    !missing.exists(),
                    "the spike must never create the data dir"
                );
            }

            #[test]
            fn file_instead_of_dir_is_not_initialized() {
                let dir = tempfile::tempdir().unwrap();
                let file = dir.path().join("not-a-dir");
                std::fs::write(&file, b"").unwrap();
                assert_eq!(Store::open(&file).err(), Some(FfiError::NotInitialized));
            }

            #[test]
            fn user_version_is_read() {
                let dir = tempfile::tempdir().unwrap();
                let store = open(dir.path());
                assert_eq!(store.user_version(), Ok(0));
                store.set_user_version(7).unwrap();
                assert_eq!(open(dir.path()).user_version(), Ok(7));
            }

            #[test]
            fn concurrent_increments_from_two_connections_sum_up() {
                const PER_THREAD: i64 = 50;
                let dir = tempfile::tempdir().unwrap();
                let stores = [Arc::new(open(dir.path())), Arc::new(open(dir.path()))];
                let handles: Vec<_> = stores
                    .iter()
                    .map(|store| {
                        let store = Arc::clone(store);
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
                assert_eq!(stores[0].get(), Ok(2 * PER_THREAD));
            }
        }
    };
}

#[cfg(feature = "spike-async")]
store_tests!(variant_a, crate::spike::store_async::Store);
#[cfg(feature = "spike-sync")]
store_tests!(variant_b, crate::spike::store_sync::Store);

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
