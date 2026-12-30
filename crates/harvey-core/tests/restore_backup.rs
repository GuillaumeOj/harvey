//! A restore (#65) beside the backups to the user's folder (#63), over the same service: a listed backup is restored, and
//! no backup reads the live database while a commit replaces it.

mod backup_common;
mod restore_common;

use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use std::{fs, thread};

use backup_common::{APP, Fixture, Platform};
use harvey_core::backup::restore::{
    AlwaysLocal, CloudDownload, RestoreFuture, RestoreRegistry, RestoreSource,
};
use harvey_core::backup::{BackupOutcome, BackupService};
use harvey_core::{Clock, CoreError, Ctx, FakeClock, UtcInstant};
use harvey_db::Db;
use harvey_db::time::{SignedDuration, TimeZone};
use restore_common::*;
use tokio::sync::Semaphore;
use tokio::time::{Instant, timeout};

const NOT_FOUND: CoreError = CoreError::NotFound { entity: "backup" };
const BACKING_UP: CoreError = CoreError::Conflict {
    key: "backup.in_progress",
};
/// Long enough for a step that does not wait to be over.
const A_WHILE: Duration = Duration::from_millis(100);
const WAIT: Duration = Duration::from_secs(30);

type Gate = (Sender<()>, Receiver<()>);

/// Holds a backup back at the start of its copy of the live database: the first question for the time once its temp file
/// is there. A prepared copy is a folder.
#[derive(Debug, Clone)]
struct HoldingClock {
    inner: FakeClock,
    tmp: PathBuf,
    gate: Arc<Mutex<Option<Gate>>>,
}

impl HoldingClock {
    /// The receiver hears when the copy starts, and it goes on once the sender is dropped.
    fn hold_next_copy(&self) -> (Receiver<()>, Sender<()>) {
        let (entered, is_entered) = channel();
        let (open, is_open) = channel();
        *self.gate.lock().unwrap() = Some((entered, is_open));
        (is_entered, open)
    }

    fn is_copying(&self) -> bool {
        fs::read_dir(&self.tmp)
            .is_ok_and(|entries| entries.flatten().any(|entry| entry.path().is_file()))
    }
}

impl Clock for HoldingClock {
    fn now(&self) -> UtcInstant {
        if self.is_copying() {
            // Taken first: the lock must not stay held during the wait.
            let gate = self.gate.lock().unwrap().take();
            if let Some((entered, is_open)) = gate {
                entered.send(()).unwrap();
                let _ = is_open.recv();
            }
        }
        self.inner.now()
    }

    fn time_zone(&self) -> TimeZone {
        self.inner.time_zone()
    }
}

/// A live database with 3 people, a prepared backup with 7, and a backup folder.
struct Both {
    env: Env,
    clock: HoldingClock,
    ctx: Ctx,
    folder: PathBuf,
    id: String,
}

impl Both {
    async fn ready() -> Self {
        let mut fx = Fixture::new();
        fx.migrated(LATEST).await.close().await;
        let clock = HoldingClock {
            inner: fx.clock.clone(),
            tmp: fx.dir.tmp_dir(),
            gate: Arc::default(),
        };
        fx.svc = BackupService::new(
            fx.dir.clone(),
            Arc::clone(&fx.keys) as _,
            Arc::clone(&fx.settings),
            Arc::new(clock.clone()),
            "0.1.0",
        );
        let env = Env::over(fx, RestoreRegistry::default(), Arc::new(AlwaysLocal));
        let path = env.backup_of(LATEST, &people("backup", 7)).await;
        env.exec(&people("live", 3)).await;
        let id = env.prepared(&path).await;
        let db = Db::open(config(&env.fx.dir)).await.unwrap();
        let folder = env.fx.folder("backups");
        env.runner.choose_folder(APP, &folder).await.unwrap();
        Self {
            ctx: Ctx::new(Arc::new(db), Arc::new(env.fx.clock.clone()), APP),
            env,
            clock,
            folder,
            id,
        }
    }

    /// A backup now, on a runtime of its own: a held clock blocks its thread.
    fn back_up_elsewhere(&self) -> thread::JoinHandle<Result<BackupOutcome, CoreError>> {
        let (runner, ctx) = (self.env.runner.clone(), self.ctx.clone());
        thread::spawn(move || {
            let runtime = tokio::runtime::Runtime::new().unwrap();
            runtime.block_on(runner.back_up_now(&ctx))
        })
    }

    async fn quit(&self) -> BackupOutcome {
        let outcome = self.env.runner.back_up_on_quit(&self.ctx).await;
        outcome.unwrap().expect("a folder is set")
    }

    /// The people in the live database.
    async fn live_people(&self) -> i64 {
        number(&self.env.live(), "SELECT count(*) FROM person").await
    }

    /// The people in the only file of the folder.
    async fn saved_people(&self) -> u64 {
        let mut files = fs::read_dir(&self.folder).unwrap();
        let file = fs::File::open(files.next().unwrap().unwrap().path()).unwrap();
        assert!(files.next().is_none());
        let opened = self.env.fx.svc.open_backup(APP, file, None).await.unwrap();
        opened.manifest().record_counts["person"]
    }
}

async fn heard(is_entered: Receiver<()>) {
    tokio::task::spawn_blocking(move || is_entered.recv().unwrap())
        .await
        .unwrap();
}

// ---- Listed backups ----

#[tokio::test]
async fn a_listed_backup_is_restored() {
    let both = Both::ready().await;
    let env = &both.env;
    assert_eq!(
        env.runner.back_up_now(&both.ctx).await,
        Ok(BackupOutcome::Ok)
    );
    env.exec(&people("later", 5)).await;
    let id = env.runner.list(APP).await.unwrap().remove(0).id;
    let source = RestoreSource::Listed { id };
    let preview = env.svc.prepare(APP, source, |_| {}).await.unwrap();
    env.commit(&preview.prepared_id.to_string()).await.unwrap();
    assert_eq!(both.live_people().await, 3);
}

/// A download that says when it starts, and ends with a permit of `done`.
struct SlowCloud {
    started: Semaphore,
    done: Semaphore,
}

impl CloudDownload for SlowCloud {
    fn ensure_local<'a>(
        &'a self,
        _: &'a Path,
        _: &'a (dyn Fn(Option<u8>) + Send + Sync),
    ) -> RestoreFuture<'a, ()> {
        Box::pin(async move {
            self.started.add_permits(1);
            self.done.acquire().await.unwrap().forget();
            Ok(())
        })
    }
}

#[tokio::test]
async fn a_backup_is_not_pruned_while_a_restore_prepares_it() {
    let cloud = Arc::new(SlowCloud {
        started: Semaphore::new(0),
        done: Semaphore::new(0),
    });
    let env = Env::with(RestoreRegistry::default(), Arc::clone(&cloud) as _).await;
    let db = Db::open(config(&env.fx.dir)).await.unwrap();
    let ctx = Ctx::new(Arc::new(db), Arc::new(env.fx.clock.clone()), APP);
    let folder = env.fx.folder("backups");
    env.runner.choose_folder(APP, &folder).await.unwrap();
    env.fx.keep_the_least(&ctx).await;
    // Two of the same evening, then one the day after: the first one is due.
    env.runner.back_up_now(&ctx).await.unwrap();
    let id = env.runner.list(APP).await.unwrap().remove(0).id;
    let first = folder.join(&id);
    env.fx.clock.advance(SignedDuration::from_mins(10));
    env.runner.back_up_now(&ctx).await.unwrap();

    let preparing = tokio::spawn({
        let svc = env.svc.clone();
        async move { svc.prepare(APP, RestoreSource::Listed { id }, |_| {}).await }
    });
    cloud.started.acquire().await.unwrap().forget();
    env.fx.clock.advance(SignedDuration::from_hours(3));
    // The user may as well have picked one of the local copies.
    for day in ["01", "02", "03"] {
        let old = format!("Harvey-202001{day}-000000.harvey-backup");
        fs::write(env.fx.dir.snapshots_dir().join(old), "old").unwrap();
    }
    env.exec(&people("during", 1)).await;
    let outcome = env.runner.back_up_now(&ctx).await;
    assert_eq!(outcome, Ok(BackupOutcome::Ok));
    assert!(first.exists());
    assert_eq!(env.fx.safety_copies().len(), 5);
    cloud.done.add_permits(1);
    preparing.await.unwrap().unwrap();

    // The next one deletes it.
    env.exec(&people("after", 1)).await;
    env.runner.back_up_now(&ctx).await.unwrap();
    assert!(!first.exists());
    assert_eq!(env.fx.safety_copies().len(), 3);
}

#[tokio::test]
async fn only_what_the_list_shows_can_be_restored() {
    let both = Both::ready().await;
    let env = &both.env;
    let prepare = async |id: &str| {
        let source = RestoreSource::Listed { id: id.to_owned() };
        env.svc.prepare(APP, source, |_| {}).await.map(drop)
    };
    env.runner.back_up_now(&both.ctx).await.unwrap();
    let good = env.runner.list(APP).await.unwrap().remove(0).id;
    prepare(&good).await.unwrap();

    // Sound backups, but not where or what the list looks for.
    let copy = |to: PathBuf| fs::copy(both.folder.join(&good), to).map(drop).unwrap();
    let [outside, link, folder] =
        ["01", "02", "03"].map(|day| format!("Harvey-202601{day}-120000.harvey-backup"));
    copy(env.root().join(&outside));
    symlink(env.root().join(&outside), both.folder.join(&link)).unwrap();
    fs::create_dir(both.folder.join(&folder)).unwrap();
    let partial = ".Harvey-0190a5c0-0000-7000-8000-00000000000a.partial";
    copy(both.folder.join(partial));
    copy(both.folder.join("renamed.harvey-backup"));
    let absolute = both.folder.join(&good);
    for id in [
        "",
        "..",
        partial,
        "renamed.harvey-backup",
        absolute.to_str().unwrap(),
        &format!("../{outside}"),
        &format!("./{good}"),
        &outside,
        &link,
        &folder,
        &good.to_lowercase(),
    ] {
        assert_eq!(prepare(id).await, Err(NOT_FOUND), "{id}");
    }

    fs::remove_file(both.folder.join(&good)).unwrap();
    assert_eq!(prepare(&good).await, Err(NOT_FOUND));
    fs::remove_dir_all(&both.folder).unwrap();
    let unreachable = CoreError::Validation {
        field: "folder",
        key: "backup.folder_unreachable",
    };
    assert_eq!(prepare(&good).await, Err(unreachable));
}

// ---- A commit and a backup ----

#[tokio::test]
async fn a_commit_waits_for_the_copy_of_a_backup() {
    let both = Both::ready().await;
    let (is_entered, open) = both.clock.hold_next_copy();
    let backup = both.back_up_elsewhere();
    heard(is_entered).await;

    let mut commit = std::pin::pin!(both.env.commit(&both.id));
    assert!(timeout(A_WHILE, &mut commit).await.is_err());
    // Not under the maintenance lock, and with nothing paused.
    assert!(!lock_held(&both.env.fx.dir));
    assert!(both.env.take_events().is_empty());

    drop(open);
    timeout(WAIT, commit).await.unwrap().unwrap();
    assert_eq!(backup.join().unwrap(), Ok(BackupOutcome::Ok));
    assert_eq!(both.live_people().await, 7);
    assert_eq!(both.saved_people().await, 3);
}

#[tokio::test]
async fn a_commit_gives_up_on_a_copy_that_does_not_end() {
    let both = Both::ready().await;
    let (is_entered, open) = both.clock.hold_next_copy();
    let backup = both.back_up_elsewhere();
    heard(is_entered).await;

    // The 10 s pass as soon as nothing else can run.
    tokio::time::pause();
    let started = Instant::now();
    assert_eq!(both.env.commit(&both.id).await, Err(BACKING_UP));
    assert!(started.elapsed() < Duration::from_secs(11));
    tokio::time::resume();
    assert!(both.env.take_events().is_empty());
    assert_eq!(both.env.row().await, ("idle".to_owned(), 0));
    assert!(both.env.safety_copies().is_empty());
    assert_eq!(both.live_people().await, 3);

    // The same prepared copy, once the backup is over.
    drop(open);
    assert_eq!(backup.join().unwrap(), Ok(BackupOutcome::Ok));
    both.env.commit(&both.id).await.unwrap();
    assert_eq!(both.live_people().await, 7);
}

#[tokio::test]
async fn no_backup_starts_during_a_commit() {
    let both = Both::ready().await;
    let env = &both.env;
    // Holds the commit at its first step, before the maintenance lock.
    env.host.gate.acquire().await.unwrap().forget();
    let commit = tokio::spawn({
        let (svc, id) = (env.svc.clone(), both.id.clone());
        async move { svc.commit(APP, &id).await }
    });
    let due = || env.runner.run_due(&both.ctx);
    let refused = async {
        // Nothing is due yet.
        while due().await == Ok(None) {
            tokio::task::yield_now().await;
        }
    };
    timeout(WAIT, refused).await.unwrap();
    assert!(!lock_held(&env.fx.dir));
    env.fx.clock.advance(SignedDuration::from_secs(30));
    assert_eq!(due().await, Err(CoreError::Maintenance));
    let now = env.runner.back_up_now(&both.ctx).await;
    assert_eq!(now, Err(CoreError::Maintenance));
    assert!(!env.fx.dir.backup_log().exists());

    // One that started before, and gets to its copy now.
    let copy = env.fx.svc.snapshot_encrypted(APP, both.ctx.db());
    let mut copy = std::pin::pin!(copy);
    assert!(timeout(A_WHILE, &mut copy).await.is_err());
    env.host.gate.add_permits(1);
    let copy = timeout(WAIT, copy).await.unwrap().unwrap();
    assert_eq!(copy.manifest().record_counts["person"], 7);
    commit.await.unwrap().unwrap();

    // The launch backup was not used up.
    assert_eq!(due().await, Ok(Some(BackupOutcome::Ok)));
    let log = fs::read_to_string(env.fx.dir.backup_log()).unwrap();
    assert!(log.contains("launch"), "{log}");
    assert_eq!(both.saved_people().await, 7);
    assert_eq!(both.quit().await, BackupOutcome::SkippedNoChange);
}

#[tokio::test]
async fn a_write_that_does_not_end_holds_up_no_restore() {
    let both = Both::ready().await;
    let (is_entered, open) = both.env.platform.hold_next_write();
    let backup = both.back_up_elsewhere();
    heard(is_entered).await;
    let commit = timeout(WAIT, both.env.commit(&both.id));
    commit.await.unwrap().unwrap();
    assert_eq!(both.live_people().await, 7);

    drop(open);
    assert_eq!(backup.join().unwrap(), Ok(BackupOutcome::Ok));
    assert_eq!(both.saved_people().await, 3);
    // It says nothing about the restored database.
    assert_eq!(both.quit().await, BackupOutcome::Ok);
    assert_eq!(both.quit().await, BackupOutcome::SkippedNoChange);
}

#[tokio::test]
async fn a_folder_that_does_not_answer_holds_up_no_restore() {
    let both = Both::ready().await;
    let platform = Arc::new(Platform::default());
    let runner = both.env.fx.runner(Arc::clone(&platform) as _, |_| {});
    let (release, stuck) = channel::<()>();
    *platform.stuck.lock().unwrap() = Some(stuck);
    let backup = tokio::spawn({
        let ctx = both.ctx.clone();
        async move { runner.back_up_now(&ctx).await }
    });
    let copied = async {
        while both.env.fx.safety_copies().is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    };
    timeout(WAIT, copied).await.unwrap();
    // Less than the 10 s of a commit that has to wait.
    let commit = timeout(Duration::from_secs(9), both.env.commit(&both.id));
    commit.await.unwrap().unwrap();
    assert_eq!(both.live_people().await, 7);

    drop(release);
    assert_eq!(backup.await.unwrap(), Ok(BackupOutcome::Ok));
    assert_eq!(both.saved_people().await, 3);
}
