//! What the native panels show, and the traits over them.

use std::fmt;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;

use harvey_core::UtcInstant;
use harvey_core::backup::export::ExportFormat;
use jiff::tz::TimeZone;

use crate::error::AppError;

/// The native strings of one panel (`design/export-ux.md` §4). Like the menu labels, they live in Rust.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PanelStrings {
    /// The message, also the title.
    pub message: &'static str,
    /// The default button.
    pub prompt: &'static str,
    /// The label of the name field (save panel only).
    pub name_label: Option<&'static str>,
}

const JSON_PANEL: PanelStrings = PanelStrings {
    message: "Choisissez où enregistrer l’export. Ce fichier ne sera pas chiffré.",
    prompt: "Exporter",
    name_label: Some("Enregistrer sous\u{a0}:"),
};

const CSV_PANEL: PanelStrings = PanelStrings {
    message: "Choisissez un dossier\u{a0}: Harvey y créera un sous-dossier avec les fichiers CSV. Ils ne seront pas \
              chiffrés.",
    prompt: "Exporter ici",
    name_label: None,
};

/// One panel to open: a save panel for JSON, a folder panel for CSV.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PanelRequest {
    pub format: ExportFormat,
    /// The default file name (JSON), or the name of the folder Harvey creates in the picked one (CSV).
    pub name: String,
}

impl PanelRequest {
    /// The panel for `format`, with a name made from the local date and time of `now`.
    pub fn new(format: ExportFormat, now: UtcInstant, tz: &TimeZone) -> Self {
        let local = tz.to_datetime(now.as_timestamp());
        let extension = match format {
            ExportFormat::Json => ".json",
            ExportFormat::Csv => "",
        };
        Self {
            format,
            name: format!(
                "Harvey-export-{:04}{:02}{:02}-{:02}{:02}{:02}{extension}",
                local.year(),
                local.month(),
                local.day(),
                local.hour(),
                local.minute(),
                local.second()
            ),
        }
    }

    pub fn strings(&self) -> PanelStrings {
        match self.format {
            ExportFormat::Json => JSON_PANEL,
            ExportFormat::Csv => CSV_PANEL,
        }
    }
}

/// What a panel answers: the file to write (JSON) or the folder to write in (CSV); `None` when the user cancelled.
pub type PickFuture<'a> =
    Pin<Box<dyn Future<Output = Result<Option<PathBuf>, AppError>> + Send + 'a>>;

/// Asks the user where to export.
pub trait DestinationPicker: Send + Sync {
    fn pick(&self, request: PanelRequest) -> PickFuture<'_>;
}

/// Shows a file in the Finder.
pub trait Revealer: Send + Sync {
    /// # Errors
    ///
    /// `Internal`: the request could not be handed to the system.
    fn reveal(&self, path: &Path) -> Result<(), AppError>;
}

/// Where an export goes. `Debug` hides the path.
#[derive(Clone, PartialEq, Eq)]
pub struct Destination {
    /// The folder to write in, symlinks followed: the one that was checked.
    pub folder: PathBuf,
    /// The file (JSON) or the folder (CSV) to create in it.
    pub name: String,
    pub format: ExportFormat,
    /// Whether `name` was taken when the user picked it (JSON): the panel asked, so it may be replaced. A file that
    /// comes later may not.
    pub replace: bool,
}

impl fmt::Debug for Destination {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Destination")
            .field("format", &self.format)
            .finish_non_exhaustive()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(format: ExportFormat) -> PanelRequest {
        let now: UtcInstant = "2026-12-22T23:30:05.000Z".parse().unwrap();
        PanelRequest::new(format, now, &TimeZone::fixed(jiff::tz::offset(1)))
    }

    #[test]
    fn names_carry_the_local_date_and_time() {
        assert_eq!(
            request(ExportFormat::Json).name,
            "Harvey-export-20261223-003005.json"
        );
        assert_eq!(
            request(ExportFormat::Csv).name,
            "Harvey-export-20261223-003005"
        );
    }

    #[test]
    fn strings_follow_the_catalog_typography() {
        for format in [ExportFormat::Json, ExportFormat::Csv] {
            let strings = request(format).strings();
            for text in [strings.message, strings.prompt]
                .into_iter()
                .chain(strings.name_label)
            {
                assert!(!text.contains('\''), "{text}");
                assert!(!text.contains(" :"), "{text}");
                assert!(!text.contains("  "), "{text}");
            }
        }
        assert_eq!(
            request(ExportFormat::Csv).strings().message,
            "Choisissez un dossier\u{a0}: Harvey y créera un sous-dossier avec les fichiers CSV. Ils ne seront pas chiffrés."
        );
    }

    #[test]
    fn debug_hides_the_destination() {
        let destination = Destination {
            folder: "/Users/dupont".into(),
            name: "secret.json".into(),
            format: ExportFormat::Json,
            replace: false,
        };
        assert_eq!(
            format!("{destination:?}"),
            "Destination { format: Json, .. }"
        );
    }
}
