//! The two kinds of file that Harvey writes to a backup folder. Nothing else there is ever listed, changed or deleted.

use std::ffi::OsStr;
use std::fmt;
use std::str::FromStr;

use harvey_db::id::Id;
use harvey_db::time::UtcInstant;
use jiff::civil::DateTime;
use jiff::tz::TimeZone;
use serde::{Deserialize, Serialize};

pub(crate) const PREFIX: &str = "Harvey-";
const SUFFIX: &str = ".harvey-backup";
const PARTIAL_PREFIX: &str = ".Harvey-";
const PARTIAL_SUFFIX: &str = ".partial";
/// Digits of the highest `-n`.
const MAX_COPY_DIGITS: usize = 6;

/// `Harvey-YYYYMMDD-HHMMSS.harvey-backup` in local time, or with `-2`, `-3`, … before the extension when the name was
/// taken. Parsing accepts exactly that, so a name never leads to another folder.
///
/// The order is the chronological one, as far as local times allow. `Debug` hides the name (NFR-02).
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(into = "String", try_from = "String")]
pub struct BackupName {
    /// To the second.
    local: DateTime,
    /// 1 when the name has no `-n`.
    copy: u32,
}

/// Not the exact name of a backup file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("invalid backup file name")]
pub struct BackupNameInvalid;

impl BackupName {
    /// The name of a backup made at `created_at`, as read on a clock in `time_zone`.
    #[must_use]
    pub fn new(created_at: UtcInstant, time_zone: &TimeZone) -> Self {
        let local = time_zone.to_datetime(created_at.as_timestamp());
        // Zero is a valid fraction of any second.
        let local = local.with().subsec_nanosecond(0).build().unwrap_or(local);
        Self { local, copy: 1 }
    }

    /// The next name to try when this one is taken: `-2`, then `-3`, …
    pub(crate) fn next(&self) -> Self {
        Self {
            local: self.local,
            copy: self.copy + 1,
        }
    }

    /// The file name itself. Never log it.
    #[must_use]
    pub fn file_name(&self) -> String {
        self.with_prefix(PREFIX)
    }

    /// The same, with something else than `Harvey-` first.
    pub(crate) fn with_prefix(&self, prefix: &str) -> String {
        let stamp = self.local.strftime("%Y%m%d-%H%M%S");
        if self.copy == 1 {
            format!("{prefix}{stamp}{SUFFIX}")
        } else {
            format!("{prefix}{stamp}-{}{SUFFIX}", self.copy)
        }
    }

    /// The instant that the name says, if it was written in `time_zone`: a guess, for a file that the log does not
    /// know. A time that happens twice, or never, is read as jiff's `compatible` does.
    #[must_use]
    pub fn created_at(&self, time_zone: &TimeZone) -> UtcInstant {
        time_zone
            .to_ambiguous_timestamp(self.local)
            .compatible()
            .ok()
            .and_then(|at| UtcInstant::from_timestamp(at).ok())
            // The first or last day that dates can hold.
            .unwrap_or(UtcInstant::MIN)
    }

    pub(super) fn from_os(name: &OsStr) -> Option<Self> {
        name.to_str()?.parse().ok()
    }
}

impl FromStr for BackupName {
    type Err = BackupNameInvalid;

    fn from_str(name: &str) -> Result<Self, BackupNameInvalid> {
        parse(name).ok_or(BackupNameInvalid)
    }
}

fn parse(name: &str) -> Option<BackupName> {
    let mut parts = name.strip_prefix(PREFIX)?.strip_suffix(SUFFIX)?.split('-');
    let (date, time, copy) = (parts.next()?, parts.next()?, parts.next());
    if parts.next().is_some() || date.len() != 8 || time.len() != 6 {
        return None;
    }
    let (date, time) = (digits(date)?, digits(time)?);
    let two = |n: u32| i8::try_from(n % 100).ok();
    let local = DateTime::new(
        i16::try_from(date / 10_000).ok()?,
        two(date / 100)?,
        two(date)?,
        two(time / 10_000)?,
        two(time / 100)?,
        two(time)?,
        0,
    )
    .ok()?;
    let copy = match copy {
        None => 1,
        Some(copy) if copy.len() <= MAX_COPY_DIGITS && !copy.starts_with('0') => {
            digits(copy).filter(|n| *n >= 2)?
        }
        Some(_) => return None,
    };
    Some(BackupName { local, copy })
}

/// ASCII digits only: `parse` alone would accept a sign.
fn digits(text: &str) -> Option<u32> {
    if text.bytes().all(|b| b.is_ascii_digit()) {
        text.parse().ok()
    } else {
        None
    }
}

impl TryFrom<String> for BackupName {
    type Error = BackupNameInvalid;

    fn try_from(name: String) -> Result<Self, BackupNameInvalid> {
        name.parse()
    }
}

impl From<BackupName> for String {
    fn from(name: BackupName) -> Self {
        name.file_name()
    }
}

/// No name.
impl fmt::Debug for BackupName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BackupName").finish_non_exhaustive()
    }
}

/// A new `.Harvey-<uuid>.partial`: the name of a file being written, or of the leftover of a crash.
pub(super) fn random_partial_name() -> String {
    format!("{PARTIAL_PREFIX}{}{PARTIAL_SUFFIX}", Id::new())
}

/// Exactly the names of [`random_partial_name`]: an [`Id`] has one text form.
pub(super) fn is_partial_name(name: &OsStr) -> bool {
    name.to_str()
        .and_then(|name| name.strip_prefix(PARTIAL_PREFIX))
        .and_then(|name| name.strip_suffix(PARTIAL_SUFFIX))
        .is_some_and(|id| id.parse::<Id>().is_ok())
}

#[cfg(test)]
mod tests {
    use harvey_db::time::fixtures::paris;

    use super::*;

    fn at(text: &str) -> UtcInstant {
        text.parse().unwrap()
    }

    #[test]
    fn names_are_in_local_time() {
        let name = BackupName::new(at("2026-12-01T23:30:45.987Z"), &paris());
        assert_eq!(name.file_name(), "Harvey-20261202-003045.harvey-backup");
        assert_eq!(
            name.next().file_name(),
            "Harvey-20261202-003045-2.harvey-backup"
        );
        assert_eq!(
            name.next().next().file_name(),
            "Harvey-20261202-003045-3.harvey-backup"
        );
        let name = BackupName::new(at("2026-12-01T23:30:45.987Z"), &TimeZone::UTC);
        assert_eq!(name.file_name(), "Harvey-20261201-233045.harvey-backup");
    }

    #[test]
    fn names_are_read_back() {
        for text in [
            "Harvey-20261202-003045.harvey-backup",
            "Harvey-20261202-003045-2.harvey-backup",
            "Harvey-20240229-235959-10.harvey-backup",
            "Harvey-00010101-000000-999999.harvey-backup",
        ] {
            let name: BackupName = text.parse().unwrap();
            assert_eq!(name.file_name(), text);
            assert_eq!(BackupName::from_os(OsStr::new(text)), Some(name.clone()));
            let json = serde_json::to_string(&name).unwrap();
            assert_eq!(serde_json::from_str::<BackupName>(&json).unwrap(), name);
        }
        let new = BackupName::new(at("2026-12-01T23:30:45.987Z"), &paris());
        assert_eq!(new.file_name().parse(), Ok(new));
    }

    #[test]
    fn near_misses_are_refused() {
        for text in [
            "",
            "Harvey-.harvey-backup",
            "Harvey-20261202.harvey-backup",
            "Harvey-20261202-003045",
            "Harvey-20261202-003045.harvey-backup ",
            "Harvey-20261202-003045.harvey-backup.icloud",
            " Harvey-20261202-003045.harvey-backup",
            ".Harvey-20261202-003045.harvey-backup",
            "harvey-20261202-003045.harvey-backup",
            "Harvey-20261202-003045.Harvey-Backup",
            "Harvey-20261202-003045 2.harvey-backup",
            "Harvey-20261202-003045-.harvey-backup",
            "Harvey-20261202-003045-0.harvey-backup",
            "Harvey-20261202-003045-1.harvey-backup",
            "Harvey-20261202-003045-02.harvey-backup",
            "Harvey-20261202-003045-+2.harvey-backup",
            "Harvey-20261202-003045-2-2.harvey-backup",
            "Harvey-20261202-003045-1000000.harvey-backup",
            "Harvey-20261302-003045.harvey-backup",
            "Harvey-20260229-003045.harvey-backup",
            "Harvey-20261202-243045.harvey-backup",
            "Harvey-20261202-003060.harvey-backup",
            "Harvey-2026120-0030450.harvey-backup",
            "Harvey-+2026120-003045.harvey-backup",
            "Harvey-２0261202-003045.harvey-backup",
            "../Harvey-20261202-003045.harvey-backup",
            "Harvey-20261202-003045/../x.harvey-backup",
        ] {
            assert_eq!(text.parse::<BackupName>(), Err(BackupNameInvalid), "{text}");
        }
    }

    #[test]
    fn the_order_is_chronological() {
        let names = [
            "Harvey-20261201-235959.harvey-backup",
            "Harvey-20261202-003045.harvey-backup",
            "Harvey-20261202-003045-2.harvey-backup",
            "Harvey-20261202-003045-10.harvey-backup",
            "Harvey-20261202-003046.harvey-backup",
        ]
        .map(|name| name.parse::<BackupName>().unwrap());
        assert!(names.is_sorted());
    }

    #[test]
    fn the_instant_is_guessed_from_the_name() {
        let read = |name: &str, tz: &TimeZone| name.parse::<BackupName>().unwrap().created_at(tz);
        let name = "Harvey-20261202-003045.harvey-backup";
        assert_eq!(read(name, &paris()), at("2026-12-01T23:30:45.000Z"));
        assert_eq!(read(name, &TimeZone::UTC), at("2026-12-02T00:30:45.000Z"));
        // Twice: the first one. Never: after the gap.
        let twice = "Harvey-20261025-023000.harvey-backup";
        assert_eq!(read(twice, &paris()), at("2026-10-25T00:30:00.000Z"));
        let never = "Harvey-20260329-023000.harvey-backup";
        assert_eq!(read(never, &paris()), at("2026-03-29T01:30:00.000Z"));
        let too_far = "Harvey-99991231-235959.harvey-backup";
        assert_eq!(read(too_far, &TimeZone::UTC), UtcInstant::MIN);
    }

    #[test]
    fn partial_names_are_strict() {
        let name = random_partial_name();
        assert!(is_partial_name(OsStr::new(&name)));
        let id = "0190a5c0-0000-7000-8000-00000000000a";
        assert!(is_partial_name(OsStr::new(&format!(
            ".Harvey-{id}.partial"
        ))));
        for text in [
            ".Harvey-.partial".to_owned(),
            ".Harvey-x.partial".to_owned(),
            format!("Harvey-{id}.partial"),
            format!(".Harvey-{id}.partial2"),
            format!(".Harvey-{}.partial", id.to_uppercase()),
            format!(".Harvey-{}.partial", id.replace('-', "")),
            format!(".Harvey-{{{id}}}.partial"),
        ] {
            assert!(!is_partial_name(OsStr::new(&text)), "{text}");
        }
    }
}
