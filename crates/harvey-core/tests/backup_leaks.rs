//! NFR-02: no key and no path in any `Debug`, error or log of `BackupService`. One test, alone in its process: it
//! captures the logs of every thread.

mod backup_common;

use std::io::Cursor;
use std::sync::{Arc, Mutex};

use backup_common::{APP, Fixture, Logs, REFUSALS, assert_none_printed};
use harvey_backup::BackupLog;
use harvey_core::backup::{BackupKey, FakePlatform, KeyStore, PreMigrationCopy, SecretText};
use harvey_core::migrate::MigrationHooks;
use harvey_core::settings::BACKUP_FOLDER;
use harvey_core::{Actor, Clock, CoreError, Ctx};
use harvey_db::LATEST_SCHEMA_VERSION;
use jiff::SignedDuration;
use serde_json::json;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection};

/// What [`BackupRunner`](harvey_core::backup::BackupRunner) and its answers print, working and failing.
async fn backups_to_a_folder(fx: &Fixture, ctx: &Ctx) -> Vec<String> {
    let events = Arc::new(Mutex::new(Vec::new()));
    let runner = fx.runner(Arc::new(FakePlatform::new()), {
        let events = Arc::clone(&events);
        move |outcome| events.lock().unwrap().push(outcome)
    });
    let folder = fx.folder("Dossier secret");
    let mut printed = vec![format!("{runner:?}")];
    runner.choose_folder(APP, &folder).await.unwrap();
    for step in 0..3 {
        match step {
            0 => {}
            1 => std::fs::write(
                folder.join("Harvey-20250101-000000.harvey-backup"),
                "foreign",
            )
            .unwrap(),
            _ => std::fs::remove_dir_all(&folder).unwrap(),
        }
        printed.push(format!(
            "{:?} {:?} {:?} {:?}",
            runner.back_up_now(ctx).await,
            runner.back_up_on_quit(ctx).await,
            runner.status(ctx).await,
            runner.list(APP).await,
        ));
    }
    let refused = runner.choose_folder(APP, folder).await.unwrap_err();
    let inside = runner.choose_folder(APP, fx.dir.tmp_dir()).await;
    printed.push(format!("{refused} {refused:?} {inside:?}"));
    let setting = fx.settings.get(ctx, BACKUP_FOLDER).await;
    printed.push(format!("{setting:?} {:?}", events.lock().unwrap()));
    assert_eq!(events.lock().unwrap().len(), 6);
    printed
}

/// What a pruning prints.
async fn pruned_backups(fx: &Fixture, ctx: &Ctx) -> String {
    let runner = fx.runner(Arc::new(FakePlatform::new()), |_| {});
    let folder = fx.folder("Dossier ancien");
    runner.choose_folder(APP, &folder).await.unwrap();
    // The first one is deleted after the third: neither recent, nor the last of its day or month.
    for hours in [0, 49, 49] {
        fx.clock.advance(SignedDuration::from_hours(hours));
        runner.back_up_now(ctx).await.unwrap();
        runner.back_up_now(ctx).await.unwrap();
    }
    format!("{:?}", runner.list(APP).await)
}

/// What the local copies without a folder print, working and failing.
async fn local_copies(fx: &Fixture, ctx: &Ctx) -> String {
    let runner = fx.runner(Arc::new(FakePlatform::new()), |_| {});
    let mut printed = String::new();
    let snapshots = fx.dir.snapshots_dir();
    let mut repair = None;
    for step in 0..4 {
        match step {
            0 => {}
            1 => {
                // A change, or there is nothing to copy. Checkpointed, so that the damage is seen.
                let hours = json!(7);
                fx.settings
                    .update(ctx, "backup.interval_hours", hours)
                    .await
                    .unwrap();
                let options = SqliteConnectOptions::new().filename(fx.dir.database());
                let mut conn = options.connect().await.unwrap();
                let checkpoint = sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)");
                checkpoint.execute(&mut conn).await.unwrap();
                conn.close().await.unwrap();
                repair = Some(fx.damage());
            }
            2 => {
                repair.take().unwrap()();
                std::fs::remove_dir_all(&snapshots).unwrap();
                std::fs::write(&snapshots, "").unwrap();
            }
            _ => fx.keys.set_failure(Some(REFUSALS[0])),
        }
        fx.clock.advance(SignedDuration::from_hours(5));
        printed += &format!(
            "{:?} {:?} {:?}",
            runner.run_due(ctx).await,
            runner.back_up_on_quit(ctx).await,
            runner.status(ctx).await,
        );
    }
    fx.keys.set_failure(None);
    std::fs::remove_file(&snapshots).unwrap();
    assert!(
        std::fs::read_to_string(fx.dir.backup_log())
            .unwrap()
            .contains("doubtful_copies")
    );
    printed + &format!("{:?}", BackupLog::load(&fx.dir, fx.clock.now()))
}

/// What the copy before a migration prints, working and failing.
async fn pre_migration_copies(fx: &Fixture) -> String {
    let db = fx.migrated(1).await;
    let hook = PreMigrationCopy::new(fx.svc.clone());
    let mut printed = format!("{hook:?}");
    let snapshots = fx.dir.snapshots_dir();
    let key = fx.svc.ensure_key(APP).await.unwrap().id();
    for step in 0..4 {
        match step {
            0 => {}
            // Another key is used.
            1 => fx.keys.delete(&key).unwrap(),
            2 => {
                std::fs::remove_dir_all(&snapshots).unwrap();
                std::fs::write(&snapshots, "").unwrap();
            }
            _ => fx.keys.set_failure(Some(REFUSALS[0])),
        }
        let kept = hook.pre_migration_snapshot(&db, 1, 2).await;
        assert_eq!(kept.is_ok(), step < 2);
        printed += &format!("{kept:?}");
    }
    db.close().await;
    printed
}

#[tokio::test]
async fn nothing_secret_is_printed() {
    let logs = Logs::capture();

    let fx = Fixture::new();
    let svc = &fx.svc;
    let db = fx.migrated(LATEST_SCHEMA_VERSION).await;
    let mut printed = vec![format!("{svc:?} {db:?}")];
    let mut errors: Vec<CoreError> = Vec::new();

    // Every call, working.
    let shown = svc.recovery_key_text(APP).await.unwrap();
    let file = svc.recovery_key_file(APP).await.unwrap();
    let key = svc.ensure_key(APP).await.unwrap();
    let backup = svc.snapshot_encrypted(APP, &db).await.unwrap();
    let bytes = std::fs::read(backup.path()).unwrap();
    let open = |bytes: &[u8], key| svc.open_backup(APP, Cursor::new(bytes.to_vec()), key);
    let opened = open(&bytes, None).await.unwrap();
    let identity = key.to_identity();
    let parsed = svc.parse_recovery_key(APP, identity.expose()).unwrap();
    let imported = svc.import_recovery_key(APP, identity.clone()).await;
    printed.push(format!(
        "{shown:?} {file:?} {key:?} {backup:?} {opened:?} {parsed:?} {imported:?}"
    ));

    // Every kind of failure that a caller can cause.
    let typo = &identity.expose()[..73];
    errors.push(svc.recovery_key_text(APP).await.unwrap_err());
    errors.push(svc.parse_recovery_key(APP, typo).unwrap_err());
    errors.push(
        svc.import_recovery_key(APP, SecretText::from(typo.to_owned()))
            .await
            .unwrap_err(),
    );
    errors.push(svc.ensure_key(Actor::mcp()).await.unwrap_err());
    errors.push(open(&bytes[..900], None).await.unwrap_err());
    let other = BackupKey::generate();
    errors.push(open(&bytes, Some(other)).await.unwrap_err());
    for failure in REFUSALS {
        fx.keys.set_failure(Some(failure));
        errors.push(svc.ensure_key(APP).await.unwrap_err());
        errors.push(svc.snapshot_encrypted(APP, &db).await.unwrap_err());
        errors.push(open(&bytes, None).await.unwrap_err());
    }
    fx.keys.set_failure(None);
    fx.keys.set_invalid(&key.id());
    errors.push(svc.ensure_key(APP).await.unwrap_err());
    svc.import_recovery_key(APP, identity.clone())
        .await
        .unwrap();
    drop((backup, opened));
    let ctx = Ctx::new(Arc::new(db), Arc::new(fx.clock.clone()), APP);
    printed.push(format!("{ctx:?}"));
    // First: a folder that is set stays set.
    printed.push(local_copies(&fx, &ctx).await);
    printed.extend(backups_to_a_folder(&fx, &ctx).await);
    printed.push(pruned_backups(&fx, &ctx).await);
    ctx.db().close().await;
    // No temp file can be made any more, then no database either.
    std::fs::remove_dir_all(fx.dir.tmp_dir()).unwrap();
    std::fs::write(fx.dir.tmp_dir(), "").unwrap();
    errors.push(svc.clean_temp_files(APP).await.unwrap_err());
    errors.push(svc.snapshot_encrypted(APP, ctx.db()).await.unwrap_err());
    std::fs::remove_file(fx.dir.tmp_dir()).unwrap();
    std::fs::remove_file(fx.dir.database()).unwrap();
    errors.push(svc.snapshot_encrypted(APP, ctx.db()).await.unwrap_err());
    let older = Fixture::new();
    printed.push(pre_migration_copies(&older).await);
    printed.extend(errors.iter().map(|e| format!("{e} {e:?}")));

    let logs = logs.text();
    assert!(logs.contains("backup key unavailable"));
    assert!(logs.contains("backup i/o error"));
    assert!(logs.contains("backup attempt finished"));
    assert!(logs.contains("old backups pruned deleted=1"));
    assert!(logs.contains("local copy kept deleted=0"));
    assert!(logs.contains("live database damaged; a local copy was made"));
    assert!(logs.contains("local copy not kept error="));
    assert!(logs.contains("local copy not made reason="));
    assert!(logs.contains("pre-migration copy kept"));
    assert!(logs.contains("the pre-migration copy uses another one"));
    assert!(logs.contains("pre-migration copy failed"));
    printed.push(logs);

    let secret = &identity.expose()["AGE-SECRET-KEY-1".len()..];
    let root = fx.root.path().file_name().unwrap().to_str().unwrap();
    let older_root = older.root.path().file_name().unwrap().to_str().unwrap();
    let forbidden = [
        "AGE-SECRET",
        &secret[..12],
        &secret[40..],
        shown.expose().lines().nth(1).unwrap(),
        root,
        older_root,
        ".tmp",
        "harvey.sqlite",
        "Dossier",
        ".harvey-backup",
        ".partial",
    ];
    assert_none_printed(&printed, &forbidden);
}
