//! The settings window (#42): one instance, opened on demand, restored where it was, and closing it never quits.
//!
//! The logic (single instance, placement, the exit guard, the save debounce) is plain code behind the
//! [`WindowManager`] trait, so unit tests run it with a fake. [`TauriWindows`] is the real one.

use std::future::Future;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use harvey_core::settings::{
    SettingsSection, UI_SETTINGS_SECTION, UI_SETTINGS_WINDOW_STATE, WindowFrame, WindowState,
};
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewWindow, WindowEvent,
};

use crate::error::AppError;
use crate::events::SettingsNavigate;
use crate::startup::Startup;

/// Label of the settings window (`tauri.conf.json`, `capabilities/settings.json`).
pub const SETTINGS_WINDOW: &str = "settings";

/// How long a move or resize must stay quiet before the frame is saved.
const SAVE_DEBOUNCE: Duration = Duration::from_millis(400);

/// How much of a saved frame must be on a screen for it to count as visible, in points. Less than this and the
/// window is placed afresh: the user could not grab it.
const MIN_VISIBLE: (i64, i64) = (64, 32);

/// A window size in points.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Size {
    pub width: u32,
    pub height: u32,
}

/// What placement needs to know about the screens.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Screen {
    /// The usable area of every connected monitor.
    pub monitors: Vec<WindowFrame>,
    /// Where to centre a window that has no saved frame: the main window's frame, or the primary monitor's area.
    pub anchor: Option<WindowFrame>,
    /// The size of a new window (`tauri.conf.json`).
    pub default_size: Size,
    /// The smallest size the window may have (`tauri.conf.json`).
    pub min_size: Size,
}

/// What [`open`] needs from the windowing system.
pub trait WindowManager {
    /// Whether the settings window exists (open, hidden or minimised).
    fn exists(&self) -> bool;
    /// Unminimises, shows and focuses the existing window.
    fn reveal(&self) -> Result<(), AppError>;
    fn screen(&self) -> Screen;
    /// The frame saved by the last session, if any.
    fn saved_frame(&self) -> impl Future<Output = Option<WindowFrame>> + Send;
    /// Builds the window at `frame`, in front and focused.
    fn create(&self, frame: WindowFrame) -> Result<(), AppError>;
    /// Stores `section` as `ui.settings_section`, which a new window opens at. A failure is logged, not returned:
    /// the window still opens.
    fn store_section(&self, section: SettingsSection) -> impl Future<Output = ()> + Send;
    /// Tells the open window to show `section` (`settings_navigate`). A failure is logged.
    fn navigate(&self, section: SettingsSection);
}

/// Opens the settings window, or brings the existing one to the front (#42 decisions 2 and 4), at `section` when
/// given (#46 decision 11): stored as `ui.settings_section` first, so a new window opens there, and sent to an
/// existing one as `settings_navigate`.
///
/// # Errors
///
/// `Internal` if the window cannot be shown or built.
pub async fn open<W: WindowManager>(
    windows: &W,
    section: Option<SettingsSection>,
) -> Result<(), AppError> {
    if let Some(section) = section {
        windows.store_section(section).await;
    }
    let reveal = || {
        windows.reveal()?;
        if let Some(section) = section {
            windows.navigate(section);
        }
        Ok(())
    };
    if windows.exists() {
        return reveal();
    }
    let frame = resolve_frame(windows.saved_frame().await, &windows.screen());
    match windows.create(frame) {
        Ok(()) => Ok(()),
        // Two openers (the menu and the sidebar) can race: the other one won.
        Err(_) if windows.exists() => reveal(),
        Err(e) => Err(e),
    }
}

/// The frame of a new window: the saved one, pulled back onto a screen, or else centred over the anchor.
pub fn resolve_frame(saved: Option<WindowFrame>, screen: &Screen) -> WindowFrame {
    let at_least_min = |frame: WindowFrame| WindowFrame {
        width: frame.width.max(screen.min_size.width),
        height: frame.height.max(screen.min_size.height),
        ..frame
    };
    if let Some(saved) = saved.map(at_least_min)
        && let Some(monitor) = best_monitor(saved, &screen.monitors)
    {
        return fit_in(saved, monitor);
    }
    let size = screen.default_size;
    let anchor = screen.anchor.or_else(|| screen.monitors.first().copied());
    let centred = match anchor {
        Some(anchor) => WindowFrame {
            x: centre(anchor.x, anchor.width, size.width),
            y: centre(anchor.y, anchor.height, size.height),
            width: size.width,
            height: size.height,
        },
        None => WindowFrame {
            x: 0,
            y: 0,
            width: size.width,
            height: size.height,
        },
    };
    // The monitor of the anchor (a main window half off its screen centres the new one off it too), else the first.
    let monitor = anchor
        .and_then(|anchor| best_monitor(anchor, &screen.monitors))
        .or_else(|| screen.monitors.first().copied());
    monitor.map_or(centred, |monitor| fit_in(centred, monitor))
}

fn centre(origin: i32, available: u32, size: u32) -> i32 {
    let offset = (i64::from(available) - i64::from(size)) / 2;
    clamp_i32(i64::from(origin) + offset)
}

fn clamp_i32(value: i64) -> i32 {
    i32::try_from(value).unwrap_or(if value < 0 { i32::MIN } else { i32::MAX })
}

/// The right edge and the bottom edge, which an `i32` + `u32` can overflow.
fn far_edges(frame: WindowFrame) -> (i64, i64) {
    (
        i64::from(frame.x) + i64::from(frame.width),
        i64::from(frame.y) + i64::from(frame.height),
    )
}

/// The monitor that shows the most of `frame`, if enough of it is visible to grab.
fn best_monitor(frame: WindowFrame, monitors: &[WindowFrame]) -> Option<WindowFrame> {
    let (right, bottom) = far_edges(frame);
    monitors
        .iter()
        .filter_map(|monitor| {
            let (m_right, m_bottom) = far_edges(*monitor);
            let width = right.min(m_right) - i64::from(frame.x.max(monitor.x));
            let height = bottom.min(m_bottom) - i64::from(frame.y.max(monitor.y));
            (width >= MIN_VISIBLE.0 && height >= MIN_VISIBLE.1).then_some((width * height, monitor))
        })
        .max_by_key(|(area, _)| *area)
        .map(|(_, monitor)| *monitor)
}

/// `frame` moved (and shrunk, if it is bigger than the monitor) so it lies inside `monitor`.
fn fit_in(frame: WindowFrame, monitor: WindowFrame) -> WindowFrame {
    let width = frame.width.min(monitor.width);
    let height = frame.height.min(monitor.height);
    let (m_right, m_bottom) = far_edges(monitor);
    WindowFrame {
        x: clamp_i32(i64::from(frame.x).clamp(i64::from(monitor.x), m_right - i64::from(width))),
        y: clamp_i32(i64::from(frame.y).clamp(i64::from(monitor.y), m_bottom - i64::from(height))),
        width,
        height,
    }
}

/// Keeps the app running when the settings window was the last one to close (spec decision 13).
///
/// The window's `CloseRequested` arms it; the `ExitRequested` that follows is then prevented. An exit with a code
/// (`app.exit`, ⌘Q through the menu) is never prevented.
#[derive(Debug, Default)]
pub struct ExitGuard(AtomicBool);

impl ExitGuard {
    /// The settings window is closing: remember whether the app would now have no window.
    pub fn settings_closing(&self, last_window: bool) {
        self.0.store(last_window, Ordering::SeqCst);
    }

    /// Whether an `ExitRequested` with `code` must be prevented. Consumes the arming.
    pub fn prevents_exit(&self, code: Option<i32>) -> bool {
        self.0.swap(false, Ordering::SeqCst) && code.is_none()
    }
}

/// Makes only the latest of a burst of events act.
#[derive(Debug, Default)]
pub struct Debounce(AtomicU64);

impl Debounce {
    /// A new event: returns its ticket and invalidates every earlier one.
    pub fn ticket(&self) -> u64 {
        self.0.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// Whether no event came after `ticket`.
    pub fn is_latest(&self, ticket: u64) -> bool {
        self.0.load(Ordering::SeqCst) == ticket
    }
}

/// The real windowing system.
#[derive(Debug)]
pub struct TauriWindows<R: Runtime>(AppHandle<R>);

impl<R: Runtime> TauriWindows<R> {
    pub fn new(app: AppHandle<R>) -> Self {
        Self(app)
    }

    fn window(&self) -> Option<WebviewWindow<R>> {
        self.0.get_webview_window(SETTINGS_WINDOW)
    }

    /// The config entry of the window: the single source of its size, title bar and effects.
    fn config(&self) -> Option<tauri::utils::config::WindowConfig> {
        self.0
            .config()
            .app
            .windows
            .iter()
            .find(|window| window.label == SETTINGS_WINDOW)
            .cloned()
    }
}

/// Points of a physical rectangle on a monitor (or window) with `scale`.
fn logical(
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    scale: f64,
) -> Option<WindowFrame> {
    if !scale.is_finite() || scale <= 0.0 {
        return None;
    }
    // Rounded to whole points: a frame is stored as integers.
    #[allow(
        clippy::cast_possible_truncation,
        reason = "screen coordinates fit an i32"
    )]
    #[allow(clippy::cast_sign_loss, reason = "a size is never negative")]
    Some(WindowFrame {
        x: (f64::from(position.x) / scale).round() as i32,
        y: (f64::from(position.y) / scale).round() as i32,
        width: (f64::from(size.width) / scale).round() as u32,
        height: (f64::from(size.height) / scale).round() as u32,
    })
}

/// The frame of `window` in points: its outer position and inner size, which is what [`WindowManager::create`] sets.
fn frame_of<R: Runtime>(window: &WebviewWindow<R>) -> Option<WindowFrame> {
    if window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return None;
    }
    logical(
        window.outer_position().ok()?,
        window.inner_size().ok()?,
        window.scale_factor().ok()?,
    )
}

impl<R: Runtime> WindowManager for TauriWindows<R> {
    fn exists(&self) -> bool {
        self.window().is_some()
    }

    fn reveal(&self) -> Result<(), AppError> {
        let window = self.window().ok_or(AppError::Internal)?;
        let revealed = window
            .unminimize()
            .and_then(|()| window.show())
            .and_then(|()| window.set_focus());
        revealed.map_err(|e| {
            tracing::error!(error = %e, "the settings window could not be shown");
            AppError::Internal
        })
    }

    fn screen(&self) -> Screen {
        let area = |m: &tauri::window::Monitor| {
            let area = m.work_area();
            logical(area.position, area.size, m.scale_factor())
        };
        let monitors: Vec<WindowFrame> = self
            .0
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .filter_map(area)
            .collect();
        let main = self
            .0
            .get_webview_window(crate::MAIN_WINDOW)
            .filter(|w| w.is_visible().unwrap_or(false))
            .and_then(|w| frame_of(&w));
        let primary = self
            .0
            .primary_monitor()
            .ok()
            .flatten()
            .and_then(|m| area(&m));
        let config = self.config();
        let points = |value: Option<f64>, fallback: u32| value.map_or(fallback, to_points);
        Screen {
            monitors,
            anchor: main.or(primary),
            default_size: Size {
                width: points(config.as_ref().map(|c| c.width), 760),
                height: points(config.as_ref().map(|c| c.height), 540),
            },
            min_size: Size {
                width: points(config.as_ref().and_then(|c| c.min_width), 640),
                height: points(config.as_ref().and_then(|c| c.min_height), 460),
            },
        }
    }

    async fn saved_frame(&self) -> Option<WindowFrame> {
        let state = self.0.state::<Startup>();
        let services = state.services().await.ok()?;
        let saved = services
            .settings()
            .get(&services.ctx(), UI_SETTINGS_WINDOW_STATE)
            .await
            .ok()?;
        saved.frame
    }

    fn create(&self, frame: WindowFrame) -> Result<(), AppError> {
        let config = self.config().ok_or(AppError::Internal)?;
        let builder = crate::guarded_window(&self.0, &config).map_err(|e| {
            tracing::error!(error = %e, "the settings window could not be configured");
            AppError::Internal
        })?;
        let window = builder
            .position(f64::from(frame.x), f64::from(frame.y))
            .inner_size(f64::from(frame.width), f64::from(frame.height))
            .build()
            .map_err(|e| {
                tracing::error!(error = %e, "the settings window could not be built");
                AppError::Internal
            })?;
        watch_frame(&self.0, &window);
        Ok(())
    }

    async fn store_section(&self, section: SettingsSection) {
        let state = self.0.state::<Startup>();
        let Ok(services) = state.services().await else {
            return;
        };
        if let Err(e) = services
            .settings()
            .update_internal(&services.ctx(), UI_SETTINGS_SECTION, section)
            .await
        {
            tracing::warn!(kind = %e, "the settings section could not be saved");
        }
    }

    fn navigate(&self, section: SettingsSection) {
        use tauri_specta::Event;
        let event = SettingsNavigate { section };
        if event.emit_to(&self.0, SETTINGS_WINDOW).is_err() {
            tracing::warn!("settings_navigate could not be emitted");
        }
    }
}

#[allow(
    clippy::cast_possible_truncation,
    reason = "a window size in points fits a u32"
)]
#[allow(clippy::cast_sign_loss, reason = "a size is never negative")]
fn to_points(value: f64) -> u32 {
    value.max(0.0).round() as u32
}

/// Saves the frame when the window moves or resizes (debounced) and when it closes, and arms the [`ExitGuard`] when
/// it is the last window.
fn watch_frame<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    let debounce = std::sync::Arc::new(Debounce::default());
    let handle = app.clone();
    let watched = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            let Some(frame) = frame_of(&watched) else {
                return;
            };
            let ticket = debounce.ticket();
            let (debounce, handle) = (debounce.clone(), handle.clone());
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(SAVE_DEBOUNCE).await;
                if debounce.is_latest(ticket) {
                    save_frame(&handle, frame).await;
                }
            });
        }
        WindowEvent::CloseRequested { .. } => {
            // Cancels a pending save: this one is the last and the freshest.
            debounce.ticket();
            handle
                .state::<ExitGuard>()
                .settings_closing(handle.webview_windows().len() <= 1);
            if let Some(frame) = frame_of(&watched) {
                let handle = handle.clone();
                tauri::async_runtime::spawn(async move { save_frame(&handle, frame).await });
            }
        }
        _ => {}
    });
}

async fn save_frame<R: Runtime>(app: &AppHandle<R>, frame: WindowFrame) {
    let state = app.state::<Startup>();
    let Ok(services) = state.services().await else {
        return;
    };
    let state = WindowState { frame: Some(frame) };
    if let Err(e) = services
        .settings()
        .update_internal(&services.ctx(), UI_SETTINGS_WINDOW_STATE, state)
        .await
    {
        tracing::warn!(kind = ?e, "the settings window frame could not be saved");
    }
}

/// Opens the window from a place that cannot wait for it (the menu handler).
pub fn spawn_open<R: Runtime>(app: AppHandle<R>) {
    tauri::async_runtime::spawn(async move {
        if let Err(e) = open(&TauriWindows::new(app), None).await {
            tracing::warn!(kind = %e, "the settings window did not open");
        }
    });
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;
    use std::sync::atomic::AtomicBool;

    use super::*;

    fn frame(x: i32, y: i32, width: u32, height: u32) -> WindowFrame {
        WindowFrame {
            x,
            y,
            width,
            height,
        }
    }

    const MAIN_SCREEN: WindowFrame = WindowFrame {
        x: 0,
        y: 25,
        width: 1440,
        height: 875,
    };

    fn screen(monitors: &[WindowFrame], anchor: Option<WindowFrame>) -> Screen {
        Screen {
            monitors: monitors.to_vec(),
            anchor,
            default_size: Size {
                width: 760,
                height: 540,
            },
            min_size: Size {
                width: 640,
                height: 460,
            },
        }
    }

    #[test]
    fn a_new_window_is_centred_over_main() {
        let main = frame(100, 100, 1200, 800);
        let placed = resolve_frame(None, &screen(&[MAIN_SCREEN], Some(main)));
        assert_eq!(placed, frame(320, 230, 760, 540));
    }

    #[test]
    fn without_main_it_is_centred_on_the_anchor_monitor_or_the_first_one() {
        let placed = resolve_frame(None, &screen(&[MAIN_SCREEN], Some(MAIN_SCREEN)));
        assert_eq!(placed, frame(340, 192, 760, 540));
        let placed = resolve_frame(None, &screen(&[MAIN_SCREEN], None));
        assert_eq!(placed, frame(340, 192, 760, 540));
        // No monitor at all: the origin, so the window still opens.
        let placed = resolve_frame(None, &screen(&[], None));
        assert_eq!(placed, frame(0, 0, 760, 540));
    }

    #[test]
    fn centring_over_a_window_that_sticks_out_pulls_back_onto_the_screen() {
        let main = frame(1300, 100, 1200, 800);
        let placed = resolve_frame(None, &screen(&[MAIN_SCREEN], Some(main)));
        assert_eq!(placed, frame(680, 230, 760, 540));
        assert_eq!(placed.x + 760, 1440);
    }

    #[test]
    fn a_saved_frame_on_a_screen_is_kept() {
        let saved = frame(50, 60, 800, 600);
        let placed = resolve_frame(Some(saved), &screen(&[MAIN_SCREEN], None));
        assert_eq!(placed, saved);
    }

    #[test]
    fn a_saved_frame_is_clamped_into_its_monitor() {
        let saved = frame(1200, 700, 800, 600);
        let placed = resolve_frame(Some(saved), &screen(&[MAIN_SCREEN], None));
        assert_eq!(placed, frame(640, 300, 800, 600));
        let giant = frame(0, 25, 3000, 2000);
        let placed = resolve_frame(Some(giant), &screen(&[MAIN_SCREEN], None));
        assert_eq!(placed, frame(0, 25, 1440, 875));
    }

    #[test]
    fn a_saved_frame_below_the_minimum_grows_to_it() {
        let placed = resolve_frame(Some(frame(10, 40, 300, 200)), &screen(&[MAIN_SCREEN], None));
        assert_eq!(placed, frame(10, 40, 640, 460));
    }

    #[test]
    fn a_saved_frame_off_every_screen_is_replaced() {
        let main = frame(100, 100, 1200, 800);
        for saved in [
            frame(5000, 100, 760, 540),
            frame(-3000, 100, 760, 540),
            // Only a sliver is visible: too little to grab.
            frame(1430, 100, 760, 540),
            frame(100, 890, 760, 540),
        ] {
            let placed = resolve_frame(Some(saved), &screen(&[MAIN_SCREEN], Some(main)));
            assert_eq!(placed, frame(320, 230, 760, 540), "{saved:?}");
        }
    }

    #[test]
    fn a_saved_frame_goes_to_the_monitor_that_shows_most_of_it() {
        let left = frame(0, 0, 1000, 800);
        let right = frame(1000, 0, 1000, 800);
        let saved = frame(900, 100, 760, 540);
        let placed = resolve_frame(Some(saved), &screen(&[left, right], None));
        // 100 points on the left, 660 on the right.
        assert_eq!(placed, frame(1000, 100, 760, 540));
        let on_left = frame(-30, 100, 760, 540);
        let placed = resolve_frame(Some(on_left), &screen(&[left, right], None));
        assert_eq!(placed, frame(0, 100, 760, 540));
    }

    #[test]
    fn extreme_coordinates_do_not_overflow() {
        let saved = frame(i32::MAX, i32::MAX, u32::MAX, u32::MAX);
        let placed = resolve_frame(Some(saved), &screen(&[MAIN_SCREEN], None));
        assert_eq!(placed, frame(340, 192, 760, 540));
        // Covers every screen, so it is visible: it shrinks onto the monitor.
        let saved = frame(i32::MIN, i32::MIN, u32::MAX, u32::MAX);
        let placed = resolve_frame(Some(saved), &screen(&[MAIN_SCREEN], None));
        assert_eq!(placed, MAIN_SCREEN);
    }

    /// A windowing system that records what [`open`] does.
    struct Fake {
        exists: AtomicBool,
        saved: Option<WindowFrame>,
        screen: Screen,
        calls: Mutex<Vec<String>>,
        /// `create` fails; if `race`, the other opener's window exists by then.
        create_fails: bool,
        race: bool,
        reveal_fails: bool,
    }

    impl Fake {
        fn new(exists: bool, saved: Option<WindowFrame>) -> Self {
            Self {
                exists: AtomicBool::new(exists),
                saved,
                screen: screen(&[MAIN_SCREEN], Some(MAIN_SCREEN)),
                calls: Mutex::new(Vec::new()),
                create_fails: false,
                race: false,
                reveal_fails: false,
            }
        }

        fn calls(&self) -> Vec<String> {
            self.calls.lock().unwrap().clone()
        }
    }

    impl WindowManager for Fake {
        fn exists(&self) -> bool {
            self.exists.load(Ordering::SeqCst)
        }

        fn reveal(&self) -> Result<(), AppError> {
            self.calls.lock().unwrap().push("reveal".into());
            if self.reveal_fails {
                Err(AppError::Internal)
            } else {
                Ok(())
            }
        }

        fn screen(&self) -> Screen {
            self.screen.clone()
        }

        async fn saved_frame(&self) -> Option<WindowFrame> {
            self.saved
        }

        fn create(&self, frame: WindowFrame) -> Result<(), AppError> {
            self.calls.lock().unwrap().push(format!("create {frame:?}"));
            if self.create_fails {
                self.exists.store(self.race, Ordering::SeqCst);
                return Err(AppError::Internal);
            }
            self.exists.store(true, Ordering::SeqCst);
            Ok(())
        }

        async fn store_section(&self, section: SettingsSection) {
            self.calls
                .lock()
                .unwrap()
                .push(format!("store {section:?}"));
        }

        fn navigate(&self, section: SettingsSection) {
            self.calls
                .lock()
                .unwrap()
                .push(format!("navigate {section:?}"));
        }
    }

    #[tokio::test]
    async fn an_existing_window_is_revealed_not_recreated() {
        let windows = Fake::new(true, Some(frame(1, 1, 700, 500)));
        assert_eq!(open(&windows, None).await, Ok(()));
        assert_eq!(windows.calls(), ["reveal"]);
    }

    #[tokio::test]
    async fn a_missing_window_is_created_at_the_saved_frame() {
        let saved = frame(50, 60, 800, 600);
        let windows = Fake::new(false, Some(saved));
        assert_eq!(open(&windows, None).await, Ok(()));
        assert_eq!(windows.calls(), [format!("create {saved:?}")]);
        // A second open finds it: single instance.
        assert_eq!(open(&windows, None).await, Ok(()));
        assert_eq!(windows.calls().len(), 2);
        assert_eq!(windows.calls()[1], "reveal");
    }

    #[tokio::test]
    async fn a_missing_window_without_a_saved_frame_is_centred() {
        let windows = Fake::new(false, None);
        assert_eq!(open(&windows, None).await, Ok(()));
        assert_eq!(
            windows.calls(),
            [format!("create {:?}", frame(340, 192, 760, 540))]
        );
    }

    #[tokio::test]
    async fn losing_the_creation_race_reveals_the_winner() {
        let mut windows = Fake::new(false, None);
        windows.create_fails = true;
        windows.race = true;
        assert_eq!(open(&windows, None).await, Ok(()));
        assert_eq!(windows.calls().last().map(String::as_str), Some("reveal"));
    }

    #[tokio::test]
    async fn a_creation_failure_is_reported() {
        let mut windows = Fake::new(false, None);
        windows.create_fails = true;
        assert_eq!(open(&windows, None).await, Err(AppError::Internal));
        let mut windows = Fake::new(true, None);
        windows.reveal_fails = true;
        assert_eq!(open(&windows, None).await, Err(AppError::Internal));
    }

    #[tokio::test]
    async fn a_section_is_stored_then_sent_to_an_open_window() {
        let windows = Fake::new(true, None);
        assert_eq!(open(&windows, Some(SettingsSection::General)).await, Ok(()));
        assert_eq!(
            windows.calls(),
            ["store General", "reveal", "navigate General"]
        );
    }

    #[tokio::test]
    async fn a_new_window_opens_at_the_stored_section_without_an_event() {
        let windows = Fake::new(false, None);
        assert_eq!(open(&windows, Some(SettingsSection::Backup)).await, Ok(()));
        let calls = windows.calls();
        assert_eq!(calls.len(), 2);
        assert_eq!(calls[0], "store Backup");
        assert!(calls[1].starts_with("create "));
    }

    #[tokio::test]
    async fn losing_the_race_with_a_section_navigates_the_winner() {
        let mut windows = Fake::new(false, None);
        windows.create_fails = true;
        windows.race = true;
        assert_eq!(open(&windows, Some(SettingsSection::About)).await, Ok(()));
        assert_eq!(
            windows.calls().last().map(String::as_str),
            Some("navigate About")
        );
    }

    #[tokio::test]
    async fn a_failed_reveal_sends_no_event() {
        let mut windows = Fake::new(true, None);
        windows.reveal_fails = true;
        assert_eq!(
            open(&windows, Some(SettingsSection::General)).await,
            Err(AppError::Internal)
        );
        assert_eq!(windows.calls(), ["store General", "reveal"]);
    }

    #[test]
    fn closing_the_last_window_keeps_the_app_alive_once() {
        let guard = ExitGuard::default();
        // Nothing armed: an implicit exit (⌘Q reaching the app) goes through.
        assert!(!guard.prevents_exit(None));
        guard.settings_closing(true);
        assert!(guard.prevents_exit(None));
        // Consumed: the next implicit exit is a real one.
        assert!(!guard.prevents_exit(None));
    }

    #[test]
    fn an_explicit_exit_is_never_prevented_and_clears_the_guard() {
        let guard = ExitGuard::default();
        guard.settings_closing(true);
        assert!(!guard.prevents_exit(Some(0)));
        assert!(!guard.prevents_exit(None));
    }

    #[test]
    fn closing_settings_with_another_window_open_arms_nothing() {
        let guard = ExitGuard::default();
        guard.settings_closing(true);
        guard.settings_closing(false);
        assert!(!guard.prevents_exit(None));
    }

    #[test]
    fn only_the_latest_event_of_a_burst_acts() {
        let debounce = Debounce::default();
        let first = debounce.ticket();
        assert!(debounce.is_latest(first));
        let second = debounce.ticket();
        assert!(!debounce.is_latest(first));
        assert!(debounce.is_latest(second));
    }

    #[test]
    fn physical_pixels_become_points() {
        let position = PhysicalPosition::new(-200, 50);
        let size = PhysicalSize::new(1520, 1080);
        assert_eq!(
            logical(position, size, 2.0),
            Some(frame(-100, 25, 760, 540))
        );
        assert_eq!(
            logical(position, size, 1.0),
            Some(frame(-200, 50, 1520, 1080))
        );
        assert_eq!(logical(position, size, 0.0), None);
        assert_eq!(logical(position, size, f64::NAN), None);
    }

    #[test]
    fn config_sizes_become_whole_points() {
        assert_eq!(to_points(760.4), 760);
        assert_eq!(to_points(-5.0), 0);
    }
}
