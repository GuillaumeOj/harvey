//! `harvey://` links (#48): from a URL macOS delivers, or a link clicked in the app, to a page of the main window.
//! Navigation only: nothing here reaches a service or checks that the entity exists.
//!
//! [`Navigator`] holds one pending target. [`NavigationRequested`] only tells the UI to look; the UI pulls the target
//! with `navigation_take`, also when its listener mounts, so a cold start, the onboarding and a closed window lose
//! nothing. A refused URL is logged by reason, never with any part of it.

use std::sync::{Mutex, MutexGuard, PoisonError};

use harvey_core::Id;
use harvey_core::harvey_url::{HARVEY_SCHEME, HarveyEntity, HarveyUrl, UrlRejected};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};
use tauri_specta::Event;

use crate::main_window::show_main_window;
use crate::{BuildChannel, MAIN_WINDOW};

/// The scheme a dev bundle registers (`scripts/release/lib.sh`), so it never captures production links.
const HARVEY_DEV_SCHEME: &str = "harvey-dev";

/// The page to show. The UI owns the routes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
pub struct NavigationTarget {
    pub entity: HarveyEntity,
    pub id: Id,
}

impl From<HarveyUrl> for NavigationTarget {
    fn from(url: HarveyUrl) -> Self {
        Self {
            entity: url.entity(),
            id: url.id(),
        }
    }
}

/// A target may be waiting: call `navigation_take`. No payload; a `null` answer is normal. Emitted to `main` only.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
pub struct NavigationRequested;

/// Written by hand, like the other events.
impl Event for NavigationRequested {
    const NAME: &'static str = "navigation-requested";
}

#[derive(Debug, Default)]
struct State {
    pending: Option<NavigationTarget>,
    maintenance: bool,
    /// `setup` built the main window.
    ready: bool,
}

/// The pending target: the last one wins, it is taken once, and it is held during maintenance.
///
/// Managed on the `Builder`, not in `setup`: macOS can deliver a URL before `setup` ran.
#[derive(Debug, Default)]
pub struct Navigator(Mutex<State>);

impl Navigator {
    fn state(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// `setup` built the main window: from now on a request may show it.
    pub fn set_ready(&self) {
        self.state().ready = true;
    }

    /// Replaces the pending target. Returns whether the main window may be shown: before `setup` it must not be, since
    /// `setup` builds it.
    fn store(&self, target: NavigationTarget) -> bool {
        let mut state = self.state();
        state.pending = Some(target);
        state.ready
    }

    /// The pending target, cleared. `None` during maintenance: the target stays.
    pub fn take(&self) -> Option<NavigationTarget> {
        let mut state = self.state();
        if state.maintenance {
            return None;
        }
        state.pending.take()
    }

    /// Maintenance started or ended. Returns whether a target can now be taken.
    pub fn set_maintenance(&self, active: bool) -> bool {
        let mut state = self.state();
        state.maintenance = active;
        !active && state.pending.is_some()
    }
}

/// Tells the main window that a target may be waiting.
pub fn emit_requested<R: Runtime>(app: &AppHandle<R>) {
    if NavigationRequested.emit_to(app, MAIN_WINDOW).is_err() {
        tracing::warn!("navigation_requested could not be emitted");
    }
}

/// Stores `target`, then brings the main window to the front and signals it. Before `setup` it only stores.
/// Call it on the main thread: it may build the window.
pub fn navigate<R: Runtime>(app: &AppHandle<R>, target: NavigationTarget) {
    if !app.state::<Navigator>().store(target) {
        return;
    }
    show_main_window(app);
    emit_requested(app);
}

/// Parses a URL the OS delivered. Each channel takes its own scheme only; the parser knows only `harvey`.
fn parse_opened(url: &str, channel: BuildChannel) -> Result<HarveyUrl, UrlRejected> {
    match channel {
        BuildChannel::Release => HarveyUrl::parse(url),
        BuildChannel::Dev => match url.split_once("://") {
            Some((HARVEY_DEV_SCHEME, rest)) => {
                HarveyUrl::parse(&format!("{HARVEY_SCHEME}://{rest}"))
            }
            _ => Err(UrlRejected::Scheme),
        },
    }
}

/// The URLs of one `RunEvent::Opened`: the last valid one wins, each refused one is logged.
pub fn open_urls<'a, R: Runtime>(app: &AppHandle<R>, urls: impl IntoIterator<Item = &'a str>) {
    let channel = BuildChannel::from_identifier(&app.config().identifier);
    let mut last = None;
    for url in urls {
        match parse_opened(url, channel) {
            Ok(url) => last = Some(url),
            Err(reason) => tracing::warn!(reason = reason.as_str(), "harvey_url.rejected"),
        }
    }
    if let Some(url) = last {
        navigate(app, url.into());
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use std::sync::{Arc, Mutex};
    use std::time::Instant;

    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};
    use tauri::utils::config::WindowConfig;
    use tauri::{App, Listener};

    use super::*;
    use crate::events::{MaintenanceChanged, MaintenanceState, notify_maintenance};
    use crate::main_window::HideAfterFullscreen;

    pub const ID: &str = "0190a5c0-0000-7000-8000-00000000000a";
    const OTHER_ID: &str = "0190a5c0-0000-7000-8000-00000000000b";

    pub fn target(entity: HarveyEntity, id: &str) -> NavigationTarget {
        NavigationTarget {
            entity,
            id: id.parse().unwrap(),
        }
    }

    /// An app as `run()` configures it, before `setup`: the `main` entry has `create: false`.
    pub fn app(identifier: &str) -> App<MockRuntime> {
        let mut context = mock_context(noop_assets());
        context.config_mut().identifier = identifier.into();
        context.config_mut().app.windows = vec![WindowConfig {
            label: MAIN_WINDOW.into(),
            create: false,
            ..WindowConfig::default()
        }];
        let app = mock_builder()
            .manage(Navigator::default())
            .manage(HideAfterFullscreen::default())
            .build(context)
            .unwrap();
        tauri_specta::Builder::<MockRuntime>::new()
            .events(tauri_specta::collect_events![
                MaintenanceChanged,
                NavigationRequested
            ])
            .mount_events(&app);
        app
    }

    /// What `setup` leaves for the navigator. The window is not built, as if it had been closed since.
    pub fn finish_setup(app: &App<MockRuntime>) {
        app.state::<Navigator>().set_ready();
    }

    /// The names of the events the app emits, in order.
    pub fn record(app: &App<MockRuntime>) -> Arc<Mutex<Vec<&'static str>>> {
        let seen = Arc::new(Mutex::new(Vec::new()));
        for name in [NavigationRequested::NAME, MaintenanceChanged::NAME] {
            let sink = seen.clone();
            app.listen_any(name, move |_| sink.lock().unwrap().push(name));
        }
        seen
    }

    fn maintenance(app: &App<MockRuntime>, active: bool) {
        let state = MaintenanceState {
            active,
            restart_required: false,
        };
        notify_maintenance(app.handle(), state);
    }

    fn open_url(app: &App<MockRuntime>, url: &str) {
        open_urls(app.handle(), [url]);
    }

    fn take(app: &App<MockRuntime>) -> Option<NavigationTarget> {
        app.state::<Navigator>().take()
    }

    #[test]
    fn the_last_target_wins_and_is_taken_once() {
        let navigator = Navigator::default();
        assert_eq!(navigator.take(), None);
        navigator.store(target(HarveyEntity::Person, ID));
        navigator.store(target(HarveyEntity::Matter, OTHER_ID));
        assert_eq!(
            navigator.take(),
            Some(target(HarveyEntity::Matter, OTHER_ID))
        );
        assert_eq!(navigator.take(), None);
    }

    #[test]
    fn maintenance_holds_the_target() {
        let navigator = Navigator::default();
        assert!(!navigator.set_maintenance(true));
        navigator.store(target(HarveyEntity::Client, ID));
        assert_eq!(navigator.take(), None);
        assert!(navigator.set_maintenance(false));
        assert_eq!(navigator.take(), Some(target(HarveyEntity::Client, ID)));
        assert!(!navigator.set_maintenance(false));
    }

    #[test]
    fn the_end_of_maintenance_signals_a_waiting_target() {
        let app = app("com.harvey");
        finish_setup(&app);
        let seen = record(&app);
        maintenance(&app, true);
        open_url(&app, &format!("harvey://matter/{ID}"));
        assert_eq!(take(&app), None);
        maintenance(&app, false);
        let (changed, navigation) = (MaintenanceChanged::NAME, NavigationRequested::NAME);
        assert_eq!(
            *seen.lock().unwrap(),
            [changed, navigation, changed, navigation]
        );
        assert_eq!(take(&app), Some(target(HarveyEntity::Matter, ID)));
        // Nothing waits any more: no signal.
        maintenance(&app, false);
        assert_eq!(seen.lock().unwrap().last(), Some(&changed));
    }

    #[test]
    fn before_setup_a_url_is_only_stored() {
        let app = app("com.harvey");
        let seen = record(&app);
        open_url(&app, &format!("harvey://person/{ID}"));
        assert!(app.get_webview_window(MAIN_WINDOW).is_none());
        assert!(seen.lock().unwrap().is_empty());
        // `setup` can still build its window, and the UI finds the target when it mounts.
        crate::create_main_window(app.handle()).unwrap();
        finish_setup(&app);
        assert_eq!(take(&app), Some(target(HarveyEntity::Person, ID)));
    }

    #[test]
    fn after_setup_a_url_builds_the_closed_window_and_signals() {
        let app = app("com.harvey");
        finish_setup(&app);
        let seen = record(&app);
        let url = format!("harvey://company/{ID}");
        open_url(&app, &url);
        assert!(app.get_webview_window(MAIN_WINDOW).is_some());
        // Again with the window open: shown, not built twice.
        open_url(&app, &url);
        assert_eq!(app.webview_windows().len(), 1);
        assert_eq!(*seen.lock().unwrap(), [NavigationRequested::NAME; 2]);
        assert_eq!(take(&app), Some(target(HarveyEntity::Company, ID)));
    }

    #[test]
    fn the_last_valid_url_wins_and_refused_ones_do_nothing() {
        let app = app("com.harvey");
        finish_setup(&app);
        let seen = record(&app);
        open_urls(app.handle(), ["harvey://matter/42", "file:///etc/passwd"]);
        assert!(seen.lock().unwrap().is_empty());
        assert!(app.get_webview_window(MAIN_WINDOW).is_none());
        assert_eq!(take(&app), None);

        let (first, second) = (
            format!("harvey://person/{ID}"),
            format!("harvey://matter/{OTHER_ID}"),
        );
        open_urls(app.handle(), [&first, &second, "harvey://invoice/1"]);
        assert_eq!(take(&app), Some(target(HarveyEntity::Matter, OTHER_ID)));
        assert_eq!(seen.lock().unwrap().len(), 1);
    }

    /// Closed in full screen, `main` hides once the animation ends: a link in between must keep it on screen.
    #[test]
    fn a_valid_url_cancels_the_hiding_of_main_and_a_refused_one_does_not() {
        let app = app("com.harvey");
        finish_setup(&app);
        let hide = app.state::<HideAfterFullscreen>();
        hide.ask(Instant::now());
        open_url(&app, "harvey://matter/42");
        assert!(hide.pending(Instant::now()));
        open_url(&app, &format!("harvey://matter/{ID}"));
        assert!(!hide.pending(Instant::now()));
    }

    #[test]
    fn each_channel_takes_its_own_scheme_only() {
        use BuildChannel::{Dev, Release};
        let path = format!("matter/{ID}");
        let parsed = Ok(HarveyUrl::new(HarveyEntity::Matter, ID.parse().unwrap()));
        let refused = Err(UrlRejected::Scheme);
        for (url, dev, release) in [
            (format!("harvey://{path}"), refused, parsed),
            (format!("harvey-dev://{path}"), parsed, refused),
            (format!("HARVEY-DEV://{path}"), refused, refused),
            (format!("harvey-dev:{path}"), refused, refused),
            (format!("harvey-dev-x://{path}"), refused, refused),
            (format!("harvey-devharvey://{path}"), refused, refused),
            (
                format!(" harvey-dev://{path}"),
                refused,
                Err(UrlRejected::Characters),
            ),
            (format!("https://{path}"), refused, refused),
        ] {
            assert_eq!(parse_opened(&url, Dev), dev, "dev: {url}");
            assert_eq!(parse_opened(&url, Release), release, "release: {url}");
        }
    }

    #[test]
    fn the_channel_comes_from_the_identifier() {
        let app = app("com.harvey.dev");
        open_url(&app, &format!("harvey://matter/{ID}"));
        assert_eq!(take(&app), None);
        open_url(&app, &format!("harvey-dev://matter/{ID}"));
        assert_eq!(take(&app), Some(target(HarveyEntity::Matter, ID)));
    }

    /// The bundle registers what the handler accepts.
    #[test]
    fn the_schemes_are_those_of_the_release_scripts() {
        let script = include_str!("../../../scripts/release/lib.sh");
        let schemes: Vec<&str> = script
            .lines()
            .filter_map(|line| line.trim().strip_prefix("URL_SCHEME="))
            .map(|value| value.trim_matches('"'))
            .collect();
        assert_eq!(schemes, [HARVEY_SCHEME, HARVEY_DEV_SCHEME]);
    }

    #[test]
    fn the_target_and_the_event_serialize_the_contract() {
        assert_eq!(
            serde_json::to_value(target(HarveyEntity::Client, ID)).unwrap(),
            serde_json::json!({ "entity": "client", "id": ID })
        );
        assert_eq!(
            serde_json::to_value(NavigationRequested).unwrap(),
            serde_json::Value::Null
        );
    }
}
