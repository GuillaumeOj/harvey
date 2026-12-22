//! `link_open` and `navigation_take` (#48), main window only. The scheme allowlist is `harvey_core::links`. No URL
//! reaches a log, at any level.

use harvey_core::harvey_url::HarveyUrl;
use harvey_core::links::{LinkRejected, LinkScheme, check_href};
use tauri::{AppHandle, Runtime, State};

use crate::error::AppError;
use crate::link_opener::{LinkOpener, OpenError};
use crate::navigator::{self, NavigationTarget, Navigator};

/// Logs the refusal by `reason` and returns the error whose i18n key is `key`.
fn rejected(reason: &'static str, key: &'static str) -> AppError {
    tracing::warn!(reason, "link_open.rejected");
    AppError::validation("url", key)
}

fn open<R: Runtime>(
    app: &AppHandle<R>,
    opener: &dyn LinkOpener,
    url: &str,
) -> Result<(), AppError> {
    let invalid = |reason| rejected(reason, "link.invalid");
    let scheme = check_href(url).map_err(|e| match e {
        LinkRejected::SchemeNotAllowed => rejected("scheme_not_allowed", "link.scheme_not_allowed"),
        LinkRejected::Invalid => invalid("invalid"),
    })?;
    match scheme {
        LinkScheme::Harvey => {
            let url = HarveyUrl::parse(url).map_err(|reason| invalid(reason.as_str()))?;
            navigator::navigate(app, url.into());
            Ok(())
        }
        LinkScheme::Https | LinkScheme::Mailto | LinkScheme::Tel => {
            opener.open(url).map_err(|e| match e {
                OpenError::Malformed => invalid("malformed"),
                OpenError::Failed => {
                    tracing::warn!("link_open.failed");
                    AppError::Internal
                }
            })
        }
    }
}

/// Opens a link: `harvey://` in the main window, `https`, `mailto` and `tel` in the default macOS app, nothing else.
/// Not `async`, so Tauri runs it on the main thread, which AppKit and the window calls need.
#[tauri::command]
#[specta::specta]
#[allow(
    clippy::needless_pass_by_value,
    reason = "Tauri passes injected arguments by value"
)]
pub fn link_open(
    app: AppHandle,
    opener: State<'_, Box<dyn LinkOpener>>,
    url: String,
) -> Result<(), AppError> {
    open(&app, opener.inner().as_ref(), &url)
}

/// The page a `harvey://` link asked for, once. `null` when none waits, or during maintenance (it then stays pending).
/// Does not wait for startup.
#[tauri::command]
#[specta::specta]
#[allow(
    clippy::needless_pass_by_value,
    reason = "Tauri passes injected arguments by value"
)]
pub fn navigation_take(
    navigator: State<'_, Navigator>,
) -> Result<Option<NavigationTarget>, AppError> {
    Ok(navigator.take())
}

#[cfg(test)]
mod tests {
    use std::io;
    use std::sync::{Arc, Mutex};

    use harvey_core::harvey_url::HarveyEntity;
    use tauri::Manager;

    use super::*;
    use crate::link_opener::FakeOpener;
    use crate::navigator::tests::{ID, app, finish_setup, record, target};

    fn scheme_not_allowed() -> AppError {
        AppError::validation("url", "link.scheme_not_allowed")
    }

    fn invalid() -> AppError {
        AppError::validation("url", "link.invalid")
    }

    /// Links `link_open` must refuse, with their error.
    fn refused() -> Vec<(String, AppError)> {
        let not_allowed = [
            "".to_owned(),
            "secret.test".to_owned(),
            "//secret.test/".to_owned(),
            "http://secret.test/".to_owned(),
            "file:///secret".to_owned(),
            "javascript:secret()".to_owned(),
            "data:text/html,secret".to_owned(),
            "ftp://secret.test/".to_owned(),
            "ssh://secret.test/".to_owned(),
            "x-apple.systempreferences:secret".to_owned(),
            " https://secret.test/".to_owned(),
            "httpss://secret.test/".to_owned(),
            format!("harvey-dev://matter/{ID}"),
        ];
        let malformed = [
            "https:".to_owned(),
            "https://".to_owned(),
            "https:///secret".to_owned(),
            "https://secret.test/a b".to_owned(),
            "https://secret.test/\n".to_owned(),
            "https:\\\\secret.test".to_owned(),
            format!("https://secret.test/{}", "a".repeat(2048)),
            "mailto:".to_owned(),
            "tel:".to_owned(),
            "harvey://secret".to_owned(),
            format!("harvey://secret/{ID}"),
            format!("harvey://matter/{ID}?secret=1"),
            format!("HARVEY://matter/{ID}"),
        ];
        let not_allowed = not_allowed.map(|url| (url, scheme_not_allowed()));
        let malformed = malformed.map(|url| (url, invalid()));
        not_allowed.into_iter().chain(malformed).collect()
    }

    #[test]
    fn allowed_schemes_reach_the_opener_unchanged() {
        let app = app("com.harvey");
        let opener = FakeOpener::default();
        let urls = [
            "https://exemple.test/a?b=c#d",
            "HTTPS://exemple.test",
            "mailto:a@exemple.test",
            "tel:+33123456789",
        ];
        for url in urls {
            assert_eq!(open(app.handle(), &opener, url), Ok(()), "{url}");
        }
        assert_eq!(opener.opened(), urls);
        assert_eq!(app.state::<Navigator>().take(), None);
    }

    #[test]
    fn nothing_refused_reaches_the_opener_or_the_navigator() {
        let app = app("com.harvey");
        finish_setup(&app);
        let seen = record(&app);
        let opener = FakeOpener::default();
        for (url, error) in refused() {
            assert_eq!(open(app.handle(), &opener, &url), Err(error), "{url:?}");
        }
        assert!(opener.opened().is_empty());
        assert!(seen.lock().unwrap().is_empty());
        assert_eq!(app.state::<Navigator>().take(), None);
    }

    /// Links stored in documents are always `harvey://`, in dev too.
    #[test]
    fn a_harvey_link_navigates_in_both_channels() {
        for identifier in ["com.harvey", "com.harvey.dev"] {
            let app = app(identifier);
            finish_setup(&app);
            let seen = record(&app);
            let opener = FakeOpener::default();
            let url = format!("harvey://client/{ID}");
            assert_eq!(open(app.handle(), &opener, &url), Ok(()));
            assert!(opener.opened().is_empty());
            assert_eq!(seen.lock().unwrap().len(), 1);
            assert_eq!(
                navigation_take(app.state()),
                Ok(Some(target(HarveyEntity::Client, ID)))
            );
            assert_eq!(navigation_take(app.state()), Ok(None));
        }
    }

    #[test]
    fn a_malformed_link_is_invalid_and_a_failed_one_internal() {
        let app = app("com.harvey");
        for (failure, error) in [
            (OpenError::Malformed, invalid()),
            (OpenError::Failed, AppError::Internal),
        ] {
            let opener = FakeOpener::failing(failure);
            assert_eq!(
                open(app.handle(), &opener, "https://exemple.test:abc/"),
                Err(error)
            );
        }
    }

    #[derive(Clone, Default)]
    struct Captured(Arc<Mutex<Vec<u8>>>);

    impl io::Write for Captured {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    /// Everything logged by `run` on this thread, down to `trace`.
    fn logs(run: impl FnOnce()) -> String {
        // `tracing` caches whether a log call is enabled when a thread first reaches it. A parallel test without a
        // subscriber would cache "never" while this one captures: a global one that enables everything prevents it.
        let _ = tracing::subscriber::set_global_default(tracing_subscriber::registry());
        let captured = Captured::default();
        let writer = captured.clone();
        let subscriber = tracing_subscriber::fmt()
            .with_max_level(tracing::Level::TRACE)
            .with_ansi(false)
            .with_writer(move || writer.clone())
            .finish();
        tracing::subscriber::with_default(subscriber, run);
        let bytes = captured.0.lock().unwrap().clone();
        String::from_utf8(bytes).unwrap()
    }

    #[test]
    fn logs_hold_the_reason_and_no_part_of_the_url() {
        let app = app("com.harvey");
        finish_setup(&app);
        let log = logs(|| {
            let opener = FakeOpener::default();
            for (url, _) in refused() {
                let _ = open(app.handle(), &opener, &url);
                navigator::open_urls(app.handle(), [url.as_str()]);
            }
            for failure in [OpenError::Malformed, OpenError::Failed] {
                let opener = FakeOpener::failing(failure);
                let _ = open(app.handle(), &opener, "https://secret.test/");
            }
            let _ = open(app.handle(), &opener, "https://secret.test/");
            let _ = open(app.handle(), &opener, &format!("harvey://matter/{ID}"));
        });
        for line in [
            r#"link_open.rejected reason="scheme_not_allowed""#,
            r#"link_open.rejected reason="invalid""#,
            r#"link_open.rejected reason="malformed""#,
            r#"link_open.rejected reason="entity""#,
            r#"harvey_url.rejected reason="scheme""#,
            r#"harvey_url.rejected reason="query""#,
            "link_open.failed",
        ] {
            assert!(log.contains(line), "missing `{line}` in:\n{log}");
        }
        for part in ["secret", ID, "://", "matter"] {
            assert!(!log.contains(part), "`{part}` is in:\n{log}");
        }
    }
}
