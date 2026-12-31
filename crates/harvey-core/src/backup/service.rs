//! [`BackupService`]: the backup key, its recovery key, and encrypted backups.

use std::fmt;
use std::io::Read;
use std::sync::Arc;
use std::time::Duration;

use harvey_backup::{
    BackupError, BackupKey, EncryptedBackup, KeyId, KeySource, KeyStore, KeyStoreError, LiveDb,
    SecretText, VerifiedSnapshot,
};
use harvey_db::DataDir;
use tokio::sync::{Mutex, OwnedRwLockReadGuard, OwnedRwLockWriteGuard, RwLock};

use super::error::{IN_PROGRESS, KEY_UNAVAILABLE};
use crate::settings::{BACKUP_KEY_REF, BACKUP_RECOVERY_KEY_SAVED_AT, SettingsService};
use crate::{Actor, Clock, CoreError, Db, UtcInstant};

/// What an actor other than the app is refused.
pub(super) const RESOURCE: &str = "backup";

const ALREADY_SAVED: CoreError = CoreError::Conflict {
    key: "backup.recovery_key_already_saved",
};

const KEY_PRESENT: CoreError = CoreError::Conflict {
    key: "backup.key_present",
};

/// What [`BackupService::import_recovery_key`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyImport {
    /// The imported key.
    pub id: KeyId,
    /// Whether it is now the key of this Mac's new backups. `false`: stored for older files only.
    pub active: bool,
}

/// This Mac's backup key, its recovery key, and encrypted backups (#62). Cloning it shares the same service.
///
/// It holds no [`Db`], so it also works before the migrations. Every call takes the [`Actor`]: anyone but
/// [`Source::App`](crate::Source::App) gets `PermissionDenied { resource: "backup" }`. Keychain calls, encryption and decryption run on
/// Tokio's blocking threads. Needs a Tokio runtime.
///
/// Calls that use or change the active key run one at a time, and to their end even when the caller drops the future:
/// a key is never stored without being made active because a window was closed.
#[derive(Clone)]
pub struct BackupService(Arc<Inner>);

struct Inner {
    data_dir: DataDir,
    keys: Arc<dyn KeyStore>,
    settings: Arc<SettingsService>,
    clock: Arc<dyn Clock>,
    app_version: String,
    /// Held while the active key is read, chosen or changed.
    active_key: Mutex<()>,
    /// Shared by what reads the live database for a backup, exclusive for a restore's commit, which replaces its content.
    live_db: Arc<RwLock<()>>,
    /// Each other reference is a restore that still needs its backup file.
    file_in_use: Arc<()>,
}

/// No path.
impl fmt::Debug for BackupService {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BackupService")
            .field("app_version", &self.0.app_version)
            .finish_non_exhaustive()
    }
}

impl BackupService {
    /// `data_dir` is where the temp files go. `settings` must be the app's only [`SettingsService`]: it caches
    /// `local.json`, so a second one would write over its changes. `app_version` goes into the manifests.
    #[must_use]
    pub fn new(
        data_dir: DataDir,
        keys: Arc<dyn KeyStore>,
        settings: Arc<SettingsService>,
        clock: Arc<dyn Clock>,
        app_version: impl Into<String>,
    ) -> Self {
        Self(Arc::new(Inner {
            data_dir,
            keys,
            settings,
            clock,
            app_version: app_version.into(),
            active_key: Mutex::new(()),
            live_db: Arc::default(),
            file_in_use: Arc::default(),
        }))
    }

    /// This Mac's backup key, created on first use. It never replaces a key: when the active one is missing, or when
    /// several are stored and none is active, the user must enter the recovery key
    /// ([`import_recovery_key`](Self::import_recovery_key)).
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource: "backup_key" }`: the key is missing, or the key store refused access; `Storage`:
    /// the settings cannot be read or written.
    pub async fn ensure_key(&self, actor: Actor) -> Result<BackupKey, CoreError> {
        self.exclusive(actor, |inner| async move { inner.ensure_key().await })
            .await
    }

    /// The recovery key to show on screen, grouped in lines. Creates the key if there is none.
    ///
    /// # Errors
    ///
    /// `Conflict { key: "backup.recovery_key_already_saved" }` once the user confirmed that it is saved: it is shown
    /// at setup only. Otherwise as [`ensure_key`](Self::ensure_key).
    pub async fn recovery_key_text(&self, actor: Actor) -> Result<SecretText, CoreError> {
        self.exclusive(actor, |inner| async move {
            // First, so that a refusal never shows a Keychain prompt.
            if inner.saved_at().await?.is_some() {
                return Err(ALREADY_SAVED);
            }
            Ok(inner.ensure_key().await?.recovery_key_display())
        })
        .await
    }

    /// The content of the exported recovery key file (an age identity file). Creates the key if there is none. Always
    /// available, unlike [`recovery_key_text`](Self::recovery_key_text).
    ///
    /// # Errors
    ///
    /// As [`ensure_key`](Self::ensure_key).
    pub async fn recovery_key_file(&self, actor: Actor) -> Result<SecretText, CoreError> {
        let key = self.ensure_key(actor).await?;
        Ok(key.recovery_key_file(self.0.clock.now()))
    }

    /// When the user confirmed that the active key's recovery key is saved; `None` without an active key.
    ///
    /// # Errors
    ///
    /// `Storage` when the settings cannot be read.
    pub async fn recovery_key_saved_at(
        &self,
        actor: Actor,
    ) -> Result<Option<UtcInstant>, CoreError> {
        actor.require_app(RESOURCE)?;
        // Not `exclusive`: a status must not wait behind a Keychain prompt. A key change clears the date before it
        // writes the new id, so the old key's date never shows for the new key.
        self.0.saved_at().await
    }

    /// Records that the user saved the active key's recovery key. A second call keeps the first date.
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource: "backup_key" }` without an active key; `Storage`.
    pub async fn confirm_recovery_key_saved(&self, actor: Actor) -> Result<(), CoreError> {
        self.exclusive(actor, |inner| async move {
            if inner.active_id().await?.is_none() {
                return Err(KEY_UNAVAILABLE);
            }
            inner.mark_saved().await
        })
        .await
    }

    /// Reads a typed or pasted recovery key, to open a backup with it. Nothing is stored.
    ///
    /// # Errors
    ///
    /// `Validation { field: "recovery_key", key: "backup.recovery_key_invalid" }`.
    pub fn parse_recovery_key(&self, actor: Actor, text: &str) -> Result<BackupKey, CoreError> {
        actor.require_app(RESOURCE)?;
        Ok(BackupKey::parse_recovery_key(text)?)
    }

    /// Stores a typed or pasted recovery key, to open the backups it encrypted. It becomes this Mac's backup key only when
    /// there is none to keep: none is active, the user never confirmed that the active one is saved, or it is missing from
    /// the key store or unreadable there. A key that was never saved is one that Harvey made by itself, for a local copy
    /// for example: it stays stored, and still opens its own files.
    ///
    /// Once a key is saved, opening an old file must not change the key of the new backups without a word (ADR-007). A key
    /// made active is marked as saved: the user has just shown that they hold it. The other stored items are left as they
    /// are.
    ///
    /// # Errors
    ///
    /// As [`parse_recovery_key`](Self::parse_recovery_key); `PermissionDenied { resource: "backup_key" }` when the key
    /// store refuses, and nothing changed; `Storage`.
    // By value: the typed text is zeroised as soon as it is read.
    #[allow(clippy::needless_pass_by_value)]
    pub async fn import_recovery_key(
        &self,
        actor: Actor,
        text: SecretText,
    ) -> Result<KeyImport, CoreError> {
        let key = self.parse_recovery_key(actor, text.expose())?;
        drop(text);
        self.exclusive(actor, |inner| async move {
            let id = key.id();
            let active = match inner.active_id().await? {
                // The date first: a key that nobody saved needs no Keychain prompt.
                Some(current) if current != id => {
                    inner.saved_at().await?.is_none() || !inner.is_usable(current).await?
                }
                _ => true,
            };
            inner.with_keys(move |keys| keys.store(&key)).await?;
            if active {
                inner.activate(&id).await?;
                inner.mark_saved().await?;
            }
            Ok(KeyImport { id, active })
        })
        .await
    }

    /// Makes a new active key, not marked as saved, when there is none to use: the key store answers that the active one is
    /// missing or holds no key, or none is active and the store does not have exactly one that can be read. No stored item
    /// is changed or deleted: the older backups still open with theirs, or with their recovery key.
    ///
    /// # Errors
    ///
    /// `Conflict { key: "backup.key_present" }`: this Mac's key can be read; `PermissionDenied { resource: "backup_key" }`:
    /// the key store refused access, is locked or failed, so the key may well be there; `Storage`. Nothing changed.
    pub async fn replace_missing_key(&self, actor: Actor) -> Result<(), CoreError> {
        self.exclusive(
            actor,
            |inner| async move { inner.replace_missing_key().await },
        )
        .await
    }

    /// Makes one encrypted backup of `db`, whatever its schema version, with the active key (created if there is none).
    /// Writers go on meanwhile. The result is a private temp file, deleted on drop. During the commit of a restore, it
    /// waits, then copies the restored database.
    ///
    /// # Errors
    ///
    /// As [`ensure_key`](Self::ensure_key), before anything is copied; `Validation { field: "backup", key }` with
    /// `backup.integrity_failed`, `backup.too_large` or `backup.damaged` (the copy changed on disk while it was
    /// encrypted); `Storage` (a full disk included); another database error.
    pub async fn snapshot_encrypted(
        &self,
        actor: Actor,
        db: &Db,
    ) -> Result<EncryptedBackup, CoreError> {
        let key = self.ensure_key(actor).await?;
        let snapshot = {
            // After the key, which may wait for a Keychain prompt, and not during the encryption, which reads the copy.
            let _reading = self.read_live_db().await;
            harvey_backup::snapshot(db.data_dir(), self.0.clock.as_ref()).await?
        };
        let inner = Arc::clone(&self.0);
        blocking(move || Ok(snapshot.encrypt(&key, &inner.app_version)?)).await
    }

    /// Keeps one encrypted copy of the live database in `snapshots/`, as `<prefix>-YYYYMMDD-HHMMSS.harvey-backup` (local
    /// time): on the drive when this returns, never replacing another one. For the copy made just before the database is
    /// replaced or migrated. `key` is a parameter so that the caller can load it, hence maybe show a Keychain prompt,
    /// before it takes the maintenance lock ([`ensure_key`](Self::ensure_key)); the copy before a migration cannot, since
    /// the runner calls its hook under the lock. The caller already keeps the other backups
    /// away from the database.
    ///
    /// # Errors
    ///
    /// As [`snapshot_encrypted`](Self::snapshot_encrypted), without those of the key.
    pub async fn save_safety_copy(
        &self,
        actor: Actor,
        key: BackupKey,
        prefix: impl Into<String>,
    ) -> Result<LiveDb, CoreError> {
        actor.require_app(RESOURCE)?;
        let prefix = prefix.into();
        let inner = Arc::clone(&self.0);
        let snapshot = harvey_backup::snapshot(&inner.data_dir, inner.clock.as_ref()).await?;
        blocking(move || {
            let backup = snapshot.encrypt(&key, &inner.app_version)?;
            let live_db = backup.live_db();
            backup.save_in_snapshots(&inner.data_dir, &prefix, &inner.clock.time_zone())?;
            Ok(live_db)
        })
        .await
    }

    /// The key of the copy made before a migration, and of nothing else: [`ensure_key`](Self::ensure_key), but a missing
    /// key does not stop the start, since the user could not enter the recovery key before it (decision 18 of #64). The
    /// copy then uses another stored key, or a new one, which does not become the active key.
    ///
    /// # Errors
    ///
    /// `PermissionDenied { resource: "backup_key" }`: the key store refused access or is locked, so the key may well be
    /// there; `Storage`.
    pub(super) async fn pre_migration_key(&self, actor: Actor) -> Result<BackupKey, CoreError> {
        self.exclusive(
            actor,
            |inner| async move { inner.pre_migration_key().await },
        )
        .await
    }

    /// Decrypts and verifies a backup, with `key` (a recovery key) or else with the stored keys. The result is a private
    /// plaintext temp file, deleted on drop; its `integrity_check` and schema version are the caller's to check.
    ///
    /// # Errors
    ///
    /// `Validation { field: "backup", key }` with `backup.wrong_key_or_damaged` or `backup.damaged`; `SchemaMismatch`:
    /// written by a newer Harvey; `PermissionDenied { resource: "backup_key" }`: ask for the recovery key; `Storage`.
    pub async fn open_backup(
        &self,
        actor: Actor,
        reader: impl Read + Send + 'static,
        key: Option<BackupKey>,
    ) -> Result<VerifiedSnapshot, CoreError> {
        actor.require_app(RESOURCE)?;
        let inner = Arc::clone(&self.0);
        blocking(move || {
            let keys = key
                .as_ref()
                .map_or(KeySource::Store(inner.keys.as_ref()), KeySource::Key);
            Ok(harvey_backup::open_backup(&inner.data_dir, reader, keys)?)
        })
        .await
    }

    /// Deletes what a crash left in the temp directory. At startup only, under the app lock: it also deletes files in
    /// use.
    ///
    /// # Errors
    ///
    /// `Storage` when something could not be deleted; the rest is deleted all the same.
    pub async fn clean_temp_files(&self, actor: Actor) -> Result<(), CoreError> {
        actor.require_app(RESOURCE)?;
        let inner = Arc::clone(&self.0);
        blocking(move || Ok(harvey_backup::clean_temp_files(&inner.data_dir)?)).await
    }

    /// Until the guard is dropped, no commit of a restore starts. Waits for the one that runs.
    pub(super) async fn read_live_db(&self) -> OwnedRwLockReadGuard<()> {
        Arc::clone(&self.0.live_db).read_owned().await
    }

    /// [`read_live_db`](Self::read_live_db) without waiting: `Maintenance` when a commit runs or is about to.
    pub(super) fn try_read_live_db(&self) -> Result<OwnedRwLockReadGuard<()>, CoreError> {
        Arc::clone(&self.0.live_db)
            .try_read_owned()
            .map_err(|_| CoreError::Maintenance)
    }

    /// Until the guard is dropped, no backup reads the live database. `Conflict` when one still does after `limit`.
    pub(super) async fn replace_live_db(
        &self,
        limit: Duration,
    ) -> Result<OwnedRwLockWriteGuard<()>, CoreError> {
        let writing = Arc::clone(&self.0.live_db).write_owned();
        tokio::time::timeout(limit, writing)
            .await
            .map_err(|_| IN_PROGRESS)
    }

    /// Until the result is dropped, no old backup is deleted: one of them may be the file that a restore reads.
    pub(super) fn keep_backup_files(&self) -> Arc<()> {
        Arc::clone(&self.0.file_in_use)
    }

    /// Whether a restore holds a [`keep_backup_files`](Self::keep_backup_files).
    pub(super) fn is_backup_file_in_use(&self) -> bool {
        Arc::strong_count(&self.0.file_in_use) > 1
    }

    /// The id of the active key, without asking the key store.
    pub(super) async fn active_key_id(&self) -> Result<Option<KeyId>, CoreError> {
        self.0.active_id().await
    }

    pub(super) fn data_dir(&self) -> &DataDir {
        &self.0.data_dir
    }

    pub(super) fn settings(&self) -> &SettingsService {
        &self.0.settings
    }

    pub(super) fn clock(&self) -> &dyn Clock {
        self.0.clock.as_ref()
    }

    pub(super) fn now(&self) -> UtcInstant {
        self.0.clock.now()
    }

    /// Runs `f` alone, on its own task: it goes on when the caller is dropped.
    async fn exclusive<T, F, Fut>(&self, actor: Actor, f: F) -> Result<T, CoreError>
    where
        T: Send + 'static,
        F: FnOnce(Arc<Inner>) -> Fut + Send + 'static,
        Fut: Future<Output = Result<T, CoreError>> + Send,
    {
        actor.require_app(RESOURCE)?;
        let inner = Arc::clone(&self.0);
        let task = tokio::spawn(async move {
            let _alone = inner.active_key.lock().await;
            f(Arc::clone(&inner)).await
        });
        task.await.unwrap_or_else(|_| Err(task_failed()))
    }
}

/// Everything here runs with `active_key` held, except a `saved_at` or an `active_id` that only reads.
impl Inner {
    async fn ensure_key(&self) -> Result<BackupKey, CoreError> {
        let active = self.active_id().await?;
        let key = self
            .with_keys(move |keys| own_key(keys, active.as_ref()))
            .await?;
        self.activate(&key.id()).await?;
        Ok(key)
    }

    async fn pre_migration_key(&self) -> Result<BackupKey, CoreError> {
        let active = self.active_id().await?;
        let (key, is_own) = self
            .with_keys(move |keys| match own_key(keys, active.as_ref()) {
                Ok(key) => Ok((key, true)),
                Err(KeyStoreError::Missing | KeyStoreError::Invalid) => {
                    tracing::warn!("no usable backup key; the pre-migration copy uses another one");
                    Ok((any_key(keys)?, false))
                }
                Err(e) => Err(e),
            })
            .await?;
        // The key is stored, which is all that the copy needs: the next `ensure_key` adopts it. A `local.json` that cannot be
        // written must not lock the user out.
        if is_own && let Err(error) = self.activate(&key.id()).await {
            tracing::warn!(%error, "backup key of the pre-migration copy not made active");
        }
        Ok(key)
    }

    async fn replace_missing_key(&self) -> Result<(), CoreError> {
        let active = self.active_id().await?;
        let new = self
            .with_keys(move |keys| {
                let own = match active {
                    Some(id) => Some(id),
                    // As `own_key` would choose.
                    None => match keys.list()?.as_slice() {
                        [id] => Some(id.clone()),
                        _ => None,
                    },
                };
                if let Some(id) = own
                    && usable(keys, &id)?.is_some()
                {
                    return Ok(None);
                }
                new_key(keys).map(Some)
            })
            .await?
            .ok_or(KEY_PRESENT)?;
        tracing::info!("missing backup key replaced");
        self.activate(&new.id()).await
    }

    async fn active_id(&self) -> Result<Option<KeyId>, CoreError> {
        let id = self
            .settings
            .device_get(BACKUP_KEY_REF, self.clock.now())
            .await?;
        // An unreadable id is a lost one.
        Ok(id.and_then(|id| {
            id.parse()
                .inspect_err(|_| tracing::warn!("stored backup key id invalid"))
                .ok()
        }))
    }

    /// Whether the key store holds the key `id`. A refusal is an error: the key may well be there.
    async fn is_usable(&self, id: KeyId) -> Result<bool, CoreError> {
        self.with_keys(move |keys| Ok(usable(keys, &id)?.is_some()))
            .await
    }

    async fn activate(&self, id: &KeyId) -> Result<(), CoreError> {
        if self.active_id().await?.as_ref() == Some(id) {
            return Ok(());
        }
        let now = self.clock.now();
        // In this order: a crash in between must not leave the new key marked as saved.
        self.settings
            .device_set(BACKUP_RECOVERY_KEY_SAVED_AT, &None, now)
            .await?;
        self.settings
            .device_set(BACKUP_KEY_REF, &Some(id.to_string()), now)
            .await
    }

    /// A date without an active key belongs to no key.
    async fn saved_at(&self) -> Result<Option<UtcInstant>, CoreError> {
        if self.active_id().await?.is_none() {
            return Ok(None);
        }
        self.settings
            .device_get(BACKUP_RECOVERY_KEY_SAVED_AT, self.clock.now())
            .await
    }

    async fn mark_saved(&self) -> Result<(), CoreError> {
        if self.saved_at().await?.is_some() {
            return Ok(());
        }
        let now = self.clock.now();
        self.settings
            .device_set(BACKUP_RECOVERY_KEY_SAVED_AT, &Some(now), now)
            .await
    }

    /// Runs `f` on a blocking thread: the store may show a system prompt.
    async fn with_keys<T: Send + 'static>(
        &self,
        f: impl FnOnce(&dyn KeyStore) -> Result<T, KeyStoreError> + Send + 'static,
    ) -> Result<T, CoreError> {
        let keys = Arc::clone(&self.keys);
        blocking(move || {
            f(keys.as_ref()).map_err(|e| {
                // The kind and the platform's status code: the caller only learns that the key is unavailable.
                tracing::warn!(error = %e, "backup key unavailable");
                BackupError::from(e).into()
            })
        })
        .await
    }
}

/// This Mac's key: the active one, else the only one stored, else a new one. `Missing` when only the user can tell.
fn own_key(keys: &dyn KeyStore, active: Option<&KeyId>) -> Result<BackupKey, KeyStoreError> {
    if let Some(id) = active {
        return keys.load(id);
    }
    // `local.json` is new, or it was lost.
    match keys.list()?.as_slice() {
        [] => new_key(keys),
        [id] => keys.load(id),
        // Which one is this Mac's? Only the user can tell.
        _ => {
            tracing::warn!("several backup keys are stored and none is active");
            Err(KeyStoreError::Missing)
        }
    }
}

/// The first stored key that can be used, else a new one.
fn any_key(keys: &dyn KeyStore) -> Result<BackupKey, KeyStoreError> {
    for id in &keys.list()? {
        if let Some(key) = usable(keys, id)? {
            return Ok(key);
        }
    }
    new_key(keys)
}

fn new_key(keys: &dyn KeyStore) -> Result<BackupKey, KeyStoreError> {
    let key = BackupKey::generate();
    keys.store(&key)?;
    Ok(key)
}

/// The key `id`, or `None` when the store has none that can be used. A refusal is an error: the key may well be there.
fn usable(keys: &dyn KeyStore, id: &KeyId) -> Result<Option<BackupKey>, KeyStoreError> {
    match keys.load(id) {
        Ok(key) => Ok(Some(key)),
        Err(KeyStoreError::Missing | KeyStoreError::Invalid) => Ok(None),
        Err(e) => Err(e),
    }
}

pub(super) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, CoreError> + Send + 'static,
) -> Result<T, CoreError> {
    tokio::task::spawn_blocking(f)
        .await
        .unwrap_or_else(|_| Err(task_failed()))
}

/// The task panicked (the panic hook logged it), or the runtime is shutting down.
pub(super) fn task_failed() -> CoreError {
    tracing::error!("backup task did not finish");
    CoreError::Internal
}
