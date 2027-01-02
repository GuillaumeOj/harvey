//! Instants, local dates and the clock.
//!
//! Every `*_at` column holds a [`UtcInstant`] (`2026-03-29T01:00:00.000Z`) and every `*_date` column a [`LocalDate`]
//! (`2026-03-29`). These two types are the only place where such text is formatted or parsed: no crate writes them
//! with `format!` or `strftime`. Both forms are fixed width, so comparing the texts (in SQL or in Rust) gives the
//! chronological order.
//!
//! Code that needs "now" or "today" takes a [`Clock`]: [`SystemClock`] in the app, `FakeClock` (feature
//! `test-util`) in tests.

use std::fmt;
use std::str::FromStr;

use jiff::Timestamp;
use jiff::civil::{Date, DateTime};
/// The types of [`Clock`] and [`UtcInstant`]'s methods, so that callers need no `jiff` of their own.
pub use jiff::{SignedDuration, tz::TimeZone};

use crate::text_value::text_value;

#[cfg(feature = "test-util")]
mod fake;
#[cfg(feature = "test-util")]
pub mod fixtures;

#[cfg(feature = "test-util")]
pub use fake::FakeClock;

/// First year of the supported range (four-digit years only).
const MIN_YEAR: i16 = 1;
/// Last year of the supported range.
const MAX_YEAR: i16 = 9999;
/// `0001-01-01T00:00:00.000Z` in milliseconds since the Unix epoch.
const MIN_MS: i64 = -62_135_596_800_000;
/// `9999-12-30T22:00:00.999Z` in milliseconds since the Unix epoch: jiff's last timestamp, truncated.
const MAX_MS: i64 = 253_402_207_200_999;
const NANOS_PER_MS: i32 = 1_000_000;

/// Why a value is not a valid instant or date. Holds no part of the input.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum TimeError {
    /// The text does not have the exact canonical shape, or names no real date or time.
    #[error("not a canonical instant or date")]
    Format,
    /// Outside years 0001–9999.
    #[error("instant or date outside years 0001-9999")]
    OutOfRange,
}

/// An instant in UTC, truncated to the millisecond, between years 0001 and 9999 ([`MIN`](Self::MIN) to
/// [`MAX`](Self::MAX)).
///
/// Text form `YYYY-MM-DDTHH:MM:SS.sssZ` (24 characters), the only one accepted by parsing. Because the precision is
/// the stored one, an instant compares the same in memory and as stored text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct UtcInstant(Timestamp);

impl UtcInstant {
    /// The earliest instant: `0001-01-01T00:00:00.000Z`.
    pub const MIN: Self = Self::from_millisecond_unchecked(MIN_MS);
    /// The latest instant: `9999-12-30T22:00:00.999Z` (jiff's last timestamp, so that every local time zone still
    /// reads a year ≤ 9999).
    pub const MAX: Self = Self::from_millisecond_unchecked(MAX_MS);

    /// A const instant from milliseconds since the Unix epoch, for constants.
    ///
    /// The value must lie in `MIN..=MAX`: a value outside it fails const evaluation (a compile error in a constant)
    /// and panics when the function is called at run time.
    #[must_use]
    #[allow(clippy::cast_possible_truncation)] // `rem_euclid(1000)` is in 0..1000
    pub const fn from_millisecond_unchecked(ms: i64) -> Self {
        assert!(MIN_MS <= ms && ms <= MAX_MS, "instant out of range");
        let (second, ms) = (ms.div_euclid(1000), ms.rem_euclid(1000));
        Self(Timestamp::constant(second, ms as i32 * NANOS_PER_MS))
    }

    /// The instant of `ts`, truncated to the millisecond toward the past (never rounded up).
    ///
    /// # Errors
    ///
    /// [`TimeError::OutOfRange`] outside years 0001–9999.
    pub fn from_timestamp(ts: Timestamp) -> Result<Self, TimeError> {
        let ms = ts.as_second() * 1000 + i64::from(ts.subsec_nanosecond().div_euclid(NANOS_PER_MS));
        if !(MIN_MS..=MAX_MS).contains(&ms) {
            return Err(TimeError::OutOfRange);
        }
        Ok(Self::from_millisecond_unchecked(ms))
    }

    /// The jiff timestamp, for arithmetic.
    #[must_use]
    pub const fn as_timestamp(self) -> Timestamp {
        self.0
    }

    /// Milliseconds since the Unix epoch.
    #[must_use]
    pub fn as_millisecond(self) -> i64 {
        self.0.as_millisecond()
    }

    /// `self + duration`, truncated to the millisecond; `None` outside years 0001–9999.
    #[must_use]
    pub fn checked_add(self, duration: SignedDuration) -> Option<Self> {
        self.0
            .checked_add(duration)
            .ok()
            .and_then(|ts| Self::from_timestamp(ts).ok())
    }
}

impl fmt::Display for UtcInstant {
    /// The canonical form, `YYYY-MM-DDTHH:MM:SS.sssZ`.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // jiff writes a 4-digit year in years 0001–9999 and exactly the requested 3 fraction digits.
        write!(f, "{:.3}", self.0)
    }
}

impl FromStr for UtcInstant {
    type Err = TimeError;

    /// Strict: exactly `YYYY-MM-DDTHH:MM:SS.sssZ`, a real date and time (no leap second), years 0001–9999.
    fn from_str(s: &str) -> Result<Self, TimeError> {
        let b = s.as_bytes();
        if b.len() != 24
            || b[10] != b'T'
            || b[13] != b':'
            || b[16] != b':'
            || b[19] != b'.'
            || b[23] != b'Z'
        {
            return Err(TimeError::Format);
        }
        let date = parse_date(&b[..10])?;
        let field = |range| digits(b, range).ok_or(TimeError::Format);
        let (hour, minute, second, ms) = (
            field(11..13)?,
            field(14..16)?,
            field(17..19)?,
            field(20..23)?,
        );
        let dt = DateTime::new(
            date.year(),
            date.month(),
            date.day(),
            narrow(hour)?,
            narrow(minute)?,
            narrow(second)?,
            i32::from(ms) * NANOS_PER_MS,
        )
        .map_err(|_| TimeError::Format)?;
        // A real date-time jiff cannot place (after `MAX`) is out of range, like one before year 0001.
        let ts = TimeZone::UTC
            .to_timestamp(dt)
            .map_err(|_| TimeError::OutOfRange)?;
        Self::from_timestamp(ts)
    }
}

text_value!(UtcInstant, "an instant as YYYY-MM-DDTHH:MM:SS.sssZ");

/// A calendar date with no time zone, between years 0001 and 9999. Text form `YYYY-MM-DD`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct LocalDate(Date);

impl LocalDate {
    /// The earliest date: `0001-01-01`.
    pub const MIN: Self = Self::constant(MIN_YEAR, 1, 1);
    /// The latest date: `9999-12-31`.
    pub const MAX: Self = Self::constant(MAX_YEAR, 12, 31);

    /// A const date, for constants. Const evaluation fails on an invalid date or a year outside 0001–9999.
    #[must_use]
    pub const fn constant(year: i16, month: i8, day: i8) -> Self {
        assert!(MIN_YEAR <= year && year <= MAX_YEAR, "year out of range");
        Self(Date::constant(year, month, day))
    }

    /// The date `date`.
    ///
    /// # Errors
    ///
    /// [`TimeError::OutOfRange`] outside years 0001–9999.
    pub fn from_date(date: Date) -> Result<Self, TimeError> {
        if (MIN_YEAR..=MAX_YEAR).contains(&date.year()) {
            Ok(Self(date))
        } else {
            Err(TimeError::OutOfRange)
        }
    }

    /// The jiff date, for arithmetic.
    #[must_use]
    pub const fn as_date(self) -> Date {
        self.0
    }
}

impl fmt::Display for LocalDate {
    /// The canonical form, `YYYY-MM-DD`.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(&self.0, f)
    }
}

impl FromStr for LocalDate {
    type Err = TimeError;

    /// Strict: exactly `YYYY-MM-DD`, a real date, years 0001–9999.
    fn from_str(s: &str) -> Result<Self, TimeError> {
        parse_date(s.as_bytes()).and_then(Self::from_date)
    }
}

text_value!(LocalDate, "a date as YYYY-MM-DD");

/// The calendar date of `instant` in `tz`: a time entry belongs to the local date of its start.
///
/// [`UtcInstant::MAX`] reads year 9999 or earlier in every zone, but [`UtcInstant::MIN`] reads year 0000 in a zone
/// behind UTC: that first day is clamped to [`LocalDate::MIN`].
#[must_use]
pub fn local_date_of(instant: UtcInstant, tz: &TimeZone) -> LocalDate {
    let date = tz.to_datetime(instant.0).date();
    LocalDate(date.max(LocalDate::MIN.0))
}

/// The first instant of `date` in `tz`: midnight, or the first time after it when the clocks skip midnight. A day ends
/// where the next one starts, which also holds for the days of 23 or 25 hours.
///
/// Clamped to [`UtcInstant::MIN`] and [`UtcInstant::MAX`] on the first and the last days of the range.
#[must_use]
pub fn start_of_day(date: LocalDate, tz: &TimeZone) -> UtcInstant {
    tz.to_timestamp(date.0.at(0, 0, 0, 0))
        .map_or(UtcInstant::MAX, |start| {
            UtcInstant::from_timestamp(start).unwrap_or(UtcInstant::MIN)
        })
}

/// The end of `date` in `tz`, which is not part of it: the start of the next day. `None` for [`LocalDate::MAX`].
#[must_use]
pub fn end_of_day(date: LocalDate, tz: &TimeZone) -> Option<UtcInstant> {
    let next = LocalDate::from_date(date.0.tomorrow().ok()?).ok()?;
    Some(start_of_day(next, tz))
}

/// The source of "now" and of the user's time zone.
///
/// Object safe: services hold an `Arc<dyn Clock>`. [`SystemClock`] in the app, `FakeClock` (feature `test-util`)
/// in tests.
pub trait Clock: Send + Sync + fmt::Debug {
    /// The current instant, already truncated to the millisecond: what is stored is what is compared.
    fn now(&self) -> UtcInstant;

    /// The user's time zone.
    fn time_zone(&self) -> TimeZone;

    /// Today's date in [`Clock::time_zone`].
    fn today(&self) -> LocalDate {
        local_date_of(self.now(), &self.time_zone())
    }
}

/// The real clock: system time and system time zone.
#[derive(Debug, Clone, Copy, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    /// `Timestamp::now()`, truncated. A system time outside years 0001–9999 is clamped to the range.
    fn now(&self) -> UtcInstant {
        let now = Timestamp::now();
        UtcInstant::from_timestamp(now).unwrap_or(if now < UtcInstant::MIN.0 {
            UtcInstant::MIN
        } else {
            UtcInstant::MAX
        })
    }

    /// `TimeZone::system()`, read on each call: jiff caches it and notices a changed system zone. An unknown system
    /// zone gives UTC.
    fn time_zone(&self) -> TimeZone {
        TimeZone::system()
    }
}

/// `YYYY-MM-DD` (exactly 10 bytes) as a date; the range check is the caller's.
fn parse_date(b: &[u8]) -> Result<Date, TimeError> {
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return Err(TimeError::Format);
    }
    let field = |range| digits(b, range).ok_or(TimeError::Format);
    let (year, month, day) = (field(0..4)?, field(5..7)?, field(8..10)?);
    let year = i16::try_from(year).map_err(|_| TimeError::Format)?;
    Date::new(year, narrow(month)?, narrow(day)?).map_err(|_| TimeError::Format)
}

/// The ASCII decimal digits `b[range]` (at most 4) as a number; `None` if any byte is not a digit.
fn digits(b: &[u8], range: std::ops::Range<usize>) -> Option<u16> {
    b[range].iter().try_fold(0u16, |acc, &c| {
        c.is_ascii_digit().then(|| acc * 10 + u16::from(c - b'0'))
    })
}

/// A two-digit field as `i8`.
fn narrow(value: u16) -> Result<i8, TimeError> {
    i8::try_from(value).map_err(|_| TimeError::Format)
}
