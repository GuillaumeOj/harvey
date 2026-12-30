//! Where the live database and the device-local settings live. Constants and pure path logic only: nothing here
//! creates, opens or locks a file.

use std::ffi::{OsStr, OsString};
use std::fmt;
use std::path::{Component, Path, PathBuf};

use crate::error::DbError;

pub const APP_GROUP_SUFFIX_RELEASE: &str = "com.harvey";
pub const APP_GROUP_SUFFIX_DEV: &str = "com.harvey.dev";
/// Team ID used by development builds that did not set `HARVEY_TEAM_ID`. #116 must refuse it when signing.
pub const DEV_PLACEHOLDER_TEAM_ID: &str = "0000000000";

pub const DATABASE_FILE: &str = "harvey.sqlite";
pub const MAINTENANCE_LOCK_FILE: &str = "maintenance.lock";
pub const HIGH_WATER_MARK_LOCK_FILE: &str = "high-water-mark.lock";
pub const APP_LOCK_FILE: &str = "harvey-app.lock";
pub const SNAPSHOTS_DIR: &str = "snapshots";
/// Work files of `harvey-backup` (plaintext snapshots): always inside the local container, never `$TMPDIR`.
pub const TMP_DIR: &str = "tmp";
pub const HIGH_WATER_MARK_FILE: &str = "high-water-mark.json";
/// The backup log of `harvey-backup`. Outside the database, so that a restore does not touch it.
pub const BACKUP_LOG_FILE: &str = "backup-log.json";
pub const LOCAL_SETTINGS_FILE: &str = "local.json";

const DATA_DIR_VAR: &str = "HARVEY_DATA_DIR";
const LOCAL_DIR_VAR: &str = "HARVEY_LOCAL_DIR";
const TEAM_ID: &str = env!("HARVEY_RESOLVED_TEAM_ID");

/// Production or development isolation: separate App Group, separate directories.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Channel {
    Release,
    Dev,
}

impl Channel {
    /// Build-time channel. Must match the rule in `build.rs`.
    #[must_use]
    pub const fn current() -> Self {
        if cfg!(any(debug_assertions, feature = "dev-ids")) {
            Self::Dev
        } else {
            Self::Release
        }
    }

    #[must_use]
    pub const fn suffix(self) -> &'static str {
        match self {
            Self::Release => APP_GROUP_SUFFIX_RELEASE,
            Self::Dev => APP_GROUP_SUFFIX_DEV,
        }
    }
}

/// Target OS as seen by the resolution rules (so they can be tested on Linux).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    MacOs,
    Other,
}

impl Os {
    #[must_use]
    pub const fn current() -> Self {
        if cfg!(target_os = "macos") {
            Self::MacOs
        } else {
            Self::Other
        }
    }
}

/// The environment overrides, read once.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Env {
    pub data_dir: Option<OsString>,
    pub local_dir: Option<OsString>,
}

impl Env {
    #[must_use]
    pub fn from_process() -> Self {
        Self {
            data_dir: std::env::var_os(DATA_DIR_VAR),
            local_dir: std::env::var_os(LOCAL_DIR_VAR),
        }
    }
}

/// The live database directory and the files that sit next to it.
#[derive(Clone, PartialEq, Eq)]
pub struct DataDir {
    dir: PathBuf,
    container_root: PathBuf,
}

/// No path (NFR-02), so whatever holds a `DataDir` can derive `Debug`.
impl fmt::Debug for DataDir {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("DataDir").finish_non_exhaustive()
    }
}

impl DataDir {
    /// From the environment, the real home and the build-time channel and Team ID.
    pub fn resolve() -> Result<Self, DbError> {
        let home = real_home()?;
        resolve_with(
            &Env::from_process(),
            &home,
            Channel::current(),
            TEAM_ID,
            Os::current(),
        )
    }

    /// An explicit directory (the widget's App Group URL, tests). Same checks as an override.
    pub fn from_path(dir: impl Into<PathBuf>) -> Result<Self, DbError> {
        Self::from_path_with(&dir.into(), &real_home()?)
    }

    fn from_path_with(dir: &Path, home: &Path) -> Result<Self, DbError> {
        let dir = checked_dir(dir.as_os_str())?;
        refuse_icloud(&dir, home)?;
        Ok(Self {
            container_root: dir.clone(),
            dir,
        })
    }

    #[must_use]
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// The App Group container (`…/Group Containers/<TeamID>.<group>`); equals `dir()` when overridden.
    #[must_use]
    pub fn container_root(&self) -> &Path {
        &self.container_root
    }

    #[must_use]
    pub fn database(&self) -> PathBuf {
        self.dir.join(DATABASE_FILE)
    }

    #[must_use]
    pub fn maintenance_lock(&self) -> PathBuf {
        self.dir.join(MAINTENANCE_LOCK_FILE)
    }

    #[must_use]
    pub fn app_lock(&self) -> PathBuf {
        self.dir.join(APP_LOCK_FILE)
    }

    #[must_use]
    pub fn snapshots_dir(&self) -> PathBuf {
        self.dir.join(SNAPSHOTS_DIR)
    }

    #[must_use]
    pub fn tmp_dir(&self) -> PathBuf {
        self.dir.join(TMP_DIR)
    }

    #[must_use]
    pub fn high_water_mark(&self) -> PathBuf {
        self.dir.join(HIGH_WATER_MARK_FILE)
    }

    #[must_use]
    pub fn backup_log(&self) -> PathBuf {
        self.dir.join(BACKUP_LOG_FILE)
    }

    /// Whether `path` is the container or inside it, also through symlinks. `path` need not exist.
    #[must_use]
    pub fn contains(&self, path: &Path) -> bool {
        is_inside(path, &self.container_root)
    }

    /// Held for the time of one change of [`high_water_mark`](Self::high_water_mark).
    #[must_use]
    pub fn high_water_mark_lock(&self) -> PathBuf {
        self.dir.join(HIGH_WATER_MARK_LOCK_FILE)
    }
}

/// Device-local settings directory (not synced, not in the App Group).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalDir {
    dir: PathBuf,
}

impl LocalDir {
    pub fn resolve() -> Result<Self, DbError> {
        let home = real_home()?;
        resolve_local_with(
            &Env::from_process(),
            &home,
            Channel::current(),
            Os::current(),
        )
    }

    /// An explicit directory (tests). It must be an absolute path, as an override.
    pub fn from_path(dir: impl Into<PathBuf>) -> Result<Self, DbError> {
        Ok(Self {
            dir: checked_dir(dir.into().as_os_str())?,
        })
    }

    #[must_use]
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    #[must_use]
    pub fn local_settings(&self) -> PathBuf {
        self.dir.join(LOCAL_SETTINGS_FILE)
    }

    /// Whether `path` is this directory or inside it, also through symlinks. `path` need not exist.
    #[must_use]
    pub fn contains(&self, path: &Path) -> bool {
        is_inside(path, &self.dir)
    }
}

/// The whole data directory decision. `home` is the real home (never `$HOME`).
pub fn resolve_with(
    env: &Env,
    home: &Path,
    channel: Channel,
    team_id: &str,
    os: Os,
) -> Result<DataDir, DbError> {
    if let Some(over) = non_empty(env.data_dir.as_deref()) {
        return DataDir::from_path_with(Path::new(over), home);
    }
    if os != Os::MacOs {
        return Err(DbError::DataDirInvalid);
    }
    let home = checked_dir(home.as_os_str())?;
    let container_root = home
        .join("Library")
        .join("Group Containers")
        .join(format!("{team_id}.{}", channel.suffix()));
    let dir = container_root.join("Harvey");
    refuse_icloud(&dir, &home)?;
    Ok(DataDir {
        dir,
        container_root,
    })
}

pub fn resolve_local_with(
    env: &Env,
    home: &Path,
    channel: Channel,
    os: Os,
) -> Result<LocalDir, DbError> {
    if let Some(over) = non_empty(env.local_dir.as_deref()) {
        return LocalDir::from_path(over);
    }
    if os != Os::MacOs {
        return Err(DbError::DataDirInvalid);
    }
    let home = checked_dir(home.as_os_str())?;
    Ok(LocalDir {
        dir: home
            .join("Library")
            .join("Application Support")
            .join(channel.suffix()),
    })
}

fn non_empty(v: Option<&OsStr>) -> Option<&OsStr> {
    v.filter(|v| !v.is_empty())
}

/// Absolute path, lexically normalised (`.` and `..` removed). Does not require it to exist.
fn checked_dir(p: &OsStr) -> Result<PathBuf, DbError> {
    let p = Path::new(p);
    if !p.is_absolute() {
        return Err(DbError::DataDirInvalid);
    }
    Ok(normalize(p))
}

fn normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            // `..` at the root stays at the root.
            Component::ParentDir => {
                if matches!(out.components().next_back(), Some(Component::Normal(_))) {
                    out.pop();
                }
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// The folder that Finder shows as iCloud Drive. It need not exist.
#[must_use]
pub fn icloud_drive_root(home: &Path) -> PathBuf {
    home.join("Library")
        .join("Mobile Documents")
        .join("com~apple~CloudDocs")
}

/// Whether `path` is where macOS keeps the iCloud Drive of `home`, or under it, also through a link. It need not exist.
#[must_use]
pub fn is_in_icloud_drive(path: &Path, home: &Path) -> bool {
    is_inside(path, &home.join("Library").join("Mobile Documents"))
}

/// FR-129: refuse a directory in iCloud Drive.
fn refuse_icloud(dir: &Path, home: &Path) -> Result<(), DbError> {
    if is_in_icloud_drive(dir, home) {
        return Err(DbError::DataDirInICloud);
    }
    Ok(())
}

/// Whether `path` is `dir` or under it, lexically or once symlinks of the longest existing ancestors are resolved.
fn is_inside(path: &Path, dir: &Path) -> bool {
    let (path, dir) = (normalize(path), normalize(dir));
    path.starts_with(&dir) || canonical_with_tail(&path).starts_with(canonical_with_tail(&dir))
}

/// Canonicalises the longest existing ancestor and re-appends the part that does not exist yet.
fn canonical_with_tail(p: &Path) -> PathBuf {
    let mut tail = Vec::new();
    let mut cur = p;
    loop {
        if let Ok(real) = cur.canonicalize() {
            return tail.iter().rev().fold(real, |acc, part| acc.join(part));
        }
        match (cur.parent(), cur.file_name()) {
            (Some(parent), Some(name)) => {
                tail.push(name);
                cur = parent;
            }
            _ => return p.to_path_buf(),
        }
    }
}

/// The user's real home directory from the password database, never `$HOME` (a sandboxed widget's `$HOME` is its
/// extension container; ADR-004).
#[allow(unsafe_code)] // The one FFI call of this module; the workspace rule (#17) denies unsafe elsewhere.
pub fn real_home() -> Result<PathBuf, DbError> {
    use std::os::unix::ffi::OsStringExt;

    let mut buf = vec![0u8; 1024];
    loop {
        // SAFETY: `passwd` is plain data, so a zeroed value is valid. `buf` is live and `buf.len()` bytes long for
        // the call. `result` and `pw_dir` are only read after `getpwuid_r` returned 0 with a non-null `result`;
        // `pw_dir` then points into `buf` (NUL-terminated) and is copied out before `buf` is dropped or resized.
        let (rc, dir) = unsafe {
            let mut pwd: libc::passwd = std::mem::zeroed();
            let mut result: *mut libc::passwd = std::ptr::null_mut();
            let rc = libc::getpwuid_r(
                libc::getuid(),
                &mut pwd,
                buf.as_mut_ptr().cast(),
                buf.len(),
                &mut result,
            );
            let dir = (rc == 0 && !result.is_null() && !pwd.pw_dir.is_null())
                .then(|| std::ffi::CStr::from_ptr(pwd.pw_dir).to_bytes().to_vec());
            (rc, dir)
        };
        match (rc, dir) {
            (libc::ERANGE, _) if buf.len() < 1 << 20 => buf.resize(buf.len() * 4, 0),
            (0, Some(dir)) if !dir.is_empty() => {
                let home = PathBuf::from(OsString::from_vec(dir));
                return if home.is_absolute() {
                    Ok(home)
                } else {
                    Err(DbError::DataDirInvalid)
                };
            }
            _ => return Err(DbError::DataDirInvalid),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOME: &str = "/Users/test";

    fn env(data: Option<&str>, local: Option<&str>) -> Env {
        Env {
            data_dir: data.map(Into::into),
            local_dir: local.map(Into::into),
        }
    }

    fn data(e: &Env, ch: Channel, os: Os) -> Result<DataDir, DbError> {
        resolve_with(e, Path::new(HOME), ch, "ABCDE12345", os)
    }

    #[test]
    fn production_and_dev_paths() {
        let rel = data(&env(None, None), Channel::Release, Os::MacOs).unwrap();
        assert_eq!(
            rel.dir(),
            Path::new("/Users/test/Library/Group Containers/ABCDE12345.com.harvey/Harvey")
        );
        assert_eq!(
            rel.container_root(),
            Path::new("/Users/test/Library/Group Containers/ABCDE12345.com.harvey")
        );
        let dev = data(&env(None, None), Channel::Dev, Os::MacOs).unwrap();
        assert_eq!(
            dev.dir(),
            Path::new("/Users/test/Library/Group Containers/ABCDE12345.com.harvey.dev/Harvey")
        );
        let ph = resolve_with(
            &env(None, None),
            Path::new(HOME),
            Channel::Dev,
            DEV_PLACEHOLDER_TEAM_ID,
            Os::MacOs,
        );
        assert!(
            ph.unwrap()
                .dir()
                .starts_with("/Users/test/Library/Group Containers/0000000000.com.harvey.dev")
        );
    }

    #[test]
    fn file_names() {
        let d = data(&env(Some("/data/h"), None), Channel::Dev, Os::Other).unwrap();
        assert_eq!(d.database(), Path::new("/data/h/harvey.sqlite"));
        assert_eq!(d.maintenance_lock(), Path::new("/data/h/maintenance.lock"));
        assert_eq!(d.app_lock(), Path::new("/data/h/harvey-app.lock"));
        assert_eq!(d.snapshots_dir(), Path::new("/data/h/snapshots"));
        assert_eq!(d.tmp_dir(), Path::new("/data/h/tmp"));
        assert_eq!(
            d.high_water_mark(),
            Path::new("/data/h/high-water-mark.json")
        );
        assert_eq!(d.backup_log(), Path::new("/data/h/backup-log.json"));
        assert_eq!(
            d.high_water_mark_lock(),
            Path::new("/data/h/high-water-mark.lock")
        );
    }

    #[test]
    fn override_wins_and_is_normalised() {
        let d = data(
            &env(Some("/tmp/./a/../b//"), None),
            Channel::Release,
            Os::MacOs,
        )
        .unwrap();
        assert_eq!(d.dir(), Path::new("/tmp/b"));
        assert_eq!(d.container_root(), d.dir());
        let d = data(&env(Some("/../../x"), None), Channel::Release, Os::Other).unwrap();
        assert_eq!(d.dir(), Path::new("/x"));
    }

    #[test]
    fn invalid_overrides() {
        for bad in ["relative/dir", ".", "~/x"] {
            let r = data(&env(Some(bad), None), Channel::Dev, Os::MacOs);
            assert_eq!(r, Err(DbError::DataDirInvalid), "{bad}");
        }
    }

    #[test]
    fn empty_override_is_ignored() {
        let d = data(&env(Some(""), None), Channel::Dev, Os::MacOs).unwrap();
        assert!(d.dir().ends_with("ABCDE12345.com.harvey.dev/Harvey"));
        assert_eq!(
            data(&env(Some(""), None), Channel::Dev, Os::Other),
            Err(DbError::DataDirInvalid)
        );
    }

    #[test]
    fn no_override_off_macos_is_invalid() {
        assert_eq!(
            data(&env(None, None), Channel::Dev, Os::Other),
            Err(DbError::DataDirInvalid)
        );
        assert_eq!(
            data(&env(None, None), Channel::Release, Os::Other),
            Err(DbError::DataDirInvalid)
        );
    }

    #[test]
    fn relative_home_is_invalid() {
        let r = resolve_with(
            &env(None, None),
            Path::new("home"),
            Channel::Dev,
            "ABCDE12345",
            Os::MacOs,
        );
        assert_eq!(r, Err(DbError::DataDirInvalid));
    }

    #[test]
    fn icloud_lexical() {
        let home = Path::new("/Users/test");
        assert!(is_in_icloud_drive(&icloud_drive_root(home), home));
        let md = "/Users/test/Library/Mobile Documents";
        for p in [
            md.to_owned(),
            format!("{md}/com~apple~CloudDocs/Harvey"),
            format!("{md}/x/../y"),
        ] {
            let r = data(&env(Some(&p), None), Channel::Dev, Os::MacOs);
            assert_eq!(r, Err(DbError::DataDirInICloud), "{p}");
        }
        let r = DataDir::from_path_with(Path::new(&format!("{md}/a")), Path::new(HOME));
        assert_eq!(r, Err(DbError::DataDirInICloud));
        // A sibling that merely shares the prefix is fine.
        let ok = data(
            &env(Some("/Users/test/Library/Mobile Documents2/x"), None),
            Channel::Dev,
            Os::MacOs,
        );
        assert!(ok.is_ok());
    }

    #[test]
    fn icloud_through_symlink() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().canonicalize().unwrap();
        let icloud = home.join("Library/Mobile Documents/com~apple~CloudDocs");
        std::fs::create_dir_all(&icloud).unwrap();
        let link = home.join("elsewhere");
        std::os::unix::fs::symlink(&icloud, &link).unwrap();
        // The target does not exist yet: the longest existing ancestor is canonicalised.
        let over = link.join("Harvey/db");
        let r = resolve_with(
            &env(over.to_str(), None),
            &home,
            Channel::Dev,
            "ABCDE12345",
            Os::MacOs,
        );
        assert_eq!(r, Err(DbError::DataDirInICloud));
        // A real directory outside iCloud passes.
        let plain = home.join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        let ok = DataDir::from_path_with(&plain.join("Harvey"), &home).unwrap();
        assert_eq!(ok.dir(), plain.join("Harvey"));
    }

    #[test]
    fn what_is_in_icloud_drive() {
        let home = tempfile::tempdir().unwrap();
        let drive = home.path().join("Library/Mobile Documents");
        let folder = drive.join("com~apple~CloudDocs/Harvey Backups");
        std::fs::create_dir_all(&folder).unwrap();
        let link = home.path().join("link");
        std::os::unix::fs::symlink(&folder, &link).unwrap();
        for inside in [
            &drive,
            &folder,
            &folder.join("gone"),
            &link,
            &link.join("gone"),
        ] {
            assert!(is_in_icloud_drive(inside, home.path()));
        }
        for outside in ["Library", "Library/Mobile Documents 2", "gone"] {
            assert!(!is_in_icloud_drive(&home.path().join(outside), home.path()));
        }
    }

    #[test]
    fn what_is_inside_the_harvey_directories() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let container = root.join("container");
        let data = DataDir {
            dir: container.join("Harvey"),
            container_root: container.clone(),
        };
        let local = LocalDir {
            dir: root.join("local"),
        };
        std::fs::create_dir_all(container.join("Harvey/tmp")).unwrap();
        let link = root.join("link");
        std::os::unix::fs::symlink(&container, &link).unwrap();
        for inside in [
            container.clone(),
            container.join("other"),
            root.join("elsewhere/../container/Harvey"),
            link.clone(),
            link.join("Harvey/tmp"),
            link.join("missing/folder"),
        ] {
            assert!(data.contains(&inside), "{inside:?}");
            assert!(!local.contains(&inside), "{inside:?}");
        }
        for outside in [root.clone(), root.join("container2"), local.dir.clone()] {
            assert!(!data.contains(&outside), "{outside:?}");
        }
        assert!(local.contains(&root.join("local/x")));
    }

    #[test]
    fn from_path_checks() {
        let home = Path::new(HOME);
        assert_eq!(
            DataDir::from_path_with(Path::new("rel"), home),
            Err(DbError::DataDirInvalid)
        );
        assert_eq!(
            DataDir::from_path_with(Path::new(""), home),
            Err(DbError::DataDirInvalid)
        );
        let d = DataDir::from_path_with(Path::new("/a/./b"), home).unwrap();
        assert_eq!(
            (d.dir(), d.container_root()),
            (Path::new("/a/b"), Path::new("/a/b"))
        );
        assert!(DataDir::from_path("/definitely/not/icloud").is_ok());
    }

    #[test]
    fn local_dir() {
        let home = Path::new(HOME);
        let l = resolve_local_with(&env(None, None), home, Channel::Release, Os::MacOs).unwrap();
        assert_eq!(
            l.dir(),
            Path::new("/Users/test/Library/Application Support/com.harvey")
        );
        assert_eq!(
            l.local_settings(),
            Path::new("/Users/test/Library/Application Support/com.harvey/local.json")
        );
        let l = resolve_local_with(&env(None, None), home, Channel::Dev, Os::MacOs).unwrap();
        assert_eq!(
            l.dir(),
            Path::new("/Users/test/Library/Application Support/com.harvey.dev")
        );
        let l =
            resolve_local_with(&env(None, Some("/x/./y")), home, Channel::Dev, Os::Other).unwrap();
        assert_eq!(l.dir(), Path::new("/x/y"));
        let r = resolve_local_with(&env(None, Some("rel")), home, Channel::Dev, Os::MacOs);
        assert_eq!(r, Err(DbError::DataDirInvalid));
        let l = resolve_local_with(&env(None, Some("")), home, Channel::Dev, Os::MacOs).unwrap();
        assert!(l.dir().ends_with("com.harvey.dev"));
        let r = resolve_local_with(&env(None, None), home, Channel::Dev, Os::Other);
        assert_eq!(r, Err(DbError::DataDirInvalid));
        // FR-129 is about the live database only.
        let md = "/Users/test/Library/Mobile Documents/x";
        assert!(resolve_local_with(&env(None, Some(md)), home, Channel::Dev, Os::MacOs).is_ok());
    }

    #[test]
    fn channel_and_team_id() {
        let expected = if cfg!(any(debug_assertions, feature = "dev-ids")) {
            Channel::Dev
        } else {
            Channel::Release
        };
        assert_eq!(Channel::current(), expected);
        assert_eq!(Channel::Release.suffix(), "com.harvey");
        assert_eq!(Channel::Dev.suffix(), "com.harvey.dev");
        assert_eq!(TEAM_ID.len(), 10);
        assert_eq!(Os::current() == Os::MacOs, cfg!(target_os = "macos"));
    }

    #[test]
    fn real_home_is_absolute() {
        assert!(real_home().unwrap().is_absolute());
    }

    #[test]
    fn process_resolution_does_not_panic() {
        let _ = Env::from_process();
        let _ = DataDir::resolve();
        let _ = LocalDir::resolve();
    }
}
