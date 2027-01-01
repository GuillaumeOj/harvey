//! The restore engine (#65), end to end, on fakes for the app, iCloud and the Keychain, and real databases.

mod backup_common;
mod restore_common;

use std::collections::BTreeMap;
use std::fs;
use std::io::{ErrorKind, Seek, SeekFrom, Write};
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use backup_common::{APP, Fixture};
use harvey_core::backup::restore::{
    AlwaysLocal, FakeCloudDownload, RestoreFuture, RestoreHook, RestoreImpactProvider,
    RestorePhase, RestoreProgress, RestoreRegistry, RestoreSource, RestoreWarning,
    RestoreWarningItem, RestoreWarningKind,
};
use harvey_core::backup::{BackupKey, KeyStoreError};
use harvey_core::numbering::{
    AllocateCtx, NumberingCounters, NumberingReset, NumberingScope, NumberingService,
    NumberingTarget, NumberingUpdate, allocate,
};
use harvey_core::{Actor, Change, Clock, CoreError, Ctx, Id};
use harvey_db::time::SignedDuration;
use harvey_db::{
    Db, DbConfig, DbError, HighWaterMarks, MaintenanceGuard, MaintenanceOp, ManagedDb, OpenRole,
    Recovery,
};
use restore_common::*;
use sqlx::{Connection, Executor, SqliteConnection};
use tokio::runtime::Handle;
use tokio::task::block_in_place;

const IN_PROGRESS: CoreError = CoreError::Conflict {
    key: "backup.restore_in_progress",
};
const CANCELLED: CoreError = CoreError::Conflict {
    key: "backup.restore_cancelled",
};
const EXPIRED: CoreError = CoreError::Conflict {
    key: "backup.restore_expired",
};
const EXPORTING: CoreError = CoreError::Conflict {
    key: "export.in_progress",
};
const NO_KEY: CoreError = CoreError::PermissionDenied {
    resource: "backup_key",
};
const NOT_FOUND: CoreError = CoreError::NotFound { entity: "backup" };

const fn refused(key: &'static str) -> CoreError {
    CoreError::Validation {
        field: "backup",
        key,
    }
}
const DAMAGED: CoreError = refused("backup.damaged");
const WRONG_KEY: CoreError = refused("backup.wrong_key_or_damaged");
const SAFETY: CoreError = refused("backup.safety_copy_failed");

fn mode(path: &Path) -> u32 {
    fs::metadata(path).unwrap().permissions().mode() & 0o777
}

// ---- The whole way ----

#[tokio::test]
async fn a_restore_brings_back_every_table() {
    let env = Env::new().await;
    env.hook.quiet.store(true, Ordering::SeqCst);
    env.exec(&people("old", 40)).await;
    env.exec(&set_counter(3)).await;
    let path = env.backup().await;
    let before = content(&env.live()).await;

    env.exec("DELETE FROM person WHERE id < 'old2'; UPDATE user SET display_name = 'x'")
        .await;
    env.exec(&people("new", 5)).await;
    let changed = content(&env.live()).await;
    assert_ne!(changed, before);

    let preview = env.prepare(&path).await.unwrap();
    assert_eq!(content(&env.live()).await, changed, "prepare only reads");
    assert_eq!(
        preview.expires_at,
        env.clock
            .now()
            .checked_add(SignedDuration::from_mins(30))
            .unwrap()
    );
    assert_eq!(preview.created_at, env.clock.now());
    assert_eq!(preview.app_version, "0.1.0");
    assert_eq!(preview.schema_version, LATEST);
    assert!(!preview.will_migrate && preview.warnings.is_empty());
    let counts: Vec<(&str, u32)> = preview
        .record_counts
        .iter()
        .map(|c| (c.table.as_str(), c.count))
        .collect();
    assert!(counts.is_sorted());
    assert!(counts.contains(&("person", 40)) && counts.contains(&("change_log", 40)));

    env.commit(&preview.prepared_id.to_string()).await.unwrap();
    let mut after = content(&env.live()).await;
    // Raised on purpose: 45 ids were used.
    let sequence = after.remove("sqlite_sequence");
    let mut expected = before.clone();
    assert_ne!(expected.remove("sqlite_sequence"), sequence);
    assert_eq!(after, expected);
    assert_eq!(env.row().await, ("idle".into(), 1));
    assert_eq!(env.take_events(), FULL);
    assert!(!lock_held(&env.fx.dir));
    assert_eq!(env.fx.temp_files(), 0);

    // An id of `change_log` is never used twice.
    env.exec(&changes("after", 1)).await;
    let id = "SELECT id FROM change_log WHERE entity = 'after'";
    assert_eq!(number(&env.live(), id).await, 46);

    // The way back.
    let copies = env.safety_copies();
    let [copy] = copies.as_slice() else {
        panic!("one safety copy, not {}", copies.len());
    };
    // T0, in Paris.
    assert_eq!(
        copy.file_name().unwrap(),
        "pre-restore-20260528-222640.harvey-backup"
    );
    assert_eq!(
        (mode(copy), mode(&env.fx.dir.snapshots_dir())),
        (0o600, 0o700)
    );
    let id = env.prepared(copy).await;
    env.commit(&id).await.unwrap();
    let mut back = content(&env.live()).await;
    back.remove("sqlite_sequence");
    let mut changed = changed;
    changed.remove("sqlite_sequence");
    assert_eq!(back, changed);
    assert_eq!(env.row().await, ("idle".into(), 2));
}

#[tokio::test(flavor = "multi_thread")]
async fn clients_are_refused_during_the_commit_then_see_the_restored_content() {
    let env = Env::new().await;
    let path = env.backup_of(LATEST, &people("old", 2)).await;
    let id = env.prepared(&path).await;
    let role = OpenRole::Client {
        expected_version: LATEST,
    };
    let client = ManagedDb::open(DbConfig {
        role,
        ..config(&env.fx.dir)
    });
    let client = Arc::new(client.await.unwrap());
    client.check().await.unwrap();

    let seen = Arc::new(Mutex::new(None));
    let (probe, log) = (Arc::clone(&client), Arc::clone(&seen));
    *env.hook.action.lock().unwrap() = Some(Box::new(move || {
        let result = block_in_place(|| Handle::current().block_on(probe.check()));
        *log.lock().unwrap() = Some(result.map(drop));
    }));
    env.commit(&id).await.unwrap();
    assert_eq!(*seen.lock().unwrap(), Some(Err(DbError::Maintenance)));
    client.check().await.unwrap();
    assert_eq!(client.generation(), harvey_db::Generation(1));
    let people = "SELECT count(*) FROM person";
    assert_eq!(number(&env.live(), people).await, 2);
}

#[tokio::test]
async fn an_older_schema_is_migrated_in_the_copy_only() {
    let env = Env::new().await;
    let path = env.backup_of(1, &changes("old", 3)).await;
    let phases = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&phases);
    let preview = env
        .svc
        .prepare(APP, env.pick(&path), move |p| {
            log.lock().unwrap().push((p.phase, p.pct));
        })
        .await
        .unwrap();
    assert_eq!((preview.schema_version, preview.will_migrate), (1, true));
    // A table the backup did not have.
    assert!(
        preview
            .record_counts
            .iter()
            .any(|c| c.table == "person" && c.count == 0)
    );
    let phases = phases.lock().unwrap().clone();
    assert_eq!(phases[0], (RestorePhase::Decrypt, None));
    assert!(phases.contains(&(RestorePhase::Decrypt, Some(100))));
    assert_eq!(
        phases[phases.len() - 2..],
        [(RestorePhase::Check, None), (RestorePhase::Migrate, None)]
    );
    env.commit(&preview.prepared_id.to_string()).await.unwrap();
    assert_eq!(version(&env.live()).await, LATEST);
    let old = "SELECT count(*) FROM change_log WHERE entity = 'old'";
    assert_eq!(number(&env.live(), old).await, 3);
}

// ---- What prepare refuses ----

#[tokio::test]
async fn a_newer_schema_is_refused() {
    let env = Env::new().await;
    let sql = format!("PRAGMA user_version = {}", LATEST + 1);
    let path = env.backup_of(LATEST, &sql).await;
    let error = env.prepare(&path).await.unwrap_err();
    assert_eq!(error, CoreError::SchemaMismatch);
    env.assert_no_plaintext().await;
}

#[tokio::test]
async fn an_inconsistent_backup_is_damaged() {
    let orphan = "PRAGMA foreign_keys = OFF; \
         UPDATE user SET created_by = 'nobody'";
    let page = "PRAGMA journal_mode = DELETE; PRAGMA page_size = 8192; VACUUM";
    for (version, sql) in [
        (LATEST, orphan),
        // The migration itself refuses this one.
        (1, orphan),
        (LATEST, page),
    ] {
        let env = Env::new().await;
        let path = env.backup_of(version, sql).await;
        assert_eq!(env.prepare(&path).await.unwrap_err(), DAMAGED, "{sql}");
        env.assert_no_plaintext().await;
    }
}

#[tokio::test]
async fn a_database_without_a_schema_version_is_damaged() {
    let env = Env::new().await;
    let other = Fixture::new();
    other.migrated(LATEST).await.close().await;
    exec(&other.dir.database(), "PRAGMA user_version = 0").await;
    // No `Db` opens it, but a safety copy does not need one.
    let key = env.fx.svc.ensure_key(APP).await.unwrap();
    other.svc.save_safety_copy(APP, key, "x").await.unwrap();
    let path = other.safety_copies().remove(0);
    assert_eq!(env.prepare(&path).await.unwrap_err(), DAMAGED);
}

#[tokio::test]
async fn a_damaged_file_is_refused() {
    let env = Env::new().await;
    let path = env.backup().await;
    let bytes = fs::read(&path).unwrap();
    let mut flipped = bytes.clone();
    let middle = bytes.len() / 2;
    flipped[middle] ^= 1;
    for (name, bytes) in [
        ("tampered", flipped.as_slice()),
        ("truncated", &bytes[..bytes.len() - 100]),
        ("not a backup", b"Jeanne Dupont"),
        ("empty", b""),
    ] {
        fs::write(&path, bytes).unwrap();
        assert_eq!(env.prepare(&path).await.unwrap_err(), DAMAGED, "{name}");
    }
    // A folder is no backup either.
    let folder = env.root().to_owned();
    assert_eq!(env.prepare(&folder).await.unwrap_err(), DAMAGED);
    env.assert_no_plaintext().await;
}

#[tokio::test]
async fn an_unknown_source_is_not_found() {
    let env = Env::new().await;
    let path = env.backup().await;
    let first = env.pick(&path);
    let second = env.pick(&path);
    let prepare = |source: &RestoreSource| env.svc.prepare(APP, source.clone(), |_| {});
    // Replaced by the second pick.
    assert_eq!(prepare(&first).await.unwrap_err(), NOT_FOUND);
    prepare(&second).await.unwrap();
    // The same source again, as after an import of the recovery key.
    prepare(&second).await.unwrap();
    assert_eq!(env.fx.temp_files(), 1);
    fs::remove_file(&path).unwrap();
    assert_eq!(prepare(&second).await.unwrap_err(), NOT_FOUND);
    for source in [
        RestoreSource::Picked {
            token: "no".to_owned(),
        },
        // Not the name of a backup, and no folder is set.
        RestoreSource::Listed {
            id: "2026".to_owned(),
        },
    ] {
        assert_eq!(prepare(&source).await.unwrap_err(), NOT_FOUND);
    }
}

#[tokio::test]
async fn the_recovery_key_opens_the_backup_of_another_mac() {
    for has_key in [true, false] {
        let env = Env::new().await;
        if has_key {
            env.fx.svc.ensure_key(APP).await.unwrap();
            env.fx.svc.confirm_recovery_key_saved(APP).await.unwrap();
        }
        let old = BackupKey::generate();
        let path = env.backup_with(LATEST, &people("old", 1), &old).await;
        let source = env.pick(&path);
        let prepare = || env.svc.prepare(APP, source.clone(), |_| {});
        assert_eq!(prepare().await.unwrap_err(), NO_KEY);
        // A wrong one does not help.
        let import = |key: &BackupKey| {
            env.fx
                .svc
                .import_recovery_key(APP, key.recovery_key_display())
        };
        assert_eq!(
            import(&BackupKey::generate()).await.unwrap().active,
            !has_key
        );
        assert_eq!(prepare().await.unwrap_err(), NO_KEY);
        assert!(!import(&old).await.unwrap().active);
        let id = prepare().await.unwrap().prepared_id.to_string();
        env.commit(&id).await.unwrap();
        assert_eq!(number(&env.live(), "SELECT count(*) FROM person").await, 1);
    }
}

#[tokio::test]
async fn a_file_that_names_no_key_and_matches_none() {
    let env = Env::new().await;
    env.fx.svc.ensure_key(APP).await.unwrap();
    // The header of an age file for some other key, without Harvey's own stanza: 32 arbitrary bytes, three times.
    let bytes = format!("{}Bwc", "BwcH".repeat(10));
    let header = format!("age-encryption.org/v1\n-> X25519 {bytes}\n{bytes}\n--- {bytes}\n{bytes}");
    let file = env.root().join("plain.age");
    fs::write(&file, header).unwrap();
    assert_eq!(env.prepare(&file).await.unwrap_err(), WRONG_KEY);
    env.fx.keys.set_failure(Some(KeyStoreError::Locked));
    assert_eq!(env.prepare(&file).await.unwrap_err(), NO_KEY);
}

#[tokio::test]
async fn a_prepare_during_a_maintenance_is_refused() {
    let env = Env::new().await;
    let path = env.backup().await;
    env.exec("UPDATE maintenance SET state = 'migrating'").await;
    let error = env.prepare(&path).await.unwrap_err();
    assert_eq!(error, CoreError::Maintenance);
}

/// A corrupt page of the live database is the disk's fault, for a restore as for a backup.
#[tokio::test]
async fn a_corrupt_page_of_the_live_database_is_a_storage_error() {
    let env = Env::new().await;
    let path = env.backup().await;
    let mut live = env.live_conn().await;
    live.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        .await
        .unwrap();
    let page = "SELECT rootpage FROM sqlite_schema WHERE name = 'maintenance'";
    let page: u32 = sqlx::query_scalar(page).fetch_one(&mut live).await.unwrap();
    let size: u32 = sqlx::query_scalar("PRAGMA page_size")
        .fetch_one(&mut live)
        .await
        .unwrap();
    live.close().await.unwrap();
    let mut file = fs::File::options().write(true).open(env.live()).unwrap();
    let start = u64::from(page - 1) * u64::from(size);
    file.seek(SeekFrom::Start(start)).unwrap();
    file.write_all(&vec![0xFF; size as usize]).unwrap();
    drop(file);
    assert_eq!(env.prepare(&path).await.unwrap_err(), CoreError::Storage);
    env.assert_no_plaintext().await;
}

// ---- iCloud ----

#[tokio::test]
async fn an_evicted_file_is_downloaded_first() {
    let cloud = FakeCloudDownload {
        steps: vec![None, Some(40), Some(100)],
        outcome: Some(Ok(())),
    };
    let env = Env::with(RestoreRegistry::default(), Arc::new(cloud)).await;
    let path = env.backup().await;
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&seen);
    env.svc
        .prepare(APP, env.pick(&path), move |p| log.lock().unwrap().push(p))
        .await
        .unwrap();
    let step = |phase, pct| RestoreProgress { phase, pct };
    assert_eq!(
        seen.lock().unwrap()[..4],
        [
            step(RestorePhase::Download, None),
            step(RestorePhase::Download, Some(40)),
            step(RestorePhase::Download, Some(100)),
            step(RestorePhase::Decrypt, None),
        ]
    );
}

#[tokio::test]
async fn an_icloud_error_is_a_storage_error() {
    let cloud = FakeCloudDownload {
        steps: Vec::new(),
        outcome: Some(Err(CoreError::Storage)),
    };
    let env = Env::with(RestoreRegistry::default(), Arc::new(cloud)).await;
    let path = env.backup().await;
    assert_eq!(env.prepare(&path).await.unwrap_err(), CoreError::Storage);
}

// ---- Impact ----

struct Impact(Result<(), CoreError>);

impl RestoreImpactProvider for Impact {
    fn warnings<'a>(
        &'a self,
        live: &'a mut SqliteConnection,
        prepared: &'a mut SqliteConnection,
    ) -> RestoreFuture<'a, Vec<RestoreWarning>> {
        Box::pin(async move {
            self.0?;
            let mut counts = Vec::new();
            for conn in [live, prepared] {
                assert!(conn.execute("DELETE FROM person").await.is_err());
                let n: u32 = sqlx::query_scalar("SELECT count(*) FROM person")
                    .fetch_one(conn)
                    .await?;
                counts.push(n);
            }
            Ok(vec![RestoreWarning {
                kind: RestoreWarningKind::InvoicesAfterBackup,
                count: counts[0] - counts[1],
                items: vec![RestoreWarningItem {
                    reference: "F-1".to_owned(),
                    date: None,
                    label: None,
                }],
            }])
        })
    }
}

#[tokio::test]
async fn the_impact_providers_compare_the_two_databases() {
    for (outcome, expected) in [(Ok(()), Ok(3)), (Err(FAILED), Err(FAILED))] {
        let mut registry = RestoreRegistry::default();
        registry.register_impact(Arc::new(Impact(outcome)));
        let env = Env::with(registry, Arc::new(AlwaysLocal)).await;
        env.exec(&people("old", 1)).await;
        let path = env.backup().await;
        env.exec(&people("new", 3)).await;
        let count = env.prepare(&path).await.map(|p| p.warnings[0].count);
        assert_eq!(count, expected);
        // The commit can still write to a copy that the providers could only read.
        if let Ok(preview) = env.prepare(&path).await {
            env.commit(&preview.prepared_id.to_string()).await.unwrap();
        } else {
            env.assert_no_plaintext().await;
        }
    }
}

// ---- The life of a prepared copy ----

#[tokio::test]
async fn the_prepared_copy_is_private_and_replaced_by_the_next_one() {
    let env = Env::new().await;
    let path = env.backup().await;
    let first = env.prepared(&path).await;
    let tmp = env.fx.dir.tmp_dir();
    let dir = fs::read_dir(&tmp).unwrap().next().unwrap().unwrap().path();
    let files: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(files, ["harvey.sqlite"]);
    assert_eq!(
        (mode(&tmp), mode(&dir), mode(&dir.join("harvey.sqlite"))),
        (0o700, 0o700, 0o600)
    );

    let second = env.prepared(&path).await;
    assert_eq!(env.fx.temp_files(), 1);
    // Neither an old id nor a bad one deletes the current copy.
    for id in [first.as_str(), "", "Jeanne"] {
        assert_eq!(env.commit(id).await, Err(EXPIRED));
    }
    assert!(env.take_events().is_empty());
    env.commit(&second).await.unwrap();
    // Used once.
    assert_eq!(env.commit(&second).await, Err(EXPIRED));

    // A prepare that fails has already deleted the one before.
    env.prepared(&path).await;
    fs::write(&path, "x").unwrap();
    env.prepare(&path).await.unwrap_err();
    assert_eq!(env.fx.temp_files(), 0);
}

#[tokio::test]
async fn a_prepared_copy_expires() {
    let env = Env::new().await;
    let path = env.backup().await;
    let id = env.prepared(&path).await;
    env.clock.inner.advance(SignedDuration::from_mins(30));
    assert_eq!(env.commit(&id).await, Err(EXPIRED));
    assert_eq!(env.fx.temp_files(), 0);
    assert!(env.safety_copies().is_empty());

    // Just before, it is still good.
    let id = env.prepared(&path).await;
    env.clock
        .inner
        .advance(SignedDuration::from_secs(30 * 60 - 1));
    env.commit(&id).await.unwrap();
}

#[tokio::test]
async fn an_expired_copy_is_deleted_without_waiting_for_a_call() {
    let env = Env::new().await;
    let path = env.backup().await;
    env.prepared(&path).await;
    tokio::time::pause();
    tokio::time::sleep(Duration::from_secs(120)).await;
    assert_eq!(env.fx.temp_files(), 1);
    env.clock.inner.advance(SignedDuration::from_mins(31));
    tokio::time::sleep(Duration::from_secs(31)).await;
    tokio::time::resume();
    env.assert_no_plaintext().await;
}

#[tokio::test]
async fn cancel_deletes_the_prepared_copy() {
    let env = Env::new().await;
    env.svc.cancel(APP).await.unwrap();
    let path = env.backup().await;
    let id = env.prepared(&path).await;
    env.svc.cancel(APP).await.unwrap();
    assert_eq!(env.fx.temp_files(), 0);
    assert_eq!(env.commit(&id).await, Err(EXPIRED));
}

/// Cancels from inside each phase, so that the prepare cannot win the race.
#[tokio::test(flavor = "multi_thread")]
async fn a_running_prepare_is_cancelled_in_any_phase() {
    for phase in [
        RestorePhase::Download,
        RestorePhase::Decrypt,
        RestorePhase::Check,
        RestorePhase::Migrate,
    ] {
        let cloud = FakeCloudDownload {
            steps: vec![None],
            outcome: (phase != RestorePhase::Download).then_some(Ok(())),
        };
        let env = Env::with(RestoreRegistry::default(), Arc::new(cloud)).await;
        let path = env.backup_of(1, &changes("old", 1)).await;
        let (svc, handle) = (env.svc.clone(), Handle::current());
        let result = env
            .svc
            .prepare(APP, env.pick(&path), move |p| {
                if p.phase == phase {
                    block_in_place(|| handle.block_on(svc.cancel(APP))).unwrap();
                }
            })
            .await;
        assert_eq!(result.unwrap_err(), CANCELLED, "{phase:?}");
        env.assert_no_plaintext().await;
        // Free for the next one.
        env.svc.begin_pick(APP).unwrap();
    }
}

/// What a quit relies on: `cancel` returns before the thread that has the plaintext lets go of it.
#[tokio::test(flavor = "multi_thread")]
async fn a_cancelled_prepare_can_be_waited_for_until_its_plaintext_is_gone() {
    for phase in [RestorePhase::Check, RestorePhase::Migrate] {
        let env = Env::new().await;
        env.svc.wait_for_prepare().await;
        let path = env.backup_of(1, &changes("old", 1)).await;
        let (svc, handle) = (env.svc.clone(), Handle::current());
        let (release, released) = std::sync::mpsc::channel::<()>();
        let released = Mutex::new(released);
        let result = env
            .svc
            .prepare(APP, env.pick(&path), move |p| {
                if p.phase == phase {
                    block_in_place(|| {
                        handle.block_on(svc.cancel(APP)).unwrap();
                        let _ = released.lock().unwrap().recv();
                    });
                }
            })
            .await;
        assert_eq!(result.unwrap_err(), CANCELLED, "{phase:?}");
        assert_eq!(env.fx.temp_files(), 1, "{phase:?}");
        let early = tokio::time::timeout(Duration::from_millis(50), env.svc.wait_for_prepare());
        assert!(early.await.is_err(), "{phase:?}");
        release.send(()).unwrap();
        env.svc.wait_for_prepare().await;
        assert_eq!(env.fx.temp_files(), 0, "{phase:?}");
    }
}

#[tokio::test]
async fn a_dropped_prepare_leaves_nothing() {
    let cloud = FakeCloudDownload {
        steps: Vec::new(),
        outcome: None,
    };
    let env = Env::with(RestoreRegistry::default(), Arc::new(cloud)).await;
    let path = env.backup().await;
    let prepare = env.prepare(&path);
    let result = tokio::time::timeout(Duration::from_millis(50), prepare).await;
    assert!(result.is_err());
    env.svc.begin_pick(APP).unwrap();
    env.assert_no_plaintext().await;
}

// ---- One thing at a time ----

#[tokio::test]
async fn a_panel_a_prepare_and_a_commit_exclude_each_other() {
    let env = Env::new().await;
    let path = env.backup().await;
    let source = env.pick(&path);
    let assert_busy = async |id: &str| {
        assert_eq!(env.svc.begin_pick(APP).unwrap_err(), IN_PROGRESS);
        let prepare = env.svc.prepare(APP, source.clone(), |_| {}).await;
        assert_eq!(prepare.unwrap_err(), IN_PROGRESS);
        assert_eq!(env.commit(id).await, Err(IN_PROGRESS));
    };
    let id = env.prepared(&path).await;
    let panel = env.svc.begin_pick(APP).unwrap();
    assert_busy(&id).await;
    // Closed without a choice.
    drop(panel);

    env.host.gate.acquire().await.unwrap().forget();
    env.svc.wait_for_commit().await;
    // The caller goes away: the commit does not.
    let commit = tokio::time::timeout(Duration::from_millis(50), env.commit(&id));
    assert!(commit.await.is_err());
    assert_busy(&id).await;
    let wait = tokio::time::timeout(Duration::from_millis(50), env.svc.wait_for_commit());
    assert!(wait.await.is_err());
    // Never stops a commit.
    env.svc.cancel(APP).await.unwrap();
    env.host.gate.add_permits(1);
    env.svc.wait_for_commit().await;
    assert_eq!(env.take_events(), FULL);
    assert_eq!(env.row().await.1, 1);
}

#[tokio::test]
async fn a_commit_that_fails_after_a_cancel_forgets_the_copy() {
    let env = Env::new().await;
    let path = env.backup().await;
    let id = env.prepared(&path).await;
    *env.host.refuse.lock().unwrap() = Some(EXPORTING);
    env.host.gate.acquire().await.unwrap().forget();
    let commit = tokio::spawn({
        let (svc, id) = (env.svc.clone(), id.clone());
        async move { svc.commit(APP, &id).await }
    });
    while env.svc.begin_pick(APP).is_ok() {
        tokio::task::yield_now().await;
    }
    env.svc.cancel(APP).await.unwrap();
    env.host.gate.add_permits(1);
    assert_eq!(commit.await.unwrap(), Err(EXPORTING));
    assert_eq!(env.fx.temp_files(), 0);
}

#[tokio::test]
async fn only_the_app_may_restore() {
    let env = Env::new().await;
    let path = env.backup().await;
    let source = env.pick(&path);
    let id = env.prepared(&path).await;
    let denied = CoreError::PermissionDenied { resource: "backup" };
    for actor in [Actor::mcp(), Actor::widget()] {
        assert_eq!(env.svc.begin_pick(actor).unwrap_err(), denied);
        let prepare = env.svc.prepare(actor, source.clone(), |_| {}).await;
        assert_eq!(prepare.unwrap_err(), denied);
        assert_eq!(env.svc.commit(actor, &id).await, Err(denied));
        assert_eq!(env.svc.cancel(actor).await, Err(denied));
    }
    env.commit(&id).await.unwrap();
}

// ---- Counters ----

#[tokio::test]
async fn a_counter_ends_at_the_highest_of_the_file_the_live_and_the_restored_value() {
    for (file, live, restored) in [(9, 5, 2), (4, 7, 2), (1, 2, 8), (0, 0, 0)] {
        let env = Env::new().await;
        env.exec(&set_counter(restored)).await;
        let path = env.backup().await;
        env.exec(&set_counter(live)).await;
        let marks = HighWaterMarks::new(env.fx.dir.clone());
        let now = env.clock.now();
        marks.raise(&[(COUNTER, file), ("other", 3)], now).unwrap();
        let id = env.prepared(&path).await;
        env.commit(&id).await.unwrap();
        let highest = file.max(live).max(restored);
        assert_eq!(counter(&mut env.live_conn().await).await, highest);
        // The file learns the live value: it matters when the live database is gone.
        let expected = BTreeMap::from([(COUNTER.to_owned(), file.max(live)), ("other".into(), 3)]);
        assert_eq!(marks.read(now).unwrap(), expected);
    }
}

// ---- Numbering (#69) ----

/// The next matter reference of the database at `dir`, through the real `allocate`.
async fn allocate_matter(env: &Env) -> String {
    let db = Db::open(DbConfig::new(
        env.fx.dir.clone(),
        OpenRole::Client {
            expected_version: LATEST,
        },
    ))
    .await
    .unwrap();
    let ctx = Ctx::new(Arc::new(db), Arc::new(env.clock.clone()), APP);
    let reference = ctx
        .write(|tx| {
            Box::pin(async move {
                let input = AllocateCtx {
                    local_date: "2026-06-15".parse().unwrap(),
                    practice_area_id: None,
                    client_short_code: None,
                };
                let reference = allocate(tx, NumberingTarget::Matter, &input).await?;
                tx.record(Change::create("matter", Id::new(), serde_json::json!({})))
                    .await?;
                Ok(reference)
            })
        })
        .await
        .unwrap();
    ctx.db().close().await;
    reference
}

async fn change_scheme(env: &Env, pattern: &str, reset: NumberingReset) {
    let db = Db::open(DbConfig::new(
        env.fx.dir.clone(),
        OpenRole::Client {
            expected_version: LATEST,
        },
    ))
    .await
    .unwrap();
    let ctx = Ctx::new(Arc::new(db), Arc::new(env.clock.clone()), APP);
    NumberingService::new(ctx.clone())
        .update(&NumberingUpdate {
            target: NumberingTarget::Matter,
            pattern: pattern.to_owned(),
            reset,
            scope: NumberingScope::Global,
        })
        .await
        .unwrap();
    ctx.db().close().await;
}

async fn numbering_env() -> Env {
    let mut registry = RestoreRegistry::default();
    registry.register_hook(Arc::new(NumberingCounters));
    let env = Env::with(registry, Arc::new(AlwaysLocal)).await;
    env.hook.quiet.store(true, Ordering::SeqCst);
    env
}

#[tokio::test]
async fn no_number_comes_back_after_a_restore() {
    let env = numbering_env().await;
    for n in 1..=3 {
        assert_eq!(allocate_matter(&env).await, format!("2026-000{n}"));
    }
    let path = env.backup().await;
    assert_eq!(allocate_matter(&env).await, "2026-0004");
    // A family that the backup does not have.
    change_scheme(&env, "{YYYY}{MM}-{SEQ:3}", NumberingReset::Monthly).await;
    assert_eq!(allocate_matter(&env).await, "202606-001");
    assert_eq!(allocate_matter(&env).await, "202606-002");

    let id = env.prepared(&path).await;
    env.commit(&id).await.unwrap();

    // The scheme of the backup is active again, and its count is the live one.
    assert_eq!(allocate_matter(&env).await, "2026-0005");
    change_scheme(&env, "{YYYY}{MM}-{SEQ:3}", NumberingReset::Monthly).await;
    assert_eq!(allocate_matter(&env).await, "202606-003");

    let marks = HighWaterMarks::new(env.fx.dir.clone());
    let marks = marks.read(env.clock.now()).unwrap();
    assert_eq!(marks["numbering:matter:yearly:global:2026:"], 5);
    assert_eq!(marks["numbering:matter:monthly:global:2026-06:"], 3);
}

#[tokio::test]
async fn a_damaged_live_counter_does_not_stop_the_restore() {
    for damage in [
        "UPDATE numbering_counter SET next_value = 5000000000",
        "DROP TABLE numbering_counter; DROP TABLE numbering_scheme",
    ] {
        let env = numbering_env().await;
        assert_eq!(allocate_matter(&env).await, "2026-0001");
        let path = env.backup().await;
        let marks = HighWaterMarks::new(env.fx.dir.clone());
        let key = "numbering:matter:yearly:global:2026:";
        marks.raise(&[(key, 40)], env.clock.now()).unwrap();
        env.exec(damage).await;
        let id = env.prepared(&path).await;
        env.commit(&id).await.unwrap();
        assert_eq!(allocate_matter(&env).await, "2026-0040", "{damage}");
    }
}

/// A commit whose copy fails has already committed the prepared copy: the hook runs again on it.
#[tokio::test]
async fn the_numbering_hook_stands_a_second_run() {
    let live_env = numbering_env().await;
    let prepared_env = numbering_env().await;
    change_scheme(&live_env, "N{SEQ:3}", NumberingReset::Never).await;
    assert_eq!(allocate_matter(&live_env).await, "N001");
    let mut live = live_env.live_conn().await;
    let mut prepared = prepared_env.live_conn().await;
    let mut untouched = content(&prepared_env.live()).await;
    untouched.remove("numbering_scheme");
    untouched.remove("numbering_counter");
    let mut first = None;
    for _ in 0..2 {
        NumberingCounters
            .before_copy(&mut live, &mut prepared)
            .await
            .unwrap();
        let marks: BTreeMap<String, i64> = NumberingCounters
            .live_counters(&mut live)
            .await
            .unwrap()
            .into_iter()
            .collect();
        NumberingCounters
            .raise_counters(&mut prepared, &marks)
            .await
            .unwrap();
        let mut now = content(&prepared_env.live()).await;
        let now = (
            now.remove("numbering_scheme").unwrap(),
            now.remove("numbering_counter").unwrap(),
        );
        assert_eq!((now.0.0, now.1.0), (2, 1));
        // The hook writes the two numbering tables only.
        let mut rest = content(&prepared_env.live()).await;
        rest.remove("numbering_scheme");
        rest.remove("numbering_counter");
        assert_eq!(rest, untouched);
        if let Some(first) = &first {
            assert_eq!(&now, first);
        }
        first = Some(now);
    }
}

// ---- Failures, step by step ----

/// An environment with something to lose, and a prepared copy.
async fn ready() -> (Env, String, Content) {
    let env = Env::new().await;
    let path = env.backup_of(LATEST, &people("backup", 7)).await;
    env.exec(&people("live", 3)).await;
    env.exec(&set_counter(4)).await;
    let id = env.prepared(&path).await;
    let before = content(&env.live()).await;
    (env, id, before)
}

/// The commit failed: nothing changed, everything is free, and `repair` is all it takes for the same copy to be restored.
async fn assert_nothing_happened(
    env: &Env,
    id: &str,
    before: &Content,
    result: Result<(), CoreError>,
    expected: CoreError,
    step: &str,
) {
    assert_eq!(result, Err(expected), "{step}");
    assert_eq!(content(&env.live()).await, *before, "{step}");
    assert!(!lock_held(&env.fx.dir), "{step}");
    assert_eq!(env.row().await.0, "idle", "{step}");
    assert_eq!(env.fx.temp_files(), 1, "{step}: the prepared copy only");
    assert!(!env.hook.has_run(Step::AfterRestore), "{step}");
    let events = env.take_events();
    if !events.is_empty() {
        assert_eq!(events, FAILED_UNDER_LOCK, "{step}");
    }

    *env.hook.fail.lock().unwrap() = None;
    *env.hook.key.lock().unwrap() = None;
    env.commit(id).await.unwrap();
    assert_eq!(env.take_events(), FULL, "{step}");
    let people = "SELECT count(*) FROM person WHERE search_name = 'backup'";
    assert_eq!(number(&env.live(), people).await, 7, "{step}");
    assert_eq!(counter(&mut env.live_conn().await).await, 4, "{step}");
    assert_eq!(env.fx.temp_files(), 0, "{step}");
}

#[tokio::test]
async fn a_refused_key_stops_before_the_lock() {
    let (env, id, before) = ready().await;
    env.fx.keys.set_failure(Some(KeyStoreError::AccessDenied));
    let result = env.commit(&id).await;
    assert!(env.take_events().is_empty());
    env.fx.keys.set_failure(None);
    assert_nothing_happened(&env, &id, &before, result, NO_KEY, "key").await;
}

#[tokio::test]
async fn a_running_export_stops_before_the_lock() {
    let (env, id, before) = ready().await;
    *env.host.refuse.lock().unwrap() = Some(EXPORTING);
    let result = env.commit(&id).await;
    assert!(env.take_events().is_empty());
    *env.host.refuse.lock().unwrap() = None;
    assert_nothing_happened(&env, &id, &before, result, EXPORTING, "export").await;
}

#[tokio::test]
async fn a_held_lock_stops_the_commit() {
    let (env, id, before) = ready().await;
    let db = harvey_db::Db::open(config(&env.fx.dir)).await.unwrap();
    let clock = Arc::new(env.clock.clone());
    let guard = MaintenanceGuard::acquire(&db, MaintenanceOp::Migration, clock)
        .await
        .unwrap();
    let result = env.commit(&id).await;
    guard.finish().await.unwrap();
    db.close().await;
    // The export and the feed go on; no window heard of a maintenance.
    assert_eq!(env.take_events(), [Event::Paused, Event::Resumed]);
    let expected = CoreError::Maintenance;
    assert_nothing_happened(&env, &id, &before, result, expected, "lock").await;
}

#[tokio::test]
async fn no_safety_copy_no_restore() {
    let (env, id, before) = ready().await;
    fs::write(env.fx.dir.snapshots_dir(), "x").unwrap();
    let result = env.commit(&id).await;
    fs::remove_file(env.fx.dir.snapshots_dir()).unwrap();
    assert!(env.hook.ran.lock().unwrap().is_empty());
    assert_nothing_happened(&env, &id, &before, result, SAFETY, "safety copy").await;
}

#[tokio::test]
async fn a_hook_that_fails_stops_the_commit() {
    for how in [How::Error, How::Panic] {
        for step in [Step::BeforeCopy, Step::LiveCounters, Step::RaiseCounters] {
            let (env, id, before) = ready().await;
            *env.hook.fail.lock().unwrap() = Some((step, how));
            let result = env.commit(&id).await;
            // A failed try leaves its safety copy.
            assert_eq!(env.safety_copies().len(), 1);
            let expected = match how {
                How::Error => FAILED,
                _ => CoreError::Internal,
            };
            let name = format!("{step:?} {how:?}");
            assert_nothing_happened(&env, &id, &before, result, expected, &name).await;
            assert_eq!(env.safety_copies().len(), 2);
        }
    }
}

#[tokio::test]
async fn marks_that_cannot_be_saved_stop_the_commit() {
    // A directory where the file should be.
    let (env, id, before) = ready().await;
    fs::create_dir(env.fx.dir.high_water_mark()).unwrap();
    let result = env.commit(&id).await;
    fs::remove_dir(env.fx.dir.high_water_mark()).unwrap();
    assert!(!env.hook.has_run(Step::RaiseCounters));
    assert_nothing_happened(&env, &id, &before, result, CoreError::Storage, "marks").await;

    let (env, id, before) = ready().await;
    *env.hook.key.lock().unwrap() = Some("Jeanne Dupont");
    let result = env.commit(&id).await;
    assert_nothing_happened(&env, &id, &before, result, CoreError::Internal, "key").await;
}

/// Takes the write lock of the live database from a synchronous callback.
fn lock_writer(path: &Path) -> SqliteConnection {
    block_in_place(|| {
        Handle::current().block_on(async {
            let mut writer = conn(path).await;
            writer.execute("BEGIN IMMEDIATE").await.unwrap();
            writer
        })
    })
}

type Writer = Arc<Mutex<Option<SqliteConnection>>>;

fn release(writer: &Writer) {
    let writer = writer.lock().unwrap().take();
    if let Some(writer) = writer {
        block_in_place(|| Handle::current().block_on(writer.close())).unwrap();
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_copy_that_fails_leaves_the_live_database_unchanged() {
    let (env, id, before) = ready().await;
    let writer = Writer::default();
    let (path, slot) = (env.live(), Arc::clone(&writer));
    let armed = Arc::clone(&env.clock.armed);
    *env.hook.action.lock().unwrap() = Some(Box::new(move || {
        // The first commit only.
        if !armed.swap(true, Ordering::SeqCst) {
            *slot.lock().unwrap() = Some(lock_writer(&path));
        }
    }));
    // The copy gives up; then `finish`, which asks for the time first, finds the database free.
    let slot = Arc::clone(&writer);
    *env.clock.act.lock().unwrap() = Some(Box::new(move || release(&slot)));
    let result = env.commit(&id).await;
    assert!(env.hook.has_run(Step::RaiseCounters));
    assert_nothing_happened(&env, &id, &before, result, CoreError::Storage, "copy").await;
}

/// `finish` finds the live database locked by a writer, `held` times it is asked for the time (once by `finish`, once by
/// `recover`).
fn busy_at_the_end(env: &Env, held: u32) -> Writer {
    let writer = Writer::default();
    let (path, slot) = (env.live(), Arc::clone(&writer));
    let mut calls = 0;
    *env.clock.act.lock().unwrap() = Some(Box::new(move || {
        calls += 1;
        if calls == 1 {
            *slot.lock().unwrap() = Some(lock_writer(&path));
        } else if calls > held {
            release(&slot);
        }
    }));
    let armed = Arc::clone(&env.clock.armed);
    *env.hook.action.lock().unwrap() = Some(Box::new(move || armed.store(true, Ordering::SeqCst)));
    writer
}

#[tokio::test(flavor = "multi_thread")]
async fn a_maintenance_that_does_not_finish_is_recovered_at_once() {
    for fails in [false, true] {
        let (env, id, before) = ready().await;
        busy_at_the_end(&env, 1);
        if fails {
            *env.hook.fail.lock().unwrap() = Some((Step::RaiseCounters, How::Error));
        }
        let result = env.commit(&id).await;
        env.clock.armed.store(false, Ordering::SeqCst);
        *env.hook.action.lock().unwrap() = None;
        if fails {
            assert_nothing_happened(&env, &id, &before, result, FAILED, "finish").await;
        } else {
            assert_eq!(result, Ok(()));
            assert_eq!(env.take_events(), FULL);
            assert_eq!(env.row().await, ("idle".into(), 1));
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_maintenance_that_cannot_end_is_left_to_the_next_start() {
    for fails in [false, true] {
        let (env, id, before) = ready().await;
        let writer = busy_at_the_end(&env, u32::MAX);
        if fails {
            *env.hook.fail.lock().unwrap() = Some((Step::RaiseCounters, How::Error));
        }
        let result = env.commit(&id).await;
        env.clock.armed.store(false, Ordering::SeqCst);
        // Restored or not, that is the answer; but the app still refuses everything, so the windows only hear that Harvey must restart.
        assert_eq!(result, if fails { Err(FAILED) } else { Ok(()) });
        let events = env.take_events();
        assert_eq!(events[..3], FULL[..3]);
        assert_eq!(events[3..], [Event::RestartRequired, Event::Resumed]);
        assert!(!lock_held(&env.fx.dir));
        release(&writer);
        assert_eq!(env.row().await, ("restoring".into(), 0));
        assert!(!env.hook.has_run(Step::AfterRestore));
        assert_eq!(
            env.prepare(&env.live()).await.unwrap_err(),
            CoreError::Maintenance
        );

        let found = start(&env.fx.dir).await;
        assert_eq!(found, Recovery::Recovered(MaintenanceOp::Restore));
        assert_eq!(env.row().await, ("idle".into(), 1));
        assert_eq!(content(&env.live()).await == before, fails);
    }
}

#[tokio::test]
async fn a_live_database_that_is_gone_is_not_created_again() {
    let (env, id, _) = ready().await;
    fs::remove_file(env.live()).unwrap();
    for file in ["harvey.sqlite-wal", "harvey.sqlite-shm"] {
        let _ = fs::remove_file(env.fx.dir.dir().join(file));
    }
    env.commit(&id).await.unwrap_err();
    assert!(!env.live().exists());
    assert!(env.take_events().is_empty());
}

// ---- After the restore ----

/// A hook that only has a name.
struct Bare;

impl RestoreHook for Bare {
    fn name(&self) -> &'static str {
        "bare"
    }
}

#[tokio::test]
async fn a_hook_does_nothing_by_default() {
    let mut registry = RestoreRegistry::default();
    registry.register_hook(Arc::new(Bare));
    let env = Env::with(registry, Arc::new(AlwaysLocal)).await;
    env.hook.quiet.store(true, Ordering::SeqCst);
    env.exec(&people("old", 1)).await;
    let path = env.backup().await;
    let before = content(&env.live()).await;
    let id = env.prepared(&path).await;
    env.commit(&id).await.unwrap();
    assert_eq!(content(&env.live()).await, before);
}

#[tokio::test]
async fn a_hook_after_the_restore_changes_nothing_and_keeps_nobody_waiting() {
    for how in [None, Some(How::Error), Some(How::Panic), Some(How::Hang)] {
        let env = Env::new().await;
        let path = env.backup().await;
        let id = env.prepared(&path).await;
        *env.hook.fail.lock().unwrap() = how.map(|how| (Step::AfterRestore, how));
        env.commit(&id).await.unwrap();
        assert_eq!(env.take_events(), FULL, "{how:?}");
        while !env.hook.has_run(Step::AfterRestore) {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        // Even while it hangs.
        env.svc.wait_for_commit().await;
        let id = env.prepared(&path).await;
        env.commit(&id).await.unwrap();
    }
}

#[tokio::test]
async fn a_dropped_service_lets_its_copy_go() {
    let env = Env::new().await;
    let path = env.backup().await;
    env.prepared(&path).await;
    let printed = format!("{:?}", env.svc);
    assert!(printed.contains("prepared: true"), "{printed}");
    let Env { fx, svc, .. } = env;
    drop(svc);
    assert_eq!(fx.temp_files(), 0);
}

#[tokio::test]
async fn an_unreadable_file_is_a_storage_error() {
    let env = Env::new().await;
    let path = env.backup().await;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
    // Root (some containers) reads it all the same.
    if fs::File::open(&path).is_err_and(|e| e.kind() == ErrorKind::PermissionDenied) {
        assert_eq!(env.prepare(&path).await.unwrap_err(), CoreError::Storage);
    }
}
