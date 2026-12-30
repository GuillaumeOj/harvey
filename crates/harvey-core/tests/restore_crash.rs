//! A commit whose process dies (#65): before the copy nothing changed, after it the restored content is complete; either
//! way the next start makes the database answer again.

mod backup_common;
mod restore_common;

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use std::sync::atomic::Ordering;

use backup_common::Fixture;
use harvey_core::backup::restore::{AlwaysLocal, RestoreRegistry};
use harvey_db::{HighWaterMarks, MaintenanceOp, Recovery};
use restore_common::*;

const ROOT: &str = "HARVEY_CORE_TEST_RESTORE_ROOT";
const WHEN: &str = "HARVEY_CORE_TEST_RESTORE_WHEN";
/// The child's exit code. libtest exits with 101 when a test fails.
const DIED: i32 = 40;

/// Dies at once: no `finish`, no `Drop`.
fn die() {
    std::process::exit(DIED);
}

#[tokio::test]
#[ignore = "run by the tests below, in a child process"]
async fn child_commits_and_dies() {
    let Some(root) = std::env::var_os(ROOT).map(PathBuf::from) else {
        return;
    };
    let env = Env::over(
        Fixture::at(&root),
        RestoreRegistry::default(),
        Arc::new(AlwaysLocal),
    );
    let path = env.backup_of(LATEST, &people("backup", 7)).await;
    let id = env.prepared(&path).await;
    if std::env::var(WHEN).unwrap() == "before" {
        // The last thing before the copy.
        *env.hook.action.lock().unwrap() = Some(Box::new(die));
    } else {
        // Nothing asks for the time between the hooks and the end of the copy: the next one is `finish`.
        let armed = Arc::clone(&env.clock.armed);
        *env.hook.action.lock().unwrap() =
            Some(Box::new(move || armed.store(true, Ordering::SeqCst)));
        *env.clock.act.lock().unwrap() = Some(Box::new(die));
    }
    let _ = env.commit(&id).await;
    panic!("still alive");
}

/// Runs the child on `fx`, which has 3 people named `live` and a counter at 4.
async fn killed(when: &str) -> (Fixture, Content) {
    let fx = Fixture::new();
    fx.migrated(LATEST).await.close().await;
    let live = fx.dir.database();
    exec(&live, &people("live", 3)).await;
    exec(&live, &set_counter(4)).await;
    let before = content(&live).await;
    let mut child = Command::new(std::env::current_exe().unwrap());
    child
        .args([
            "--exact",
            "child_commits_and_dies",
            "--ignored",
            "--nocapture",
        ])
        .env(ROOT, fx.root.path())
        .env(WHEN, when);
    let status = tokio::task::spawn_blocking(move || child.status().unwrap())
        .await
        .unwrap();
    assert_eq!(status.code(), Some(DIED));

    // The lock died with its holder; the row did not.
    assert!(!lock_held(&fx.dir));
    assert_eq!(row(&live).await, ("restoring".into(), 0));
    // What the crash left in `tmp/`, plaintext included, goes at the next start.
    assert!(fx.temp_files() > 0);
    fx.svc.clean_temp_files(backup_common::APP).await.unwrap();
    assert_eq!(fx.temp_files(), 0);
    let found = start(&fx.dir).await;
    assert_eq!(found, Recovery::Recovered(MaintenanceOp::Restore));
    assert_eq!(row(&live).await, ("idle".into(), 1));
    (fx, before)
}

fn safety_copies(dir: &Path) -> usize {
    std::fs::read_dir(dir).unwrap().count()
}

#[tokio::test]
async fn killed_before_the_copy_the_live_content_is_unchanged() {
    let (fx, before) = killed("before").await;
    assert_eq!(content(&fx.dir.database()).await, before);
    assert_eq!(safety_copies(&fx.dir.snapshots_dir()), 1);
}

#[tokio::test]
async fn killed_after_the_copy_the_restored_content_is_complete() {
    let (fx, _) = killed("after").await;
    let live = fx.dir.database();
    let people = "SELECT count(*) FROM person WHERE search_name = 'backup'";
    assert_eq!(number(&live, people).await, 7);
    assert_eq!(number(&live, "SELECT count(*) FROM person").await, 7);
    // With its counters: no number and no `change_log` id is given twice.
    assert_eq!(counter(&mut conn(&live).await).await, 4);
    exec(&live, &changes("after", 1)).await;
    let id = "SELECT id FROM change_log WHERE entity = 'after'";
    assert_eq!(number(&live, id).await, 8);
    let marks = HighWaterMarks::new(fx.dir.clone());
    assert_eq!(marks.read(backup_common::T0).unwrap()[COUNTER], 4);
    assert_eq!(safety_copies(&fx.dir.snapshots_dir()), 1);
}
