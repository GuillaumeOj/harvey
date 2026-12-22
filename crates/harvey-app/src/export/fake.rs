//! The fakes of the export, for `fake-platform` and every OS but macOS. Variables read once, at startup:
//!
//! | Variable | Value | Unset |
//! | --- | --- | --- |
//! | `HARVEY_FAKE_EXPORT_FOLDER` | The folder every panel answers | Every panel is cancelled |
//! | `HARVEY_FAKE_EXPORT_HOME` | The home folder of the iCloud check | The real one |
//! | `HARVEY_FAKE_EXPORT_UBIQUITOUS` | What the system says of every folder: `yes`, `no`, `unknown` | `no` |
//!
//! For the `synced_folder` warning, set the folder to `<home>/Desktop` and the answer to `yes`; for `icloud`, set the
//! folder outside Desktop and Documents. « Afficher dans le Finder » does nothing.

use std::path::{Path, PathBuf};

use harvey_core::backup::export::ExportFormat;

use super::destination::CloudProbe;
use super::picker::{DestinationPicker, PanelRequest, PickFuture, Revealer};
use crate::error::AppError;

pub const FOLDER_ENV: &str = "HARVEY_FAKE_EXPORT_FOLDER";
pub const HOME_ENV: &str = "HARVEY_FAKE_EXPORT_HOME";
pub const UBIQUITOUS_ENV: &str = "HARVEY_FAKE_EXPORT_UBIQUITOUS";

/// The panels, the iCloud probe and the Finder, with fixed answers.
#[derive(Clone)]
pub struct FakePlatform {
    /// What every panel answers; `None` cancels it.
    pub folder: Option<PathBuf>,
    pub home: Option<PathBuf>,
    pub ubiquitous: Option<bool>,
}

impl std::fmt::Debug for FakePlatform {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FakePlatform").finish_non_exhaustive()
    }
}

impl FakePlatform {
    pub fn from_env() -> Self {
        let path = |name: &str| {
            std::env::var_os(name)
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
        };
        Self {
            folder: path(FOLDER_ENV),
            home: path(HOME_ENV).or_else(|| harvey_db::real_home().ok()),
            ubiquitous: ubiquitous(std::env::var(UBIQUITOUS_ENV).ok().as_deref()),
        }
    }
}

/// An unrecognised value counts as `no`, with a warning naming the variable only.
fn ubiquitous(value: Option<&str>) -> Option<bool> {
    match value {
        None | Some("no") => Some(false),
        Some("yes") => Some(true),
        Some("unknown") => None,
        Some(_) => {
            tracing::warn!(var = UBIQUITOUS_ENV, "unrecognised value; using no");
            Some(false)
        }
    }
}

impl DestinationPicker for FakePlatform {
    fn pick(&self, request: PanelRequest) -> PickFuture<'_> {
        let picked = self.folder.as_ref().map(|folder| match request.format {
            ExportFormat::Json => folder.join(request.name),
            ExportFormat::Csv => folder.clone(),
        });
        Box::pin(async move { Ok(picked) })
    }
}

impl CloudProbe for FakePlatform {
    fn home(&self) -> Option<PathBuf> {
        self.home.clone()
    }

    fn is_ubiquitous(&self, _: &Path) -> Option<bool> {
        self.ubiquitous
    }
}

impl Revealer for FakePlatform {
    fn reveal(&self, _: &Path) -> Result<(), AppError> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_ubiquitous_variable_is_no_by_default() {
        assert_eq!(ubiquitous(None), Some(false));
        assert_eq!(ubiquitous(Some("no")), Some(false));
        assert_eq!(ubiquitous(Some("yes")), Some(true));
        assert_eq!(ubiquitous(Some("unknown")), None);
        assert_eq!(ubiquitous(Some("oui")), Some(false));
    }

    #[test]
    fn the_environment_gives_a_home() {
        // The variables are unset in tests, or set by whoever runs them.
        let fake = FakePlatform::from_env();
        assert!(fake.home().is_some());
        assert_eq!(format!("{fake:?}"), "FakePlatform { .. }");
    }
}
