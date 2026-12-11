// SPIKE(#26): replaced by #87.

//! Exported (process-global) API. One test function, because the store is opened once per
//! process and the order of the steps matters.

use harvey_ffi::{
    FfiError, spike_counter_get, spike_counter_increment, spike_open, spike_runtime_info,
    spike_schema_check,
};

fn path(p: &std::path::Path) -> String {
    p.to_str().expect("utf-8 temp path").to_owned()
}

#[test]
fn exported_api_lifecycle() {
    let root = tempfile::tempdir().unwrap();
    let dir = root.path().join("Harvey-spike");
    let other = root.path().join("other");

    assert_eq!(spike_counter_get(), Err(FfiError::NotOpen));
    assert_eq!(spike_counter_increment(), Err(FfiError::NotOpen));
    assert_eq!(spike_schema_check(0), Err(FfiError::NotOpen));
    assert_eq!(spike_open(path(&dir)), Err(FfiError::NotInitialized));
    assert!(!dir.exists(), "the spike must never create the data dir");
    let file = root.path().join("not-a-dir");
    std::fs::write(&file, b"").unwrap();
    assert_eq!(spike_open(path(&file)), Err(FfiError::NotInitialized));

    std::fs::create_dir(&dir).unwrap();
    std::fs::create_dir(&other).unwrap();
    assert_eq!(spike_open(path(&dir)), Ok(()));
    assert_eq!(spike_open(path(&dir)), Ok(()), "same dir again is a no-op");
    assert_eq!(
        spike_open(path(&other)),
        Err(FfiError::Storage {
            key: "already_open_elsewhere".to_owned()
        })
    );

    assert_eq!(spike_counter_get(), Ok(0));
    assert_eq!(spike_counter_increment(), Ok(1));
    assert_eq!(spike_counter_increment(), Ok(2));
    assert_eq!(spike_counter_get(), Ok(2));

    assert_eq!(spike_schema_check(0), Ok(()));
    assert_eq!(
        spike_schema_check(3),
        Err(FfiError::SchemaMismatch {
            found: 0,
            expected: 3
        })
    );

    let info = spike_runtime_info();
    assert_eq!(info.uniffi_version, harvey_ffi::spike::UNIFFI_VERSION);
    let expected = if cfg!(feature = "spike-sync") {
        "sync+rusqlite"
    } else {
        "tokio-current-thread+sqlx"
    };
    assert_eq!(info.variant, expected);
    if cfg!(target_os = "macos") {
        assert!(info.phys_footprint_bytes > 0);
    } else {
        assert_eq!(info.phys_footprint_bytes, 0);
    }

    // Deleting the data dir after the open: no stale reads from the unlinked file.
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(spike_counter_get(), Err(FfiError::NotInitialized));
    assert_eq!(spike_open(path(&dir)), Err(FfiError::NotInitialized));
    // Recreated (as the host app would): the same path reopens the new, empty file.
    std::fs::create_dir(&dir).unwrap();
    assert_eq!(spike_open(path(&dir)), Ok(()));
    assert_eq!(spike_counter_get(), Ok(0));
    assert_eq!(spike_counter_increment(), Ok(1));

    // Deleting only the database (the dir stays): `NotOpen` until `spike_open` again. The
    // WAL and shm files go too: the dropped connection may close later, without a
    // checkpoint, and a leftover WAL index must not leak into the new file.
    for file in ["spike.sqlite", "spike.sqlite-wal", "spike.sqlite-shm"] {
        match std::fs::remove_file(dir.join(file)) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            result => result.unwrap(),
        }
    }
    assert_eq!(spike_counter_get(), Err(FfiError::NotOpen));
    assert_eq!(spike_counter_increment(), Err(FfiError::NotOpen));
    assert_eq!(spike_open(path(&dir)), Ok(()));
    assert_eq!(spike_counter_get(), Ok(0));
}
