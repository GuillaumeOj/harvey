//! SPIKE(#27): where `spike.sqlite` lives, and path redaction for logs.
//!
//! Order: `HARVEY_DATA_DIR` (tests, dev) → the real home from `getpwuid_r(getuid())` (never
//! `$HOME`, never the cwd) + `Library/Group Containers/<TeamID>.com.harvey.dev/Harvey`. The team ID
//! comes from `HARVEY_TEAM_ID` at build time and is never committed.

use std::ffi::{CStr, OsStr, OsString};
use std::fmt;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};

/// Environment override of the data directory (same name as the #31 connection factory).
pub const DATA_DIR_ENV: &str = "HARVEY_DATA_DIR";
/// Spike database file name.
pub const DB_FILE: &str = "spike.sqlite";
/// Dev App Group suffix (SPEC §6.5); the prod group is `<TeamID>.com.harvey`.
pub const GROUP_SUFFIX: &str = ".com.harvey.dev";

/// Team ID compiled in from `HARVEY_TEAM_ID`, if any.
pub fn team_id() -> Option<&'static str> {
    option_env!("HARVEY_TEAM_ID").filter(|t| !t.is_empty())
}

/// `<TeamID>.com.harvey.dev`, if a team ID was compiled in.
pub fn group_id() -> Option<String> {
    team_id().map(|t| format!("{t}{GROUP_SUFFIX}"))
}

/// Where the path came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// `HARVEY_DATA_DIR`.
    EnvOverride,
    /// The App Group container under the real home.
    GroupContainer,
}

impl Source {
    /// Name for logs.
    pub fn word(self) -> &'static str {
        match self {
            Self::EnvOverride => "env-override",
            Self::GroupContainer => "group-container",
        }
    }
}

/// Resolved location of the spike database.
#[derive(Debug, Clone)]
pub struct DbPath {
    /// Path of `spike.sqlite`.
    pub db: PathBuf,
    /// How it was resolved.
    pub source: Source,
}

impl DbPath {
    /// Directory that holds `spike.sqlite` (`…/Harvey`).
    pub fn dir(&self) -> &Path {
        self.db.parent().unwrap_or(Path::new("/"))
    }

    /// The path for logs.
    pub fn redacted(&self) -> Redacted {
        match self.source {
            Source::EnvOverride => Redacted(format!("${DATA_DIR_ENV}/{DB_FILE}")),
            Source::GroupContainer => redact(&self.db),
        }
    }
}

/// Why the path could not be resolved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PathError {
    /// No `HARVEY_DATA_DIR` and no team ID compiled in.
    NoTeamId,
    /// `getpwuid_r` gave no home directory.
    NoHome,
}

impl PathError {
    /// Name for logs.
    pub fn word(self) -> &'static str {
        match self {
            Self::NoTeamId => "no-team-id",
            Self::NoHome => "no-home",
        }
    }
}

/// Resolves the spike database path. Never touches the file system.
pub fn resolve() -> Result<DbPath, PathError> {
    if let Some(dir) = std::env::var_os(DATA_DIR_ENV).filter(|d| !d.is_empty()) {
        return Ok(DbPath {
            db: PathBuf::from(dir).join(DB_FILE),
            source: Source::EnvOverride,
        });
    }
    let group = group_id().ok_or(PathError::NoTeamId)?;
    let home = real_user().ok_or(PathError::NoHome)?.home;
    Ok(DbPath {
        db: group_dir(&home, &group).join("Harvey").join(DB_FILE),
        source: Source::GroupContainer,
    })
}

/// `<home>/Library/Group Containers/<group>`.
pub fn group_dir(home: &Path, group: &str) -> PathBuf {
    home.join("Library").join("Group Containers").join(group)
}

/// The account running this process, from the user database.
#[derive(Debug, Clone)]
pub struct RealUser {
    /// Home directory (`pw_dir`).
    pub home: PathBuf,
    /// Login name (`pw_name`); only used to mask it in logs.
    pub name: OsString,
}

/// Reads the current user's entry with `getpwuid_r(getuid())`.
#[allow(unsafe_code)]
pub fn real_user() -> Option<RealUser> {
    let mut buf = vec![0 as libc::c_char; 16 * 1024];
    let mut pwd = std::mem::MaybeUninit::<libc::passwd>::uninit();
    let mut result: *mut libc::passwd = std::ptr::null_mut();
    // SAFETY: `pwd`, `buf` and `result` are valid for writes, and `buf.len()` is the real buffer
    // size. On success, `result` points at `pwd`, whose string fields point into `buf`.
    let rc = unsafe {
        libc::getpwuid_r(
            libc::getuid(),
            pwd.as_mut_ptr(),
            buf.as_mut_ptr(),
            buf.len(),
            &raw mut result,
        )
    };
    if rc != 0 || result.is_null() {
        return None;
    }
    // SAFETY: `result` is non-null, so `getpwuid_r` filled `pwd`.
    let pwd = unsafe { pwd.assume_init() };
    if pwd.pw_dir.is_null() || pwd.pw_name.is_null() {
        return None;
    }
    // SAFETY: both fields are non-null C strings stored in `buf`, which outlives these borrows.
    let (dir, name) = unsafe { (CStr::from_ptr(pwd.pw_dir), CStr::from_ptr(pwd.pw_name)) };
    Some(RealUser {
        home: PathBuf::from(OsStr::from_bytes(dir.to_bytes())),
        name: OsStr::from_bytes(name.to_bytes()).to_owned(),
    })
}

/// A path safe to log: home → `~`, user name → `<user>`, team ID → `<TeamID>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Redacted(String);

impl fmt::Display for Redacted {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// Masks the home directory, the user name and the team ID in `path`.
pub fn redact(path: &Path) -> Redacted {
    redact_with(path, real_user().as_ref(), team_id())
}

fn redact_with(path: &Path, user: Option<&RealUser>, team: Option<&str>) -> Redacted {
    // `$HOME` too, in case it differs from the getpwuid home (containers, CI).
    let env_home = std::env::var_os("HOME")
        .filter(|h| h.len() > 1)
        .map(PathBuf::from);
    let rest = user
        .and_then(|u| path.strip_prefix(&u.home).ok())
        .or_else(|| env_home.as_deref().and_then(|h| path.strip_prefix(h).ok()));
    let mut text = match rest {
        Some(rest) if rest.as_os_str().is_empty() => "~".to_owned(),
        Some(rest) => format!("~/{}", rest.to_string_lossy()),
        None => path.to_string_lossy().into_owned(),
    };
    // Team ID first: a user name that is a substring of it would otherwise leave part of it.
    if let Some(team) = team.filter(|t| !t.is_empty()) {
        text = text.replace(team, "<TeamID>");
    }
    if let Some(name) = user
        .map(|u| u.name.to_string_lossy())
        .filter(|n| !n.is_empty())
    {
        text = text.replace(name.as_ref(), "<user>");
    }
    Redacted(text)
}

/// Redacts each entry of a `PATH`-like list.
pub fn redact_path_list(list: &OsStr) -> Redacted {
    let user = real_user();
    let parts: Vec<String> = std::env::split_paths(list)
        .map(|p| redact_with(&p, user.as_ref(), team_id()).0)
        .collect();
    Redacted(parts.join(":"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn user() -> RealUser {
        RealUser {
            home: PathBuf::from("/Users/alice"),
            name: OsString::from("alice"),
        }
    }

    #[test]
    fn redacts_home_user_and_team() {
        let p = Path::new(
            "/Users/alice/Library/Group Containers/ABCDE12345.com.harvey.dev/Harvey/spike.sqlite",
        );
        assert_eq!(
            redact_with(p, Some(&user()), Some("ABCDE12345")).0,
            "~/Library/Group Containers/<TeamID>.com.harvey.dev/Harvey/spike.sqlite"
        );
        assert_eq!(
            redact_with(Path::new("/Users/alice"), Some(&user()), None).0,
            "~"
        );
        assert_eq!(
            redact_with(Path::new("/opt/alice/bin"), Some(&user()), None).0,
            "/opt/<user>/bin"
        );
        assert_eq!(
            redact_with(Path::new("/usr/bin"), Some(&user()), None).0,
            "/usr/bin"
        );
        let upper = RealUser {
            home: PathBuf::from("/Users/CDE"),
            name: OsString::from("CDE"),
        };
        assert_eq!(
            redact_with(Path::new("/x/ABCDE12345"), Some(&upper), Some("ABCDE12345")).0,
            "/x/<TeamID>"
        );
    }

    #[test]
    fn group_dir_shape() {
        assert_eq!(
            group_dir(Path::new("/h"), "T.com.harvey.dev"),
            PathBuf::from("/h/Library/Group Containers/T.com.harvey.dev")
        );
    }

    #[test]
    fn real_user_has_a_home() {
        assert!(real_user().is_some_and(|u| u.home.is_absolute()));
    }
}
