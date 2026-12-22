//! Whether a destination is synced with iCloud (FR-129): exports are not encrypted, so Harvey asks first.
//!
//! The rules are plain logic over [`CloudProbe`]. They run on the resolved folder (symlinks followed).

use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;

/// Why an export needs a confirmation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum SyncReason {
    /// In iCloud Drive.
    Icloud,
    /// In a Desktop or Documents folder that iCloud syncs.
    SyncedFolder,
}

/// What the check asks the system. The calls may block.
pub trait CloudProbe: Send + Sync {
    /// The user's home folder.
    fn home(&self) -> Option<PathBuf>;

    /// Whether iCloud syncs `path`; `None` when the system does not answer.
    fn is_ubiquitous(&self, path: &Path) -> Option<bool>;

    /// `path` with its symlinks followed.
    ///
    /// # Errors
    ///
    /// The path does not exist or cannot be read.
    fn resolve(&self, path: &Path) -> io::Result<PathBuf> {
        path.canonicalize()
    }
}

/// Whether to warn before writing in `folder`, a path from [`CloudProbe::resolve`]. The first rule that applies wins:
///
/// 1. at or under `~/Library/Mobile Documents`: iCloud Drive;
/// 2. at or under `~/Desktop` or `~/Documents`, when iCloud syncs that folder;
/// 3. iCloud syncs `folder` itself: iCloud Drive;
/// 4. no warning.
///
/// When in doubt it warns: no answer about a folder at or under Desktop or Documents counts as synced, and so does no
/// answer at all when the home folder is unknown.
pub fn check(folder: &Path, probe: &dyn CloudProbe) -> Option<SyncReason> {
    let home = probe
        .home()
        .map(|home| probe.resolve(&home).unwrap_or(home));
    // One of these may itself be a symlink. A folder that does not resolve is compared as written.
    let under = |relative: &str| {
        let reference = home.as_ref()?.join(relative);
        let reference = probe.resolve(&reference).unwrap_or(reference);
        folder.starts_with(&reference).then_some(reference)
    };
    if under("Library/Mobile Documents").is_some() {
        return Some(SyncReason::Icloud);
    }
    let personal = under("Desktop").or_else(|| under("Documents"));
    if let Some(personal) = &personal
        && probe.is_ubiquitous(personal) != Some(false)
    {
        return Some(SyncReason::SyncedFolder);
    }
    match probe.is_ubiquitous(folder) {
        Some(true) => Some(SyncReason::Icloud),
        Some(false) => None,
        None => (personal.is_some() || home.is_none()).then_some(SyncReason::SyncedFolder),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    /// A system made of three tables: symlinks, answers, and a home. A path without an answer gives `None`.
    struct Fake {
        home: Option<&'static str>,
        links: HashMap<&'static str, &'static str>,
        answers: HashMap<&'static str, bool>,
    }

    impl CloudProbe for Fake {
        fn home(&self) -> Option<PathBuf> {
            self.home.map(PathBuf::from)
        }

        fn is_ubiquitous(&self, path: &Path) -> Option<bool> {
            self.answers.get(path.to_str().unwrap()).copied()
        }

        fn resolve(&self, path: &Path) -> io::Result<PathBuf> {
            let text = path.to_str().unwrap();
            if text.contains("Mobile Documents") {
                return Err(io::ErrorKind::PermissionDenied.into());
            }
            Ok(self.links.get(text).map_or(path, Path::new).to_owned())
        }
    }

    fn fake(answers: &[(&'static str, bool)]) -> Fake {
        Fake {
            home: Some("/Users/a"),
            links: HashMap::new(),
            answers: answers.iter().copied().collect(),
        }
    }

    fn run(folder: &str, probe: &Fake) -> Option<SyncReason> {
        check(Path::new(folder), probe)
    }

    #[test]
    fn mobile_documents_is_icloud_whatever_the_probe_says() {
        let probe = fake(&[]);
        for folder in [
            "/Users/a/Library/Mobile Documents",
            "/Users/a/Library/Mobile Documents/com~apple~CloudDocs/Dossier",
        ] {
            assert_eq!(run(folder, &probe), Some(SyncReason::Icloud), "{folder}");
        }
        let sibling = fake(&[("/Users/a/Library/Mobile Documents 2", false)]);
        assert_eq!(run("/Users/a/Library/Mobile Documents 2", &sibling), None);
    }

    #[test]
    fn a_synced_desktop_or_documents_is_a_synced_folder() {
        let probe = fake(&[
            ("/Users/a/Desktop", true),
            ("/Users/a/Desktop/x", true),
            ("/Users/a/Documents", true),
        ]);
        for folder in [
            "/Users/a/Desktop",
            "/Users/a/Desktop/x",
            "/Users/a/Documents",
            "/Users/a/Documents/x/y",
        ] {
            assert_eq!(
                run(folder, &probe),
                Some(SyncReason::SyncedFolder),
                "{folder}"
            );
        }
    }

    #[test]
    fn a_local_desktop_does_not_warn() {
        let probe = fake(&[
            ("/Users/a/Desktop", false),
            ("/Users/a/Desktop/x", false),
            ("/Users/a/Desktop/shared", true),
        ]);
        assert_eq!(run("/Users/a/Desktop", &probe), None);
        assert_eq!(run("/Users/a/Desktop/x", &probe), None);
        // Rule 3 still applies under it.
        assert_eq!(
            run("/Users/a/Desktop/shared", &probe),
            Some(SyncReason::Icloud)
        );
    }

    #[test]
    fn a_ubiquitous_folder_elsewhere_is_icloud() {
        let probe = fake(&[("/Volumes/x", true), ("/Volumes/y", false)]);
        assert_eq!(run("/Volumes/x", &probe), Some(SyncReason::Icloud));
        assert_eq!(run("/Volumes/y", &probe), None);
    }

    #[test]
    fn no_answer_warns_under_desktop_and_documents_only() {
        let silent = fake(&[]);
        for folder in ["/Users/a/Desktop", "/Users/a/Documents/x"] {
            assert_eq!(run(folder, &silent), Some(SyncReason::SyncedFolder));
        }
        assert_eq!(run("/Volumes/usb", &silent), None);
        assert_eq!(run("/Users/a/Desktop 2", &silent), None);
        // Desktop answers, the folder under it does not.
        let half = fake(&[("/Users/a/Desktop", false)]);
        assert_eq!(
            run("/Users/a/Desktop/x", &half),
            Some(SyncReason::SyncedFolder)
        );
    }

    #[test]
    fn an_unknown_home_warns_unless_the_folder_is_known_to_be_local() {
        let mut probe = fake(&[("/x/local", false), ("/x/cloud", true)]);
        probe.home = None;
        assert_eq!(run("/x/local", &probe), None);
        assert_eq!(run("/x/cloud", &probe), Some(SyncReason::Icloud));
        assert_eq!(run("/x/silent", &probe), Some(SyncReason::SyncedFolder));
    }

    #[test]
    fn a_home_and_a_desktop_behind_symlinks_are_recognised() {
        let mut probe = fake(&[("/Volumes/big/Bureau", true)]);
        probe.links = HashMap::from([
            ("/Users/a", "/Volumes/homes/a"),
            ("/Volumes/homes/a/Desktop", "/Volumes/big/Bureau"),
        ]);
        assert_eq!(
            run("/Volumes/big/Bureau/x", &probe),
            Some(SyncReason::SyncedFolder)
        );
        assert_eq!(
            run("/Volumes/homes/a/Documents", &probe),
            Some(SyncReason::SyncedFolder)
        );
    }

    #[test]
    fn the_default_resolution_follows_symlinks() {
        struct Real;
        impl CloudProbe for Real {
            fn home(&self) -> Option<PathBuf> {
                None
            }
            fn is_ubiquitous(&self, _: &Path) -> Option<bool> {
                None
            }
        }
        let tmp = tempfile::tempdir().unwrap();
        let real = tmp.path().join("real");
        std::fs::create_dir(&real).unwrap();
        let link = tmp.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert_eq!(Real.resolve(&link).unwrap(), real.canonicalize().unwrap());
        assert!(Real.resolve(&tmp.path().join("absent")).is_err());
    }
}
