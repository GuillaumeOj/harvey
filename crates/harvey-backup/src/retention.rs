//! Which backups to keep (FR-134, decisions 1 to 3 of #64): all the recent ones, then one a day, then one a month.

use std::collections::HashSet;

use harvey_db::time::{LocalDate, SignedDuration, UtcInstant, local_date_of};
use jiff::tz::TimeZone;

use crate::destination::BackupName;

/// What [`plan_prune`] knows about one file of the folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupMeta {
    pub name: BackupName,
    /// From the backup log. For a file that the log does not know, any guess will do: it is kept.
    pub created_at: UtcInstant,
    /// This Mac's log knows the file as written and read back, and its size is still the logged one. `false` keeps the
    /// file for good: it may be another Mac's, or older than a lost log.
    pub verified: bool,
    /// The log says that the live database was damaged when it was made: it may lack data.
    pub doubtful: bool,
}

/// How far back the backups are kept. Any value is safe here; the ranges of the settings are the caller's to check.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RetentionPolicy {
    /// Every backup that is at most this old, in elapsed hours.
    pub all_hours: u32,
    /// The newest backup of today and of each of this many days before.
    pub daily_days: u32,
    /// The newest backup of this month and of each of this many months before.
    pub monthly_months: u32,
}

/// Every backup given to [`plan_prune`], once, on one side or the other. Both are newest first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrunePlan {
    pub keep: Vec<BackupMeta>,
    pub delete: Vec<BackupMeta>,
}

/// Splits the backups of a folder, whose names are all different, into those to keep and those to delete. It only
/// decides: no clock, no file access.
///
/// A backup is kept if any of these is true:
///
/// - it is not verified;
/// - its date is in the future;
/// - it is at most `all_hours` old;
/// - it is the newest verified one of its local day, and that day is today or one of the `daily_days` before;
/// - it is the newest verified one of its local month, and that month is this one or one of the `monthly_months` before.
///
/// A doubtful backup never takes the place of a sound one: each day and each month has its newest sound one and its newest
/// doubtful one.
///
/// Days and months are those of `time_zone`. Of two backups with the same date, the one with the greater name is the
/// newer.
#[must_use]
pub fn plan_prune(
    backups: impl IntoIterator<Item = BackupMeta>,
    now: UtcInstant,
    time_zone: &TimeZone,
    policy: &RetentionPolicy,
) -> PrunePlan {
    let mut backups: Vec<_> = backups.into_iter().collect();
    backups.sort_by(|a, b| (b.created_at, &b.name).cmp(&(a.created_at, &a.name)));

    let today = local_date_of(now, time_zone);
    let mut days_seen = HashSet::new();
    let mut months_seen = HashSet::new();
    let (keep, delete) = backups.into_iter().partition(|backup| {
        if !backup.verified {
            return true;
        }
        let day = local_date_of(backup.created_at, time_zone);
        // Both, whatever the first one says: newest first, so the first one seen is the newest.
        let is_newest_of_day = days_seen.insert((backup.doubtful, day));
        let is_newest_of_month = months_seen.insert((backup.doubtful, month_number(day)));

        // Negative in the future.
        let age = now
            .as_timestamp()
            .duration_since(backup.created_at.as_timestamp());
        age <= SignedDuration::from_hours(policy.all_hours.into())
            || is_newest_of_day && days_between(day, today) <= i64::from(policy.daily_days)
            || is_newest_of_month
                && month_number(today) - month_number(day) <= i64::from(policy.monthly_months)
    });
    PrunePlan { keep, delete }
}

fn days_between(from: LocalDate, to: LocalDate) -> i64 {
    (to.as_date() - from.as_date()).get_days().into()
}

/// Months since year 0.
fn month_number(day: LocalDate) -> i64 {
    let day = day.as_date();
    i64::from(day.year()) * 12 + i64::from(day.month()) - 1
}

#[cfg(test)]
mod tests;
