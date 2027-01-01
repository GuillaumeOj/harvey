//! What the folder and save panels of the e2e test build answer instead of opening (ADR-005, `docs/testing-e2e.md`):
//! nothing can click a native panel. A chosen path stays in Rust, as with the real panels: never logged.

use std::ffi::OsString;
use std::path::PathBuf;

/// The folder that the panels answer, read at each panel. Unset or empty: they are cancelled.
#[cfg(feature = "e2e")]
const PICK_PATH_ENV: &str = "HARVEY_E2E_PICK_PATH";

/// The answer of the folder panel when [`PICK_PATH_ENV`] is `value`.
pub(crate) fn folder_answer(value: Option<OsString>) -> Option<PathBuf> {
    value.filter(|value| !value.is_empty()).map(PathBuf::from)
}

/// The answer of the save panel that proposes `default_name`.
pub(crate) fn file_answer(value: Option<OsString>, default_name: &str) -> Option<PathBuf> {
    folder_answer(value).map(|folder| folder.join(default_name))
}

/// [`PICK_PATH_ENV`] as it is now.
#[cfg(feature = "e2e")]
pub(crate) fn pick_path() -> Option<OsString> {
    std::env::var_os(PICK_PATH_ENV)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    fn value(text: &str) -> Option<OsString> {
        Some(text.into())
    }

    #[test]
    fn the_panels_answer_the_folder() {
        assert_eq!(folder_answer(value("/a/b")), Some("/a/b".into()));
        assert_eq!(
            file_answer(value("/a/b"), "key.txt").as_deref(),
            Some(Path::new("/a/b/key.txt"))
        );
    }

    #[test]
    fn unset_or_empty_cancels_the_panels() {
        for none in [None, value("")] {
            assert_eq!(folder_answer(none.clone()), None);
            assert_eq!(file_answer(none, "key.txt"), None);
        }
    }
}
