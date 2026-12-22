//! `harvey-app`: the Tauri 2 shell. Windows, typed commands, capabilities and the §6.10 hardening. No business
//! logic: commands are thin adapters over `harvey-core` (§6.4). See `docs/architecture.md` › IPC.

// The e2e test build is debug only (ADR-005): with `e2e`, `build.rs` also refuses the release profile.
// `compile_error!` takes only a literal: keep the command in sync with `e2e_guard::E2E_BUILD_COMMAND`.
#[cfg(all(feature = "e2e", not(debug_assertions)))]
compile_error!(
    "the `e2e` feature is for the debug test build only and must never reach a release build. Build the test app \
     with `bun run --cwd ui build --mode e2e && cargo build -p harvey-app --features e2e,fake-platform --locked --target-dir target/e2e`."
);

pub mod capabilities;
pub mod change_feed;
pub mod commands;
#[cfg(test)]
mod e2e_config;
// Only in the e2e build and tests, so a release binary never carries the e2e identifier (40-verify check 6).
#[cfg(any(test, feature = "e2e"))]
pub mod e2e_guard;
pub mod error;
pub mod events;
pub mod filevault;
pub mod focus_fullscreen;
pub mod login_item;
pub mod menu;
pub mod navigation;
pub mod quit;
pub mod settings_window;
pub mod startup;

pub use commands::BuildChannel;
pub use error::AppError;
use harvey_core::telemetry;
use harvey_db::{DataDir, LocalDir};
use startup::{LockError, Startup};
use tauri::utils::config::WindowConfig;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, Runtime, WebviewWindowBuilder};
use tauri_specta::Event;

use crate::events::EntityChanged;

/// Label of the main window (`tauri.conf.json`, `capabilities/main.json`).
pub const MAIN_WINDOW: &str = "main";

/// A debug or dev build (`debug_assertions`, or Tauri's `is_dev()`: `tauri dev`, including `tauri dev --release`) must
/// run with the dev identifier (`*.dev`), so it never touches production data. Bundled release builds may use either
/// identifier (`bun run tauri build --config crates/harvey-app/tauri.dev.conf.json` is allowed).
pub fn check_dev_identifier(identifier: &str, debug: bool) -> Result<(), String> {
    if debug && BuildChannel::from_identifier(identifier) != BuildChannel::Dev {
        return Err(format!(
            "debug build with identifier `{identifier}`: debug builds must use the dev identifier so they never \
             touch production data. Start the app with `bun run dev`."
        ));
    }
    Ok(())
}

pub fn run() {
    telemetry::install_panic_hook();
    telemetry::init("harvey-app");
    let context = tauri::generate_context!();
    if let Err(message) = check_dev_identifier(
        &context.config().identifier,
        cfg!(debug_assertions) || tauri::is_dev(),
    ) {
        eprintln!("harvey: {message}");
        std::process::exit(1);
    }
    #[cfg(feature = "e2e")]
    if let Err(message) = e2e_guard::check_e2e_identifier(&context.config().identifier) {
        eprintln!("harvey: {message}");
        std::process::exit(1);
    }

    // Before any window: a second instance quits here (exit 0) and never shows one.
    let (startup, data_dir) = prepare_startup();

    let specta = commands::specta_builder();
    let builder = tauri::Builder::default();
    // Embedded W3C WebDriver server on 127.0.0.1 (`TAURI_WEBDRIVER_PORT`, default 4445), test build only.
    #[cfg(feature = "e2e")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());
    builder
        .invoke_handler(specta.invoke_handler())
        .manage(startup)
        .setup(move |app| {
            specta.mount_events(app);
            app.manage(settings_window::ExitGuard::default());
            app.manage(quit::QuitHold::default());
            app.manage(focus_fullscreen::FocusFullscreen::default());
            app.manage(login_item::LoginItems::system(&app.config().identifier));
            menu::install(app.handle())?;
            if let Some((data_dir, local_dir)) = data_dir {
                spawn_boot(app.handle().clone(), data_dir, local_dir);
            }
            // At once: migrations may take a while, the UI shows a loading state until `app_ready` answers.
            create_main_window(app.handle())?;
            Ok(())
        })
        .build(context)
        .expect("error while building Harvey")
        .run(on_run_event);
}

/// Closing the settings window never quits (spec decision 13), a Dock click brings `main` back, and a user-initiated
/// quit waits for the windows to flush their editors ([`quit::QuitHold`]).
fn on_run_event(app: &AppHandle, event: RunEvent) {
    match event {
        RunEvent::ExitRequested { code, api, .. }
            if app
                .state::<settings_window::ExitGuard>()
                .prevents_exit(code) =>
        {
            api.prevent_exit();
        }
        // An explicit code (`app_quit`, the hold's own `exit(0)`) exits at once.
        RunEvent::ExitRequested {
            code: None, api, ..
        } => {
            let windows = app.webview_windows().into_keys();
            match app.state::<quit::QuitHold>().request(windows) {
                quit::QuitDecision::Hold { token } => {
                    api.prevent_exit();
                    hold_quit(app, token);
                }
                quit::QuitDecision::Exit => {}
            }
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => {
            if let Err(e) = show_main_window(app) {
                tracing::warn!(error = %e, "the main window could not be shown again");
            }
        }
        _ => {}
    }
}

/// Asks every window to flush, and exits after [`quit::HOLD`] if some never answer.
fn hold_quit<R: Runtime>(app: &AppHandle<R>, token: u32) {
    if (quit::QuitRequested { token }).emit(app).is_err() {
        tracing::warn!("quit_requested could not be emitted");
    }
    spawn_hold_timer(app, token);
}

/// Asks `window` (alone) to flush before it closes, and closes it after [`quit::HOLD`] if it never answers.
fn hold_close<R: Runtime>(app: &AppHandle<R>, window: &str, token: u32) {
    if (quit::QuitRequested { token })
        .emit_to(app, window)
        .is_err()
    {
        tracing::warn!("quit_requested could not be emitted");
    }
    spawn_hold_timer(app, token);
}

fn spawn_hold_timer<R: Runtime>(app: &AppHandle<R>, token: u32) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(quit::HOLD).await;
        if let Some(target) = app.state::<quit::QuitHold>().expired(token) {
            finish_hold(&app, target);
        }
    });
}

/// The hold is over: exit the app, or destroy the window (a destroy skips `CloseRequested`, so no second hold).
pub(crate) fn finish_hold<R: Runtime>(app: &AppHandle<R>, target: quit::Target) {
    match target {
        quit::Target::App => app.exit(0),
        quit::Target::Window(label) => {
            if let Some(window) = app.get_webview_window(&label)
                && window.destroy().is_err()
            {
                tracing::warn!("a window could not be closed after the flush");
            }
        }
    }
}

/// Brings `main` to the front, building it again if it was closed. Only the macOS Dock click (`RunEvent::Reopen`)
/// calls it, so it is not compiled elsewhere (an unused function fails clippy on the Linux lint job).
#[cfg(target_os = "macos")]
fn show_main_window<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    match app.get_webview_window(MAIN_WINDOW) {
        Some(window) => {
            window.unminimize()?;
            window.show()?;
            window.set_focus()
        }
        None => create_main_window(app),
    }
}

/// Resolves the data and device-local directories and takes the app lock. Returns them only when [`startup::boot`]
/// must run; otherwise the [`Startup`] already holds the error the window will show.
fn prepare_startup() -> (Startup, Option<(DataDir, LocalDir)>) {
    let failed = |e: &harvey_db::DbError, what: &str| {
        let error = AppError::from_startup(e);
        tracing::error!(kind = %error, "{what} unavailable");
        (Startup::failed(error), None)
    };
    let data_dir = match DataDir::resolve() {
        Ok(data_dir) => data_dir,
        Err(e) => return failed(&e, "data directory"),
    };
    let local_dir = match LocalDir::resolve() {
        Ok(local_dir) => local_dir,
        Err(e) => return failed(&e, "local directory"),
    };
    match startup::take_app_lock(&data_dir) {
        Ok(lock) => (Startup::pending(lock), Some((data_dir, local_dir))),
        Err(LockError::Held) => {
            tracing::info!("another instance holds the app lock");
            std::process::exit(0);
        }
        Err(LockError::Failed(e)) => failed(&e, "app lock"),
    }
}

/// Runs [`startup::boot`] on the Tauri async runtime and stores its result in the managed [`Startup`]. A panic in
/// the sequence is stored as `Internal`, so `app_ready` never waits forever. Then, once per Mac, Harvey is set to open
/// at login ([`login_item::LoginItems::register_by_default`]); nothing waits for that.
fn spawn_boot(app: AppHandle, data_dir: DataDir, local_dir: LocalDir) {
    tauri::async_runtime::spawn(async move {
        let emitter = app.clone();
        let emit = move |event: EntityChanged| {
            if event.emit(&emitter).is_err() {
                tracing::warn!("entity_changed could not be emitted");
            }
        };
        let booted = tauri::async_runtime::spawn(startup::boot(
            data_dir,
            local_dir.local_settings(),
            change_feed::PERIOD,
            emit,
        ))
        .await;
        let result = booted.unwrap_or_else(|_| {
            tracing::error!("startup task panicked");
            Err(AppError::Internal)
        });
        let startup = app.state::<Startup>();
        startup.finish(result);
        // Warms the FileVault cache, so the first-run window's `onboarding_state` does not wait for `fdesetup`.
        if let Ok(state) = startup.services().await {
            state.filevault().status().await;
            // After it, not before: the first-run window waits for the FileVault status, nothing waits for this.
            app.state::<login_item::LoginItems>()
                .register_by_default(state.settings(), &state.ctx())
                .await;
        }
    });
}

/// A window builder from its config entry (`create: false`, so the config stays the single source of its
/// attributes) with the navigation lock-down of §6.10: only the app's own origin, no new windows.
pub(crate) fn guarded_window<'a, R: Runtime>(
    app: &'a AppHandle<R>,
    config: &WindowConfig,
) -> tauri::Result<WebviewWindowBuilder<'a, R, AppHandle<R>>> {
    let dev_url = navigation::allowed_dev_url(app.config().build.dev_url.as_ref());
    Ok(WebviewWindowBuilder::from_config(app, config)?
        .on_navigation(move |url| navigation::is_app_url(url, dev_url.as_ref()))
        .on_new_window(|_, _| NewWindowResponse::Deny))
}

/// The window resized: once it stops resizing for [`focus_fullscreen::SETTLE`] (the macOS full-screen animation
/// resizes every frame), reads the native full-screen state and tells the UI when it changed.
fn watch_fullscreen<R: Runtime>(app: &AppHandle<R>) {
    // Looked up per event, not captured by the window's own event handler: that would make the window own a handle
    // to itself and keep it alive after it is destroyed.
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    let generation = app
        .state::<focus_fullscreen::FocusFullscreen>()
        .resized(MAIN_WINDOW);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(focus_fullscreen::SETTLE).await;
        if !app
            .state::<focus_fullscreen::FocusFullscreen>()
            .is_latest(MAIN_WINDOW, generation)
        {
            return;
        }
        let Ok(fullscreen) = window.is_fullscreen() else {
            return;
        };
        let changed = app.state::<focus_fullscreen::FocusFullscreen>().settle(
            MAIN_WINDOW,
            generation,
            fullscreen,
        );
        if changed
            && (focus_fullscreen::FocusFullscreenChanged { fullscreen })
                .emit_to(&app, MAIN_WINDOW)
                .is_err()
        {
            tracing::warn!("focus_fullscreen_changed could not be emitted");
        }
    });
}

/// Builds the main window.
fn create_main_window<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW)
        .ok_or(tauri::Error::WindowNotFound)?
        .clone();
    let window = guarded_window(app, &config)?.build()?;
    // The close button destroys the window (the app may keep running for the settings window): flush the editors
    // first, like a quit.
    let handle = app.clone();
    window.on_window_event(move |event| match event {
        tauri::WindowEvent::CloseRequested { api, .. } => {
            if let quit::QuitDecision::Hold { token } =
                handle.state::<quit::QuitHold>().request_close(MAIN_WINDOW)
            {
                api.prevent_close();
                hold_close(&handle, MAIN_WINDOW, token);
            }
        }
        tauri::WindowEvent::Resized(_) => watch_fullscreen(&handle),
        tauri::WindowEvent::Destroyed => handle
            .state::<focus_fullscreen::FocusFullscreen>()
            .forget(MAIN_WINDOW),
        _ => {}
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::check_dev_identifier;

    #[test]
    fn debug_builds_need_the_dev_identifier() {
        assert_eq!(check_dev_identifier("com.harvey.dev", true), Ok(()));
        assert!(
            check_dev_identifier("com.harvey", true)
                .unwrap_err()
                .contains("bun run dev")
        );
        assert_eq!(check_dev_identifier("com.harvey", false), Ok(()));
        assert_eq!(check_dev_identifier("com.harvey.dev", false), Ok(()));
    }
}
