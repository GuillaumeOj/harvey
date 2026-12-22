//! Harvey as a login item (#47): `SMAppService.mainApp` through `harvey-swift-bridge`.
//!
//! [`LoginItems`] is the managed state: it applies [`availability`] and runs every [`LoginItem`] call on a blocking
//! thread, never on the main one. Failures are logged by code only.

use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use harvey_core::settings::{STARTUP_LOGIN_ITEM_DEFAULTED, SettingsService};
use harvey_core::{CoreError, Ctx};
use harvey_swift_bridge::login_item as bridge;
use serde::Serialize;

use crate::commands::BuildChannel;
use crate::error::AppError;

/// `SMAppService.mainApp`'s status, plus `unavailable` when this build cannot be a login item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum LoginItemStatus {
    /// Opens at login.
    Enabled,
    /// Does not open at login.
    NotRegistered,
    /// Registered, waiting for the user in System Settings › Général › Ouverture.
    RequiresApproval,
    /// macOS cannot find the app's login item.
    NotFound,
    /// A dev build, or not installed in `/Applications`.
    Unavailable,
}

impl LoginItemStatus {
    /// Whether the user's choice (`enabled`) is already in place. `RequiresApproval` counts as on: the rest is up to
    /// the user.
    fn satisfies(self, enabled: bool) -> bool {
        match self {
            Self::Enabled | Self::RequiresApproval => enabled,
            Self::NotRegistered => !enabled,
            Self::NotFound | Self::Unavailable => false,
        }
    }
}

impl From<bridge::Status> for LoginItemStatus {
    fn from(status: bridge::Status) -> Self {
        match status {
            bridge::Status::Enabled => Self::Enabled,
            bridge::Status::NotRegistered => Self::NotRegistered,
            bridge::Status::RequiresApproval => Self::RequiresApproval,
            bridge::Status::NotFound => Self::NotFound,
        }
    }
}

/// A refused register or unregister: the `NSError` code, nothing else (its text may name paths).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LoginItemError {
    pub code: isize,
}

impl From<bridge::ErrorCode> for LoginItemError {
    fn from(bridge::ErrorCode(code): bridge::ErrorCode) -> Self {
        Self { code }
    }
}

/// The system's login item. Calls may block: [`LoginItems`] makes them off the main thread.
pub trait LoginItem: fmt::Debug + Send + Sync {
    fn status(&self) -> LoginItemStatus;
    fn register(&self) -> Result<(), LoginItemError>;
    fn unregister(&self) -> Result<(), LoginItemError>;
    /// Opens System Settings › Général › Ouverture.
    fn open_settings(&self);
}

/// The real one, over the bridge (which is itself an in-memory fake off macOS and under `fake-platform`).
#[derive(Debug)]
pub struct BridgeLoginItem;

impl LoginItem for BridgeLoginItem {
    fn status(&self) -> LoginItemStatus {
        bridge::status().into()
    }

    fn register(&self) -> Result<(), LoginItemError> {
        bridge::register().map_err(Into::into)
    }

    fn unregister(&self) -> Result<(), LoginItemError> {
        bridge::unregister().map_err(Into::into)
    }

    fn open_settings(&self) {
        bridge::open_settings();
    }
}

/// Whether this build can be a login item: the production build, installed in `/Applications`. A copy run from
/// elsewhere (a download, a build directory) would register a path that goes away.
pub fn availability(channel: BuildChannel, bundle_path: Option<&Path>) -> bool {
    // `Path::starts_with` compares whole components: `/Applications2` does not match.
    channel == BuildChannel::Release
        && bundle_path
            .and_then(|path| path.strip_prefix("/Applications").ok())
            .is_some_and(|rest| !rest.as_os_str().is_empty())
}

/// The `.app` bundle holding `executable` (`<bundle>.app/Contents/MacOS/<name>`), `None` outside a bundle.
fn bundle_of(executable: &Path) -> Option<&Path> {
    executable
        .ancestors()
        .nth(3)
        .filter(|bundle| bundle.extension().is_some_and(|ext| ext == "app"))
}

/// This process's executable with its symlinks resolved, so a link in `/Applications` to a build elsewhere is not
/// taken for an installed app.
fn current_executable() -> Option<PathBuf> {
    std::env::current_exe().ok()?.canonicalize().ok()
}

/// The login item as the app uses it (managed state). Cheap to clone.
#[derive(Debug, Clone)]
pub struct LoginItems {
    item: Arc<dyn LoginItem>,
    available: bool,
}

impl LoginItems {
    pub fn new(item: Arc<dyn LoginItem>, available: bool) -> Self {
        Self { item, available }
    }

    /// The system's login item, for the running bundle.
    pub fn system(identifier: &str) -> Self {
        let executable = current_executable();
        let available = availability(
            BuildChannel::from_identifier(identifier),
            executable.as_deref().and_then(bundle_of),
        );
        Self::new(Arc::new(BridgeLoginItem), available)
    }

    /// The current status, [`LoginItemStatus::Unavailable`] without asking the system when this build cannot be a
    /// login item.
    ///
    /// # Errors
    ///
    /// `Internal` if the call panicked.
    pub async fn status(&self) -> Result<LoginItemStatus, AppError> {
        if !self.available {
            return Ok(LoginItemStatus::Unavailable);
        }
        self.blocking(|item| item.status()).await
    }

    /// Turns opening at login on or off and returns the status read afterwards. Does nothing when unavailable or
    /// already in the wanted state.
    ///
    /// # Errors
    ///
    /// `LoginItemFailed` when the system refused and the item is not in the wanted state.
    pub async fn set(&self, enabled: bool) -> Result<LoginItemStatus, AppError> {
        if !self.available {
            return Ok(LoginItemStatus::Unavailable);
        }
        self.blocking(move |item| apply(item, enabled)).await?
    }

    /// Opens System Settings › Général › Ouverture.
    ///
    /// # Errors
    ///
    /// `Internal` if the call panicked.
    pub async fn open_settings(&self) -> Result<(), AppError> {
        self.blocking(|item| item.open_settings()).await
    }

    /// Opens Harvey at login by default: registers once per Mac, on the first launch of an available build. A failure
    /// is logged and not retried, and turning it off later is never undone.
    pub async fn register_by_default(&self, settings: &SettingsService, ctx: &Ctx) {
        if !self.available {
            return;
        }
        match claim_default(settings, ctx).await {
            Ok(true) => {
                if let Err(error) = self.set(true).await {
                    tracing::warn!(kind = %error, "Harvey was not registered to open at login");
                }
            }
            Ok(false) => {}
            Err(error) => {
                tracing::warn!(kind = %error, "the login item default could not be recorded");
            }
        }
    }

    /// Runs `call` on a blocking thread.
    async fn blocking<T: Send + 'static>(
        &self,
        call: impl FnOnce(&dyn LoginItem) -> T + Send + 'static,
    ) -> Result<T, AppError> {
        let item = Arc::clone(&self.item);
        tauri::async_runtime::spawn_blocking(move || call(item.as_ref()))
            .await
            .map_err(|_| {
                tracing::error!("a login item call panicked");
                AppError::Internal
            })
    }
}

/// `true` the first time on this Mac. The flag is written before registering: if it cannot be saved nothing is
/// registered, so a later launch does not register again over the user's choice. Known limit: a corrupt `local.json`
/// is moved aside and read as empty, which loses the flag with every other device setting.
async fn claim_default(settings: &SettingsService, ctx: &Ctx) -> Result<bool, CoreError> {
    if settings.get(ctx, STARTUP_LOGIN_ITEM_DEFAULTED).await? {
        return Ok(false);
    }
    settings
        .update_internal(ctx, STARTUP_LOGIN_ITEM_DEFAULTED, true)
        .await?;
    Ok(true)
}

fn apply(item: &dyn LoginItem, enabled: bool) -> Result<LoginItemStatus, AppError> {
    let before = item.status();
    if before.satisfies(enabled) {
        return Ok(before);
    }
    let result = if enabled {
        item.register()
    } else {
        item.unregister()
    };
    let after = item.status();
    match result {
        // `register()` also throws on an item already registered or refused by the user in System Settings, and
        // `unregister()` on one not registered (which macOS may report as not found): the status decides.
        Err(error)
            if !(after.satisfies(enabled) || (!enabled && after == LoginItemStatus::NotFound)) =>
        {
            tracing::warn!(
                code = error.code,
                enabled,
                "SMAppService refused the login item change"
            );
            Err(AppError::LoginItemFailed)
        }
        _ => Ok(after),
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::sync::{Arc, Mutex};
    use std::thread::ThreadId;

    use harvey_core::settings::{
        DeviceStore, MemoryDeviceStore, REGISTRY, STARTUP_LOGIN_ITEM_DEFAULTED, SettingsService,
    };
    use harvey_core::{Actor, CoreError, Ctx, Db, SystemClock, UtcInstant};
    use harvey_db::{DataDir, DbConfig, LATEST_SCHEMA_VERSION, OpenRole};
    use harvey_swift_bridge::login_item as bridge;
    use serde_json::{Map, Value};
    use tempfile::TempDir;

    use super::{
        BridgeLoginItem, LoginItem, LoginItemError, LoginItemStatus, LoginItems, availability,
        bundle_of,
    };
    use crate::commands::BuildChannel;
    use crate::error::AppError;

    /// A scriptable login item: `next` is the status a register or unregister leads to, `error` what it returns.
    #[derive(Debug)]
    struct FakeLoginItem(Mutex<Script>);

    #[derive(Debug)]
    struct Script {
        status: LoginItemStatus,
        next: Option<LoginItemStatus>,
        error: Option<isize>,
        calls: Vec<&'static str>,
        threads: Vec<ThreadId>,
    }

    impl FakeLoginItem {
        fn new(status: LoginItemStatus) -> Arc<Self> {
            Arc::new(Self(Mutex::new(Script {
                status,
                next: None,
                error: None,
                calls: Vec::new(),
                threads: Vec::new(),
            })))
        }

        fn script(
            self: Arc<Self>,
            next: Option<LoginItemStatus>,
            error: Option<isize>,
        ) -> Arc<Self> {
            {
                let mut script = self.0.lock().unwrap();
                script.next = next;
                script.error = error;
            }
            self
        }

        /// The calls made so far, status reads left out.
        fn calls(&self) -> Vec<&'static str> {
            self.0.lock().unwrap().calls.clone()
        }

        fn change(
            &self,
            call: &'static str,
            default: LoginItemStatus,
        ) -> Result<(), LoginItemError> {
            let mut script = self.0.lock().unwrap();
            script.calls.push(call);
            script.threads.push(std::thread::current().id());
            match script.error {
                Some(code) => {
                    script.status = script.next.unwrap_or(script.status);
                    Err(LoginItemError { code })
                }
                None => {
                    script.status = script.next.unwrap_or(default);
                    Ok(())
                }
            }
        }
    }

    impl LoginItem for FakeLoginItem {
        fn status(&self) -> LoginItemStatus {
            let mut script = self.0.lock().unwrap();
            script.threads.push(std::thread::current().id());
            script.status
        }

        fn register(&self) -> Result<(), LoginItemError> {
            self.change("register", LoginItemStatus::Enabled)
        }

        fn unregister(&self) -> Result<(), LoginItemError> {
            self.change("unregister", LoginItemStatus::NotRegistered)
        }

        fn open_settings(&self) {
            let mut script = self.0.lock().unwrap();
            script.calls.push("open_settings");
            script.threads.push(std::thread::current().id());
        }
    }

    fn available(item: &Arc<FakeLoginItem>) -> LoginItems {
        LoginItems::new(Arc::clone(item) as Arc<dyn LoginItem>, true)
    }

    fn unavailable(item: &Arc<FakeLoginItem>) -> LoginItems {
        LoginItems::new(Arc::clone(item) as Arc<dyn LoginItem>, false)
    }

    #[test]
    fn statuses_serialize_snake_case() {
        for (status, wire) in [
            (LoginItemStatus::Enabled, "enabled"),
            (LoginItemStatus::NotRegistered, "not_registered"),
            (LoginItemStatus::RequiresApproval, "requires_approval"),
            (LoginItemStatus::NotFound, "not_found"),
            (LoginItemStatus::Unavailable, "unavailable"),
        ] {
            assert_eq!(serde_json::to_value(status).unwrap(), wire);
        }
    }

    #[test]
    fn bridge_values_map_one_to_one() {
        for (status, expected) in [
            (bridge::Status::Enabled, LoginItemStatus::Enabled),
            (
                bridge::Status::NotRegistered,
                LoginItemStatus::NotRegistered,
            ),
            (
                bridge::Status::RequiresApproval,
                LoginItemStatus::RequiresApproval,
            ),
            (bridge::Status::NotFound, LoginItemStatus::NotFound),
        ] {
            assert_eq!(LoginItemStatus::from(status), expected);
        }
        assert_eq!(
            LoginItemError::from(bridge::ErrorCode(10)),
            LoginItemError { code: 10 }
        );
    }

    /// Read only: a test must never register a real login item. The test binary is not in a bundle.
    #[test]
    fn the_bridge_item_reads_a_status() {
        assert_ne!(BridgeLoginItem.status(), LoginItemStatus::Unavailable);
    }

    #[test]
    fn available_only_for_the_production_build_in_applications() {
        let installed = Some(Path::new("/Applications/Harvey.app"));
        assert!(availability(BuildChannel::Release, installed));
        assert!(availability(
            BuildChannel::Release,
            Some(Path::new("/Applications/Cabinet/Harvey.app"))
        ));
        assert!(!availability(BuildChannel::Dev, installed));
        assert!(!availability(BuildChannel::Release, None));
        for elsewhere in [
            "/Applications",
            "/Applications2/Harvey.app",
            "/Users/someone/Applications/Harvey.app",
            "/Volumes/Harvey/Harvey.app",
            "Applications/Harvey.app",
        ] {
            assert!(
                !availability(BuildChannel::Release, Some(Path::new(elsewhere))),
                "{elsewhere}"
            );
        }
    }

    #[test]
    fn the_bundle_is_the_app_directory_around_the_executable() {
        assert_eq!(
            bundle_of(Path::new("/Applications/Harvey.app/Contents/MacOS/harvey")),
            Some(Path::new("/Applications/Harvey.app"))
        );
        assert_eq!(bundle_of(Path::new("/work/target/debug/harvey-app")), None);
        assert_eq!(bundle_of(Path::new("/harvey")), None);
    }

    #[tokio::test]
    async fn the_running_test_binary_is_unavailable() {
        let items = LoginItems::system("com.harvey");
        assert_eq!(items.status().await, Ok(LoginItemStatus::Unavailable));
    }

    #[tokio::test]
    async fn set_registers_and_unregisters() {
        let item = FakeLoginItem::new(LoginItemStatus::NotRegistered);
        let items = available(&item);
        assert_eq!(items.set(true).await, Ok(LoginItemStatus::Enabled));
        assert_eq!(items.status().await, Ok(LoginItemStatus::Enabled));
        assert_eq!(items.set(false).await, Ok(LoginItemStatus::NotRegistered));
        assert_eq!(item.calls(), ["register", "unregister"]);
    }

    #[tokio::test]
    async fn set_is_idempotent() {
        for (status, enabled) in [
            (LoginItemStatus::Enabled, true),
            (LoginItemStatus::RequiresApproval, true),
            (LoginItemStatus::NotRegistered, false),
        ] {
            let item = FakeLoginItem::new(status);
            assert_eq!(available(&item).set(enabled).await, Ok(status));
            assert!(item.calls().is_empty(), "{status:?}");
        }
    }

    #[tokio::test]
    async fn requires_approval_is_never_an_error() {
        // SMAppService may answer either way: success, or an error with the status already set.
        for error in [None, Some(1)] {
            let item = FakeLoginItem::new(LoginItemStatus::NotRegistered)
                .script(Some(LoginItemStatus::RequiresApproval), error);
            assert_eq!(
                available(&item).set(true).await,
                Ok(LoginItemStatus::RequiresApproval),
                "{error:?}"
            );
        }
    }

    #[tokio::test]
    async fn an_item_waiting_for_approval_can_be_turned_off() {
        let item = FakeLoginItem::new(LoginItemStatus::RequiresApproval);
        assert_eq!(
            available(&item).set(false).await,
            Ok(LoginItemStatus::NotRegistered)
        );
        assert_eq!(item.calls(), ["unregister"]);
    }

    #[tokio::test]
    async fn an_error_with_the_wanted_status_is_a_success() {
        for (before, after, enabled) in [
            (
                LoginItemStatus::NotRegistered,
                LoginItemStatus::Enabled,
                true,
            ),
            (
                LoginItemStatus::Enabled,
                LoginItemStatus::NotRegistered,
                false,
            ),
            (LoginItemStatus::Enabled, LoginItemStatus::NotFound, false),
            (LoginItemStatus::NotFound, LoginItemStatus::NotFound, false),
        ] {
            let item = FakeLoginItem::new(before).script(Some(after), Some(1));
            assert_eq!(
                available(&item).set(enabled).await,
                Ok(after),
                "{before:?} -> {after:?}"
            );
        }
    }

    #[tokio::test]
    async fn a_refusal_is_login_item_failed() {
        for (status, enabled) in [
            (LoginItemStatus::NotRegistered, true),
            (LoginItemStatus::NotFound, true),
            (LoginItemStatus::Enabled, false),
            (LoginItemStatus::RequiresApproval, false),
        ] {
            let item = FakeLoginItem::new(status).script(None, Some(3));
            assert_eq!(
                available(&item).set(enabled).await,
                Err(AppError::LoginItemFailed),
                "{status:?}"
            );
        }
    }

    #[tokio::test]
    async fn an_unavailable_build_never_touches_the_system_item() {
        let item = FakeLoginItem::new(LoginItemStatus::NotRegistered);
        let items = unavailable(&item);
        assert_eq!(items.status().await, Ok(LoginItemStatus::Unavailable));
        assert_eq!(items.set(true).await, Ok(LoginItemStatus::Unavailable));
        assert_eq!(items.set(false).await, Ok(LoginItemStatus::Unavailable));
        let script = item.0.lock().unwrap();
        assert!(script.calls.is_empty() && script.threads.is_empty());
    }

    #[tokio::test]
    async fn every_call_runs_off_the_calling_thread() {
        let item = FakeLoginItem::new(LoginItemStatus::NotRegistered);
        let items = available(&item);
        items.status().await.unwrap();
        items.set(true).await.unwrap();
        items.open_settings().await.unwrap();
        assert_eq!(item.calls(), ["register", "open_settings"]);
        let here = std::thread::current().id();
        assert!(item.0.lock().unwrap().threads.iter().all(|t| *t != here));
    }

    #[tokio::test]
    async fn a_panicking_call_is_internal() {
        #[derive(Debug)]
        struct Panics;
        impl LoginItem for Panics {
            fn status(&self) -> LoginItemStatus {
                panic!("status")
            }
            fn register(&self) -> Result<(), LoginItemError> {
                Ok(())
            }
            fn unregister(&self) -> Result<(), LoginItemError> {
                Ok(())
            }
            fn open_settings(&self) {}
        }
        let items = LoginItems::new(Arc::new(Panics), true);
        assert_eq!(items.status().await, Err(AppError::Internal));
    }

    struct Env {
        _tmp: TempDir,
        ctx: Ctx,
        settings: SettingsService,
    }

    impl Env {
        async fn new(device: Arc<dyn DeviceStore>) -> Self {
            let tmp = tempfile::tempdir().unwrap();
            let dir = DataDir::from_path(tmp.path().join("Harvey")).unwrap();
            let db = Db::open(DbConfig::new(
                dir,
                OpenRole::App {
                    latest_version: LATEST_SCHEMA_VERSION,
                },
            ))
            .await
            .unwrap();
            Self {
                _tmp: tmp,
                ctx: Ctx::new(Arc::new(db), Arc::new(SystemClock), Actor::app()),
                settings: SettingsService::new(&REGISTRY, device),
            }
        }

        async fn defaulted(&self) -> bool {
            self.settings
                .get(&self.ctx, STARTUP_LOGIN_ITEM_DEFAULTED)
                .await
                .unwrap()
        }

        /// One app launch: what `run()` does after boot.
        async fn launch(&self, items: &LoginItems) {
            items.register_by_default(&self.settings, &self.ctx).await;
        }
    }

    #[tokio::test]
    async fn the_first_launch_registers_once_and_a_toggle_off_stays_off() {
        let env = Env::new(Arc::new(MemoryDeviceStore::new())).await;
        let item = FakeLoginItem::new(LoginItemStatus::NotRegistered);
        let items = available(&item);
        assert!(!env.defaulted().await);

        env.launch(&items).await;
        assert!(env.defaulted().await);
        assert_eq!(items.status().await, Ok(LoginItemStatus::Enabled));

        items.set(false).await.unwrap();
        env.launch(&items).await;
        assert_eq!(items.status().await, Ok(LoginItemStatus::NotRegistered));
        assert_eq!(item.calls(), ["register", "unregister"]);
    }

    #[tokio::test]
    async fn a_failed_or_unapproved_default_is_not_retried() {
        for (next, error) in [
            (None, Some(1)),
            (Some(LoginItemStatus::RequiresApproval), Some(1)),
        ] {
            let env = Env::new(Arc::new(MemoryDeviceStore::new())).await;
            let item = FakeLoginItem::new(LoginItemStatus::NotRegistered).script(next, error);
            let items = available(&item);
            env.launch(&items).await;
            assert!(env.defaulted().await);
            env.launch(&items).await;
            assert_eq!(item.calls(), ["register"]);
        }
    }

    /// Reads as empty and refuses every write.
    struct ReadOnlyStore;

    impl DeviceStore for ReadOnlyStore {
        fn load(&self, _: UtcInstant) -> Result<Map<String, Value>, CoreError> {
            Ok(Map::new())
        }

        fn save(&self, _: &Map<String, Value>) -> Result<(), CoreError> {
            Err(CoreError::Storage)
        }
    }

    /// Otherwise the next launch would register again, over a toggle-off.
    #[tokio::test]
    async fn nothing_is_registered_when_the_flag_cannot_be_saved() {
        let env = Env::new(Arc::new(ReadOnlyStore)).await;
        let item = FakeLoginItem::new(LoginItemStatus::NotRegistered);
        env.launch(&available(&item)).await;
        assert!(item.calls().is_empty());
    }

    #[tokio::test]
    async fn an_unavailable_build_keeps_the_default_for_later() {
        let env = Env::new(Arc::new(MemoryDeviceStore::new())).await;
        let item = FakeLoginItem::new(LoginItemStatus::NotRegistered);
        env.launch(&unavailable(&item)).await;
        assert!(!env.defaulted().await);
        assert!(item.calls().is_empty());
        // Moved to /Applications since.
        env.launch(&available(&item)).await;
        assert_eq!(item.calls(), ["register"]);
    }
}
