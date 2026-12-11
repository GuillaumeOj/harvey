//! Named instants for time-zone tests, all in `Europe/Paris` (`FakeClock`'s default zone) in 2026.
//!
//! In 2026, Paris switches to summer time (CET +01:00 → CEST +02:00) on 29 March at 02:00 local, which becomes
//! 03:00, and back on 25 October at 03:00 local, which becomes 02:00 (02:00–02:59 happen twice). Both switches
//! happen at 01:00 UTC. Each constant's docs give its local reading; the tests of `harvey-db` check them against the
//! time zone database.

use jiff::tz::TimeZone;

use super::{LocalDate, UtcInstant};

/// `Europe/Paris`.
///
/// # Panics
///
/// If the time zone database has no `Europe/Paris` (a broken test machine).
#[must_use]
pub fn paris() -> TimeZone {
    TimeZone::get("Europe/Paris").expect("the time zone database has Europe/Paris")
}

/// DST start, `2026-03-29T01:00:00.000Z`: local 01:59:59.999 (+01:00) is followed by 03:00:00.000 (+02:00).
pub const DST_START: UtcInstant = UtcInstant::from_millisecond_unchecked(1_774_746_000_000);

/// Local `2026-03-29T02:30:00`, which does not exist (the gap), resolved the `compatible` way: the later reading,
/// 03:30 (+02:00) = `2026-03-29T01:30:00.000Z`.
pub const DST_START_GAP_0230: UtcInstant =
    UtcInstant::from_millisecond_unchecked(1_774_747_800_000);

/// DST end, `2026-10-25T01:00:00.000Z`: local 02:59:59.999 (+02:00) is followed by 02:00:00.000 (+01:00).
pub const DST_END: UtcInstant = UtcInstant::from_millisecond_unchecked(1_792_890_000_000);

/// Local `2026-10-25T02:30:00`, first occurrence (+02:00) = `2026-10-25T00:30:00.000Z`: what the `compatible`
/// disambiguation picks for that ambiguous local time.
pub const DST_END_FOLD_0230_FIRST: UtcInstant =
    UtcInstant::from_millisecond_unchecked(1_792_888_200_000);

/// Local `2026-10-25T02:30:00`, second occurrence (+01:00) = `2026-10-25T01:30:00.000Z`.
pub const DST_END_FOLD_0230_SECOND: UtcInstant =
    UtcInstant::from_millisecond_unchecked(1_792_891_800_000);

/// A local midnight in Paris: [`midnight`](Self::midnight) is local `00:00:00.000` of
/// [`date_after`](Self::date_after); one millisecond earlier is local `23:59:59.999` of
/// [`date_before`](Self::date_before).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MidnightCrossing {
    /// What the crossing illustrates, for test messages.
    pub name: &'static str,
    /// The UTC instant of local midnight.
    pub midnight: UtcInstant,
    /// The local date just before midnight.
    pub date_before: LocalDate,
    /// The local date from midnight on.
    pub date_after: LocalDate,
}

/// Local midnights in Paris in winter, in summer, and on both nights of a DST switch.
pub const MIDNIGHT_CROSSINGS: [MidnightCrossing; 5] = [
    MidnightCrossing {
        name: "winter (+01:00)",
        midnight: UtcInstant::from_millisecond_unchecked(1_768_518_000_000), // 2026-01-15T23:00:00.000Z
        date_before: LocalDate::constant(2026, 1, 15),
        date_after: LocalDate::constant(2026, 1, 16),
    },
    MidnightCrossing {
        name: "summer (+02:00)",
        midnight: UtcInstant::from_millisecond_unchecked(1_784_066_400_000), // 2026-07-14T22:00:00.000Z
        date_before: LocalDate::constant(2026, 7, 14),
        date_after: LocalDate::constant(2026, 7, 15),
    },
    MidnightCrossing {
        name: "night of the DST start (still +01:00)",
        midnight: UtcInstant::from_millisecond_unchecked(1_774_738_800_000), // 2026-03-28T23:00:00.000Z
        date_before: LocalDate::constant(2026, 3, 28),
        date_after: LocalDate::constant(2026, 3, 29),
    },
    MidnightCrossing {
        name: "night of the DST end (still +02:00)",
        midnight: UtcInstant::from_millisecond_unchecked(1_792_879_200_000), // 2026-10-24T22:00:00.000Z
        date_before: LocalDate::constant(2026, 10, 24),
        date_after: LocalDate::constant(2026, 10, 25),
    },
    MidnightCrossing {
        name: "night after the DST end (+01:00 again)",
        midnight: UtcInstant::from_millisecond_unchecked(1_792_969_200_000), // 2026-10-25T23:00:00.000Z
        date_before: LocalDate::constant(2026, 10, 25),
        date_after: LocalDate::constant(2026, 10, 26),
    },
];
