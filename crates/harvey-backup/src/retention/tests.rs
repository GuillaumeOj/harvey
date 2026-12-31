use harvey_db::time::fixtures::{DST_END, DST_START, MIDNIGHT_CROSSINGS, paris};
use harvey_db::time::{Clock, FakeClock, SignedDuration};
use proptest::prelude::*;

use super::*;

const MS_PER_HOUR: i64 = 3_600_000;
const DEFAULT: RetentionPolicy = policy(48, 30, 12);
const SMALLEST: RetentionPolicy = policy(1, 1, 1);

const fn policy(all_hours: u32, daily_days: u32, monthly_months: u32) -> RetentionPolicy {
    RetentionPolicy {
        all_hours,
        daily_days,
        monthly_months,
    }
}

/// The `n`th file. Every name has the same date, which must not matter.
fn meta(n: usize, created_at: UtcInstant, verified: bool) -> BackupMeta {
    let name = format!("Harvey-20200101-000000-{}.harvey-backup", n + 2);
    BackupMeta {
        name: name.parse().unwrap(),
        created_at,
        verified,
        doubtful: false,
    }
}

fn doubtful(n: usize, created_at: UtcInstant) -> BackupMeta {
    BackupMeta {
        doubtful: true,
        ..meta(n, created_at, true)
    }
}

fn after(instant: UtcInstant, ms: i64) -> UtcInstant {
    instant
        .checked_add(SignedDuration::from_millis(ms))
        .unwrap()
}

fn local(text: &str) -> UtcInstant {
    FakeClock::at_local(text).now()
}

fn names(backups: &[BackupMeta]) -> HashSet<BackupName> {
    backups.iter().map(|b| b.name.clone()).collect()
}

/// Which of the verified backups made at `dates` are kept, in the order given.
fn kept(clock: &FakeClock, policy: &RetentionPolicy, dates: &[UtcInstant]) -> Vec<bool> {
    let backups: Vec<_> = dates
        .iter()
        .enumerate()
        .map(|(n, at)| meta(n, *at, true))
        .collect();
    let plan = plan_prune(backups.clone(), clock.now(), &clock.time_zone(), policy);
    let keep = names(&plan.keep);
    backups.iter().map(|b| keep.contains(&b.name)).collect()
}

/// Checks a table of local dates in Paris, each with whether it is kept.
#[track_caller]
fn check(now: &str, policy: &RetentionPolicy, table: &[(&str, bool)]) {
    let dates: Vec<_> = table.iter().map(|(at, _)| local(at)).collect();
    let kept = kept(&FakeClock::at_local(now), policy, &dates);
    let got: Vec<_> = table.iter().map(|(at, _)| *at).zip(kept).collect();
    assert_eq!(got, table);
}

#[test]
fn nothing_to_plan() {
    let now = local("2026-12-01T12:00:00");
    let plan = plan_prune([], now, &paris(), &DEFAULT);
    assert!(plan.keep.is_empty() && plan.delete.is_empty());
}

#[test]
fn the_default_policy() {
    check(
        "2026-12-31T12:00:00",
        &DEFAULT,
        &[
            // At most 48 h.
            ("2026-12-31T11:00:00", true),
            ("2026-12-31T10:00:00", true),
            ("2026-12-29T12:00:00", true),
            // Then one a day.
            ("2026-12-29T11:59:59", false),
            ("2026-12-28T23:00:00", true),
            ("2026-12-28T22:00:00", false),
            // 30 days before today, the newest of that day only.
            ("2026-12-01T23:59:59", true),
            ("2026-12-01T00:00:00", false),
            // Then one a month, whatever its day.
            ("2026-11-30T08:00:00", true),
            ("2026-11-29T08:00:00", false),
            ("2026-10-02T08:00:00", true),
            ("2026-10-01T08:00:00", false),
            // 12 months before this one.
            ("2025-12-01T00:00:00", true),
            ("2025-11-30T23:59:59", false),
        ],
    );
}

#[test]
fn the_smallest_policy() {
    check(
        "2026-12-15T12:00:00",
        &SMALLEST,
        &[
            ("2026-12-15T11:30:00", true),
            ("2026-12-15T11:00:00", true),
            ("2026-12-15T10:59:59", false),
            ("2026-12-14T20:00:00", true),
            ("2026-12-14T19:00:00", false),
            ("2026-12-13T20:00:00", false),
            ("2026-11-02T20:00:00", true),
            ("2026-11-01T20:00:00", false),
            ("2026-10-31T20:00:00", false),
        ],
    );
}

#[test]
fn the_limit_in_hours_is_exact() {
    let clock = FakeClock::at_local("2026-12-15T23:00:00");
    let limit = after(clock.now(), -MS_PER_HOUR);
    // The first one is today's: without it, the others would be.
    let dates = [clock.now(), limit, after(limit, -1)];
    assert_eq!(kept(&clock, &SMALLEST, &dates), [true, true, false]);
}

#[test]
fn around_midnight() {
    for crossing in MIDNIGHT_CROSSINGS {
        // Past the hours, on the second day after the crossing: it is the limit of one day before.
        let clock = FakeClock::new(after(crossing.midnight, 40 * MS_PER_HOUR));
        let last_ms = after(crossing.midnight, -1);
        let dates = [
            after(crossing.midnight, 1),
            crossing.midnight,
            last_ms,
            after(last_ms, -60_000),
        ];
        let two_days = kept(&clock, &policy(1, 2, 0), &dates);
        // 23:59 is the newest of its day, 00:00 is not the newest of the next.
        assert_eq!(two_days, [true, false, true, false], "{}", crossing.name);
        let one_day = kept(&clock, &policy(1, 1, 0), &dates);
        assert_eq!(one_day, [true, false, false, false], "{}", crossing.name);
    }
}

#[test]
fn hours_are_elapsed_ones_when_the_clock_changes() {
    for change in [DST_START, DST_END] {
        // 48 hours, although the local time of day differs. Newer ones take the day and the month.
        let clock = FakeClock::new(after(change, 12 * MS_PER_HOUR));
        let limit = after(clock.now(), -48 * MS_PER_HOUR);
        let newer = after(limit, 1);
        let dates = [clock.now(), newer, limit, after(limit, -1)];
        assert_eq!(kept(&clock, &DEFAULT, &dates), [true, true, true, false]);
    }
}

#[test]
fn days_of_23_and_25_hours_count_as_one() {
    for (now, limit) in [
        ("2026-03-30T12:00:00", "2026-03-28"),
        ("2026-10-26T12:00:00", "2026-10-24"),
    ] {
        let day = |time: &str| format!("{limit}T{time}");
        let (last, first) = (day("23:59:59"), day("00:00:00"));
        check(
            now,
            &policy(1, 2, 0),
            &[(now, true), (&last, true), (&first, false)],
        );
        check(now, &policy(1, 1, 0), &[(now, true), (&last, false)]);
    }
}

#[test]
fn an_hour_that_happens_twice_is_in_order() {
    // 02:50 the first time, then 02:10 the second time, which is later.
    let clock = FakeClock::at_local("2026-10-26T12:00:00");
    let first = after(DST_END, -10 * 60_000);
    let second = after(DST_END, 10 * 60_000);
    let kept = kept(&clock, &policy(1, 1, 0), &[clock.now(), first, second]);
    assert_eq!(kept, [true, false, true]);
}

#[test]
fn months_of_any_length() {
    // One month before 31 March is February, all of it.
    check(
        "2026-03-31T12:00:00",
        &SMALLEST,
        &[
            ("2026-03-31T11:30:00", true),
            ("2026-02-28T23:59:59", true),
            ("2026-02-28T12:00:00", false),
            ("2026-02-01T00:00:00", false),
            ("2026-01-31T23:59:59", false),
        ],
    );
    // A leap year.
    check(
        "2028-03-01T12:00:00",
        &SMALLEST,
        &[
            ("2028-02-29T10:00:00", true),
            ("2028-02-28T10:00:00", false),
            ("2028-01-31T10:00:00", false),
        ],
    );
}

#[test]
fn the_year_changes() {
    check(
        "2027-01-01T00:30:00",
        &SMALLEST,
        &[
            ("2027-01-01T00:00:00", true),
            ("2026-12-31T23:00:00", true),
            ("2026-12-31T22:00:00", false),
            ("2026-12-30T23:00:00", false),
            ("2026-11-30T23:00:00", false),
        ],
    );
}

#[test]
fn days_are_those_of_the_current_time_zone() {
    let clock = FakeClock::at_local("2026-12-20T12:00:00");
    // 23:30 and 00:30 in Paris; the same day in UTC, 22:30 and 23:30.
    let dates = [local("2026-12-10T23:30:00"), local("2026-12-11T00:30:00")];
    let policy = policy(1, 30, 0);
    assert_eq!(kept(&clock, &policy, &dates), [true, true]);
    clock.set_time_zone(TimeZone::UTC);
    assert_eq!(kept(&clock, &policy, &dates), [false, true]);
}

#[test]
fn of_two_equal_dates_the_greater_name_is_the_newer() {
    let now = local("2026-12-20T12:00:00");
    let at = local("2026-12-10T12:00:00");
    // -9 and -10: numbers, not text.
    let (small, great) = (meta(7, at, true), meta(8, at, true));
    for backups in [
        [small.clone(), great.clone()],
        [great.clone(), small.clone()],
    ] {
        let plan = plan_prune(backups, now, &paris(), &DEFAULT);
        assert_eq!(
            (plan.keep, plan.delete),
            (vec![great.clone()], vec![small.clone()])
        );
    }
}

#[test]
fn unverified_files_are_kept_and_take_no_place() {
    let now = local("2026-12-20T12:00:00");
    let backups = [
        meta(0, local("2026-12-10T12:00:00"), false),
        meta(1, local("2026-12-10T11:00:00"), true),
        meta(2, local("2026-12-10T10:00:00"), true),
        meta(3, local("2001-01-01T10:00:00"), false),
    ];
    let plan = plan_prune(backups.clone(), now, &paris(), &DEFAULT);
    let [newer, verified, older, old] = backups;
    assert_eq!(plan.keep, [newer, verified, old]);
    assert_eq!(plan.delete, [older]);
}

#[test]
fn a_doubtful_backup_takes_no_sound_ones_place() {
    let now = local("2026-12-20T12:00:00");
    // One day past the hours, then one of an earlier month.
    let backups = [
        doubtful(0, local("2026-12-10T14:00:00")),
        doubtful(1, local("2026-12-10T13:00:00")),
        meta(2, local("2026-12-10T10:00:00"), true),
        meta(3, local("2026-12-10T09:00:00"), true),
        doubtful(4, local("2026-10-20T14:00:00")),
        meta(5, local("2026-10-20T10:00:00"), true),
        doubtful(6, local("2026-10-19T10:00:00")),
    ];
    let plan = plan_prune(backups.clone(), now, &paris(), &DEFAULT);
    let [
        d,
        d_older,
        sound,
        sound_older,
        month_d,
        month_sound,
        month_d_older,
    ] = backups;
    assert_eq!(plan.keep, [d, sound, month_d, month_sound]);
    assert_eq!(plan.delete, [d_older, sound_older, month_d_older]);
}

#[test]
fn extreme_dates_and_policies_do_not_panic() {
    let ends = [UtcInstant::MIN, UtcInstant::MAX];
    let largest = policy(u32::MAX, u32::MAX, u32::MAX);
    for now in ends {
        for tz in [TimeZone::UTC, paris(), jiff::tz::offset(-12).to_time_zone()] {
            for policy in [policy(0, 0, 0), DEFAULT, largest] {
                let backups = ends.map(|at| meta(0, at, true));
                let plan = plan_prune(backups, now, &tz, &policy);
                assert_eq!(plan.keep.len() + plan.delete.len(), 2);
                assert!(plan.keep.iter().any(|b| b.created_at == now));
            }
        }
    }
    let clock = FakeClock::new(UtcInstant::MAX);
    assert_eq!(kept(&clock, &DEFAULT, &ends), [false, true]);
    assert_eq!(kept(&clock, &largest, &ends), [true, true]);
}

/// From three days in the future to four years ago, with many on the same days.
fn backups() -> impl Strategy<Value = Vec<(i64, bool, bool)>> {
    let minutes = prop_oneof![
        -4_320..10_000_i64,
        -4_320..100_000_i64,
        -4_320..2_100_000_i64
    ];
    let made = (
        minutes,
        prop::bool::weighted(0.8),
        prop::bool::weighted(0.2),
    );
    prop::collection::vec(made, 0..60)
}

fn policies() -> impl Strategy<Value = RetentionPolicy> {
    let small = (0..100_u32, 0..40_u32, 0..15_u32);
    let any = (any::<u32>(), any::<u32>(), any::<u32>());
    prop_oneof![4 => small, 1 => any].prop_map(|(hours, days, months)| policy(hours, days, months))
}

fn time_zones() -> impl Strategy<Value = TimeZone> {
    prop::sample::select(vec![
        paris(),
        TimeZone::UTC,
        jiff::tz::offset(14).to_time_zone(),
        jiff::tz::offset(-11).to_time_zone(),
    ])
}

/// Two years, so that both clock changes and every month end come up.
fn nows() -> impl Strategy<Value = UtcInstant> {
    (0..1_051_200_i64).prop_map(|minute| after(local("2026-01-01T00:00:00"), minute * 60_000))
}

proptest! {
    #[test]
    fn the_rules_hold(
        made in backups(),
        now in nows(),
        later_minutes in 0..200_000_i64,
        tz in time_zones(),
        policy in policies(),
    ) {
        let backups: Vec<_> = made
            .iter()
            .enumerate()
            .map(|(n, (minutes, verified, doubtful))| BackupMeta {
                doubtful: *doubtful,
                ..meta(n, after(now, -minutes * 60_000), *verified)
            })
            .collect();
        let plan = plan_prune(backups.clone(), now, &tz, &policy);
        let keep = names(&plan.keep);

        // `keep` and `delete` split the input.
        let mut split = [&plan.keep[..], &plan.delete].concat();
        split.sort_by(|a, b| a.name.cmp(&b.name));
        prop_assert_eq!(&split, &backups);

        // Written another way than the code: each backup against all the others.
        let date = |b: &BackupMeta| tz.to_datetime(b.created_at.as_timestamp()).date();
        let today = tz.to_datetime(now.as_timestamp()).date();
        let first_day = today.checked_sub(jiff::Span::new().days(i64::from(policy.daily_days.min(5_000)))).unwrap();
        let first_month = today
            .first_of_month()
            .checked_sub(jiff::Span::new().months(i64::from(policy.monthly_months.min(500))))
            .unwrap();
        for backup in &backups {
            let is_newest = |same: &dyn Fn(&BackupMeta) -> bool| {
                backups
                    .iter()
                    .filter(|b| b.verified && b.doubtful == backup.doubtful && same(b))
                    .all(|b| (b.created_at, &b.name) <= (backup.created_at, &backup.name))
            };
            let day = date(backup);
            let of_day = day >= first_day && is_newest(&|b| date(b) == day);
            let of_month =
                day >= first_month && is_newest(&|b| date(b).first_of_month() == day.first_of_month());
            let age_ms = now.as_millisecond() - backup.created_at.as_millisecond();
            let is_recent = age_ms <= i64::from(policy.all_hours) * MS_PER_HOUR;
            let want = !backup.verified || is_recent || of_day || of_month;
            prop_assert_eq!(keep.contains(&backup.name), want);
        }

        // Without the doubtful ones, the same sound ones are kept.
        let sound: Vec<_> = backups.iter().filter(|b| !b.doubtful).cloned().collect();
        let alone = plan_prune(sound, now, &tz, &policy);
        let kept_sound: Vec<_> = plan.keep.iter().filter(|b| !b.doubtful).cloned().collect();
        prop_assert_eq!(alone.keep, kept_sound);

        // Again: nothing more.
        let again = plan_prune(plan.keep.clone(), now, &tz, &policy);
        prop_assert_eq!(&again.keep, &plan.keep);
        // Later: what was deleted would not have been kept anyway.
        let later = after(now, later_minutes * 60_000);
        let pruned_twice = plan_prune(plan.keep, later, &tz, &policy);
        let pruned_once = plan_prune(backups, later, &tz, &policy);
        prop_assert_eq!(pruned_twice.keep, pruned_once.keep);
    }
}
