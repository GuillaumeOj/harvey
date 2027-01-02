//! `harvey_db::time`: canonical text, strict parsing, round trips, `Clock`, `SystemClock`, `FakeClock` and fixtures.

use std::sync::Arc;

use harvey_db::time::fixtures::{self, MIDNIGHT_CROSSINGS};
use harvey_db::time::{
    Clock, FakeClock, LocalDate, SystemClock, TimeError, UtcInstant, end_of_day, local_date_of,
    start_of_day,
};
use jiff::civil::Date;
use jiff::tz::TimeZone;
use jiff::{SignedDuration, Timestamp};
use proptest::prelude::*;
use sqlx::{Connection, Row, SqliteConnection};

fn instant(text: &str) -> UtcInstant {
    text.parse().unwrap()
}

fn ts(text: &str) -> Timestamp {
    text.parse().unwrap()
}

const MS: SignedDuration = SignedDuration::from_millis(1);

// ---------- UtcInstant ----------

#[test]
fn instant_text_form() {
    let i = instant("2026-03-29T01:00:00.000Z");
    assert_eq!(i.to_string(), "2026-03-29T01:00:00.000Z");
    assert_eq!(i.as_timestamp(), ts("2026-03-29T01:00:00Z"));
    assert_eq!(i.as_millisecond(), 1_774_746_000_000);
    assert_eq!(UtcInstant::MIN.to_string(), "0001-01-01T00:00:00.000Z");
    assert_eq!(UtcInstant::MAX.to_string(), "9999-12-30T22:00:00.999Z");
    assert_eq!(instant("1969-12-31T23:59:59.999Z").as_millisecond(), -1);
}

#[test]
fn from_timestamp_truncates_toward_the_past() {
    let cases = [
        ("2026-01-01T00:00:00.123999999Z", "2026-01-01T00:00:00.123Z"),
        ("2026-01-01T00:00:00.999999999Z", "2026-01-01T00:00:00.999Z"),
        ("2026-01-01T00:00:00.000000001Z", "2026-01-01T00:00:00.000Z"),
        ("1969-12-31T23:59:59.999999999Z", "1969-12-31T23:59:59.999Z"),
        ("1969-12-31T23:59:59.000000001Z", "1969-12-31T23:59:59.000Z"),
        ("1960-06-15T12:00:00.5005Z", "1960-06-15T12:00:00.500Z"),
        ("0001-01-01T00:00:00Z", "0001-01-01T00:00:00.000Z"),
    ];
    for (input, expected) in cases {
        let i = UtcInstant::from_timestamp(ts(input)).unwrap();
        assert_eq!(i.to_string(), expected, "{input}");
        assert!(i.as_timestamp() <= ts(input), "{input} never rounds up");
    }
}

#[test]
fn from_timestamp_refuses_out_of_range_years() {
    for input in ["0000-12-31T23:59:59.999Z", "-000001-06-01T00:00:00Z"] {
        assert_eq!(
            UtcInstant::from_timestamp(ts(input)),
            Err(TimeError::OutOfRange),
            "{input}"
        );
    }
    assert_eq!(
        UtcInstant::from_timestamp(Timestamp::MIN),
        Err(TimeError::OutOfRange)
    );
    assert_eq!(
        UtcInstant::from_timestamp(Timestamp::MAX).unwrap(),
        UtcInstant::MAX
    );
}

#[test]
fn checked_add() {
    let i = instant("2026-01-01T00:00:00.000Z");
    assert_eq!(
        i.checked_add(SignedDuration::from_hours(1)),
        Some(instant("2026-01-01T01:00:00.000Z"))
    );
    assert_eq!(
        i.checked_add(-MS),
        Some(instant("2025-12-31T23:59:59.999Z"))
    );
    assert_eq!(
        i.checked_add(SignedDuration::from_nanos(1_999_999)),
        Some(instant("2026-01-01T00:00:00.001Z"))
    );
    assert_eq!(UtcInstant::MAX.checked_add(MS), None);
    assert_eq!(UtcInstant::MIN.checked_add(-MS), None);
    assert_eq!(UtcInstant::MAX.checked_add(SignedDuration::MAX), None);
}

#[test]
fn instant_strict_parse_rejects() {
    let cases = [
        ("no millis", "2026-01-01T00:00:00Z"),
        ("micros", "2026-01-01T00:00:00.000000Z"),
        ("2 digits", "2026-01-01T00:00:00.00Z"),
        ("offset", "2026-01-01T00:00:00.000+00:00"),
        ("lowercase z", "2026-01-01T00:00:00.000z"),
        ("lowercase t", "2026-01-01t00:00:00.000Z"),
        ("space", "2026-01-01 00:00:00.000Z"),
        ("no zone", "2026-01-01T00:00:00.000"),
        ("short year", "226-01-01T00:00:00.000Z"),
        ("year 0", "0000-01-01T00:00:00.000Z"),
        ("signed year", "+2026-01-01T00:00:00.000Z"),
        ("month 13", "2026-13-01T00:00:00.000Z"),
        ("month 0", "2026-00-01T00:00:00.000Z"),
        ("day 32", "2026-01-32T00:00:00.000Z"),
        ("feb 29 non leap", "2026-02-29T00:00:00.000Z"),
        ("hour 24", "2026-01-01T24:00:00.000Z"),
        ("minute 60", "2026-01-01T00:60:00.000Z"),
        ("leap second", "2026-06-30T23:59:60.000Z"),
        ("sign in field", "2026-01-01T+1:00:00.000Z"),
        ("letters", "2026-01-01T0a:00:00.000Z"),
        ("trailing", "2026-01-01T00:00:00.000Z "),
        ("beyond MAX", "9999-12-31T00:00:00.000Z"),
        ("empty", ""),
    ];
    for (name, text) in cases {
        assert!(text.parse::<UtcInstant>().is_err(), "{name}: {text}");
    }
    assert_eq!(
        "2024-02-29T23:59:59.999Z"
            .parse::<UtcInstant>()
            .unwrap()
            .to_string(),
        "2024-02-29T23:59:59.999Z"
    );
}

// ---------- LocalDate ----------

#[test]
fn local_date_text_form_and_range() {
    let d: LocalDate = "2026-03-29".parse().unwrap();
    assert_eq!(d, LocalDate::constant(2026, 3, 29));
    assert_eq!(d.to_string(), "2026-03-29");
    assert_eq!(d.as_date(), Date::constant(2026, 3, 29));
    assert_eq!(
        LocalDate::from_date(Date::constant(1, 1, 1))
            .unwrap()
            .to_string(),
        "0001-01-01"
    );
    assert_eq!(
        LocalDate::from_date(Date::constant(9999, 12, 31))
            .unwrap()
            .to_string(),
        "9999-12-31"
    );
    assert_eq!(
        LocalDate::from_date(Date::constant(0, 1, 1)),
        Err(TimeError::OutOfRange)
    );
    assert_eq!(
        LocalDate::from_date(Date::constant(-5, 1, 1)),
        Err(TimeError::OutOfRange)
    );
}

#[test]
fn local_date_strict_parse_rejects() {
    let cases = [
        ("datetime", "2026-01-01T00:00"),
        ("slashes", "2026/01/01"),
        ("short", "2026-1-01"),
        ("signed", "+2026-01-01"),
        ("month 13", "2026-13-01"),
        ("day 0", "2026-01-00"),
        ("feb 30", "2024-02-30"),
        ("basic", "20260101"),
        ("trailing", "2026-01-01 "),
        ("empty", ""),
    ];
    for (name, text) in cases {
        assert_eq!(
            text.parse::<LocalDate>(),
            Err(TimeError::Format),
            "{name}: {text}"
        );
    }
}

#[test]
fn local_date_of_follows_the_zone() {
    let paris = fixtures::paris();
    let i = instant("2026-06-30T22:30:00.000Z");
    assert_eq!(local_date_of(i, &paris), LocalDate::constant(2026, 7, 1));
    assert_eq!(
        local_date_of(i, &TimeZone::UTC),
        LocalDate::constant(2026, 6, 30)
    );
    let la = TimeZone::get("America/Los_Angeles").unwrap();
    assert_eq!(
        local_date_of(instant("2026-07-01T06:59:59.999Z"), &la),
        LocalDate::constant(2026, 6, 30)
    );
    // The edges of the range clamp to years 0001–9999.
    let behind = TimeZone::fixed(jiff::tz::offset(-12));
    let ahead = TimeZone::fixed(jiff::tz::offset(14));
    assert_eq!(local_date_of(UtcInstant::MIN, &behind), LocalDate::MIN);
    assert_eq!(local_date_of(UtcInstant::MAX, &ahead), LocalDate::MAX);
}

// ---------- Serialization ----------

#[test]
fn serde_is_a_string() {
    let i = instant("2026-03-29T01:00:00.000Z");
    assert_eq!(
        serde_json::to_string(&i).unwrap(),
        "\"2026-03-29T01:00:00.000Z\""
    );
    assert_eq!(
        serde_json::from_str::<UtcInstant>("\"2026-03-29T01:00:00.000Z\"").unwrap(),
        i
    );
    let d = LocalDate::constant(2026, 3, 29);
    assert_eq!(serde_json::to_string(&d).unwrap(), "\"2026-03-29\"");
    assert_eq!(
        serde_json::from_str::<LocalDate>("\"2026-03-29\"").unwrap(),
        d
    );
    for bad in ["\"2026-03-29T01:00:00Z\"", "1774746000000", "null"] {
        assert!(serde_json::from_str::<UtcInstant>(bad).is_err(), "{bad}");
    }
    for bad in ["\"2026-3-29\"", "20260329", "null"] {
        assert!(serde_json::from_str::<LocalDate>(bad).is_err(), "{bad}");
    }
}

#[test]
fn specta_exports_string() {
    let mut types = specta::Types::default();
    for dt in [
        <UtcInstant as specta::Type>::definition(&mut types),
        <LocalDate as specta::Type>::definition(&mut types),
    ] {
        let ts = specta_typescript::primitives::inline(
            &specta_typescript::Typescript::default(),
            &types,
            &dt,
        )
        .unwrap();
        assert_eq!(ts, "string");
    }
}

#[tokio::test]
async fn sqlite_round_trip_as_text() {
    let mut c = SqliteConnection::connect("sqlite::memory:").await.unwrap();
    sqlx::query("CREATE TABLE t (at TEXT NOT NULL, on_date TEXT NOT NULL) STRICT")
        .execute(&mut c)
        .await
        .unwrap();
    let at = instant("2026-10-25T00:30:00.000Z");
    let on = LocalDate::constant(2026, 10, 25);
    sqlx::query("INSERT INTO t VALUES (?, ?)")
        .bind(at)
        .bind(on)
        .execute(&mut c)
        .await
        .unwrap();
    let row = sqlx::query("SELECT at, on_date, typeof(at), typeof(on_date) FROM t")
        .fetch_one(&mut c)
        .await
        .unwrap();
    assert_eq!(row.get::<UtcInstant, _>(0), at);
    assert_eq!(row.get::<LocalDate, _>(1), on);
    assert_eq!(row.get::<String, _>(0), "2026-10-25T00:30:00.000Z");
    assert_eq!(row.get::<String, _>(2), "text");
    assert_eq!(row.get::<String, _>(3), "text");

    let row = sqlx::query("SELECT '2026-10-25T00:30:00Z', '2026-10-25T00:30'")
        .fetch_one(&mut c)
        .await
        .unwrap();
    assert!(row.try_get::<UtcInstant, _>(0).is_err());
    assert!(row.try_get::<LocalDate, _>(1).is_err());
}

// ---------- Property tests ----------

fn any_instant() -> impl Strategy<Value = UtcInstant> {
    (UtcInstant::MIN.as_millisecond()..=UtcInstant::MAX.as_millisecond())
        .prop_map(UtcInstant::from_millisecond_unchecked)
}

fn any_date() -> impl Strategy<Value = LocalDate> {
    (1i16..=9999, 1i8..=12, 1i8..=31).prop_filter_map("a real date", |(y, m, d)| {
        Date::new(y, m, d)
            .ok()
            .map(|date| LocalDate::from_date(date).unwrap())
    })
}

proptest! {
    #[test]
    fn instant_format_parse_round_trip(i in any_instant()) {
        let text = i.to_string();
        prop_assert_eq!(text.len(), 24);
        prop_assert_eq!(text.parse::<UtcInstant>().unwrap(), i);
    }

    #[test]
    fn instant_string_order_is_chronological(a in any_instant(), b in any_instant()) {
        prop_assert_eq!(a.cmp(&b), a.to_string().cmp(&b.to_string()));
    }

    #[test]
    fn instant_from_any_timestamp_truncates(s in UtcInstant::MIN.as_timestamp().as_second()..=UtcInstant::MAX.as_timestamp().as_second(), n in 0i32..1_000_000_000) {
        let t = Timestamp::new(s, n).unwrap();
        if let Ok(i) = UtcInstant::from_timestamp(t) {
            prop_assert!(i.as_timestamp() <= t);
            prop_assert!(t.duration_since(i.as_timestamp()) < MS);
        }
    }

    #[test]
    fn date_format_parse_round_trip(d in any_date()) {
        let text = d.to_string();
        prop_assert_eq!(text.len(), 10);
        prop_assert_eq!(text.parse::<LocalDate>().unwrap(), d);
    }

    #[test]
    fn date_string_order_is_chronological(a in any_date(), b in any_date()) {
        prop_assert_eq!(a.cmp(&b), a.to_string().cmp(&b.to_string()));
    }
}

// ---------- Clocks ----------

#[test]
fn system_clock_smoke() {
    // No ordering between reads: the wall clock may step (NTP) or the system zone change between them.
    let clock = SystemClock;
    let tz = TimeZone::system();
    let before = Timestamp::now();
    let now = clock.now();
    let after = Timestamp::now();
    assert_eq!(
        now.as_timestamp().subsec_nanosecond() % 1_000_000,
        0,
        "ms-truncated"
    );
    let window = SignedDuration::from_secs(5);
    assert!(now.as_timestamp().duration_since(before).abs() < window);
    assert!(now.as_timestamp().duration_since(after).abs() < window);
    let today = clock.today();
    assert!(
        [before, after]
            .into_iter()
            .any(|t| today == local_date_of(UtcInstant::from_timestamp(t).unwrap(), &tz)),
        "today() is the local date of one of the reads"
    );
}

#[test]
fn fixtures_match_the_time_zone_database() {
    let paris = fixtures::paris();
    let local = |i: UtcInstant| paris.to_datetime(i.as_timestamp()).to_string();
    let offset = |i: UtcInstant| paris.to_offset(i.as_timestamp()).seconds() / 3600;

    assert_eq!(fixtures::DST_START.to_string(), "2026-03-29T01:00:00.000Z");
    assert_eq!(
        local(fixtures::DST_START.checked_add(-MS).unwrap()),
        "2026-03-29T01:59:59.999"
    );
    assert_eq!(local(fixtures::DST_START), "2026-03-29T03:00:00");
    assert_eq!(local(fixtures::DST_START_GAP_0230), "2026-03-29T03:30:00");

    assert_eq!(fixtures::DST_END.to_string(), "2026-10-25T01:00:00.000Z");
    assert_eq!(
        local(fixtures::DST_END.checked_add(-MS).unwrap()),
        "2026-10-25T02:59:59.999"
    );
    assert_eq!(local(fixtures::DST_END), "2026-10-25T02:00:00");
    assert_eq!(
        local(fixtures::DST_END_FOLD_0230_FIRST),
        "2026-10-25T02:30:00"
    );
    assert_eq!(
        local(fixtures::DST_END_FOLD_0230_SECOND),
        "2026-10-25T02:30:00"
    );
    assert_eq!(offset(fixtures::DST_END_FOLD_0230_FIRST), 2);
    assert_eq!(offset(fixtures::DST_END_FOLD_0230_SECOND), 1);

    for c in MIDNIGHT_CROSSINGS {
        assert_eq!(
            local(c.midnight),
            format!("{}T00:00:00", c.date_after),
            "{}",
            c.name
        );
        assert_eq!(
            local(c.midnight.checked_add(-MS).unwrap()),
            format!("{}T23:59:59.999", c.date_before),
            "{}",
            c.name
        );
    }
}

#[test]
fn fake_clock_shares_state_and_defaults_to_paris() {
    let clock = FakeClock::new(instant("2026-01-01T12:00:00.000Z"));
    let shared: Arc<dyn Clock> = Arc::new(clock.clone());
    assert_eq!(clock.time_zone(), fixtures::paris());
    assert_eq!(clock.time_zone().iana_name(), Some("Europe/Paris"));

    clock.set(instant("2026-05-01T08:00:00.000Z"));
    assert_eq!(shared.now(), instant("2026-05-01T08:00:00.000Z"));
    assert_eq!(shared.today(), LocalDate::constant(2026, 5, 1));
    assert!(format!("{clock:?}").contains("FakeClock"));
}

#[test]
fn fake_clock_set_local_dst_table() {
    // (local text, expected UTC instant, expected local date)
    let cases = [
        (
            "2026-03-29T01:59:59.999",
            "2026-03-29T00:59:59.999Z",
            "2026-03-29",
        ),
        (
            "2026-03-29T02:00:00",
            "2026-03-29T01:00:00.000Z",
            "2026-03-29",
        ), // gap: later reading
        (
            "2026-03-29T02:30:00",
            "2026-03-29T01:30:00.000Z",
            "2026-03-29",
        ), // gap: later reading
        (
            "2026-03-29T03:00:00",
            "2026-03-29T01:00:00.000Z",
            "2026-03-29",
        ),
        (
            "2026-10-25T01:59:59.999",
            "2026-10-24T23:59:59.999Z",
            "2026-10-25",
        ),
        (
            "2026-10-25T02:00:00",
            "2026-10-25T00:00:00.000Z",
            "2026-10-25",
        ), // fold: earlier instant
        (
            "2026-10-25T02:30:00",
            "2026-10-25T00:30:00.000Z",
            "2026-10-25",
        ), // fold: earlier instant
        (
            "2026-10-25T03:00:00",
            "2026-10-25T02:00:00.000Z",
            "2026-10-25",
        ),
        (
            "2026-01-15T23:59:59.999",
            "2026-01-15T22:59:59.999Z",
            "2026-01-15",
        ),
        (
            "2026-07-15T00:00:00",
            "2026-07-14T22:00:00.000Z",
            "2026-07-15",
        ),
    ];
    for (local, utc, date) in cases {
        let clock = FakeClock::at_local(local);
        assert_eq!(clock.now().to_string(), utc, "{local}");
        assert_eq!(clock.today().to_string(), date, "{local}");
        clock.set(UtcInstant::MIN);
        clock.set_local(local);
        assert_eq!(clock.now().to_string(), utc, "set_local {local}");
    }
    assert_eq!(
        FakeClock::at_local("2026-03-29T02:30:00").now(),
        fixtures::DST_START_GAP_0230
    );
    assert_eq!(
        FakeClock::at_local("2026-10-25T02:30:00").now(),
        fixtures::DST_END_FOLD_0230_FIRST
    );
}

#[test]
fn timer_started_in_the_ambiguous_hour_is_well_defined() {
    // A timer started at 02:30 local on 2026-10-25 runs through the switch back to winter time.
    let clock = FakeClock::at_local("2026-10-25T02:30:00");
    let start = clock.now();
    assert_eq!(start, fixtures::DST_END_FOLD_0230_FIRST);
    clock.advance(SignedDuration::from_hours(1));
    // One real hour later the wall clock reads 02:30 again, now in +01:00.
    assert_eq!(clock.now(), fixtures::DST_END_FOLD_0230_SECOND);
    assert_eq!(
        clock
            .time_zone()
            .to_datetime(clock.now().as_timestamp())
            .to_string(),
        "2026-10-25T02:30:00"
    );
    assert_eq!(
        clock
            .now()
            .as_timestamp()
            .duration_since(start.as_timestamp()),
        SignedDuration::from_hours(1)
    );
    assert_eq!(local_date_of(start, &clock.time_zone()), clock.today());
}

#[test]
fn fake_clock_crosses_dst_with_advance() {
    let clock = FakeClock::new(fixtures::DST_START.checked_add(-MS).unwrap());
    let local = |c: &FakeClock| {
        c.time_zone()
            .to_datetime(c.now().as_timestamp())
            .to_string()
    };
    assert_eq!(local(&clock), "2026-03-29T01:59:59.999");
    clock.advance(MS);
    assert_eq!(local(&clock), "2026-03-29T03:00:00");

    clock.set(fixtures::DST_END.checked_add(-MS).unwrap());
    assert_eq!(local(&clock), "2026-10-25T02:59:59.999");
    clock.advance(MS);
    assert_eq!(local(&clock), "2026-10-25T02:00:00");
}

#[test]
fn midnight_crossings_for_today_and_local_date_of() {
    for c in MIDNIGHT_CROSSINGS {
        let clock = FakeClock::new(c.midnight.checked_add(-MS).unwrap());
        assert_eq!(clock.today(), c.date_before, "{}", c.name);
        assert_eq!(
            local_date_of(clock.now(), &fixtures::paris()),
            c.date_before,
            "{}",
            c.name
        );
        clock.advance(MS);
        assert_eq!(clock.today(), c.date_after, "{}", c.name);
        assert_eq!(
            local_date_of(clock.now(), &fixtures::paris()),
            c.date_after,
            "{}",
            c.name
        );
    }
}

#[test]
fn zone_change_moves_today_not_now() {
    let clock = FakeClock::new(instant("2026-06-30T23:30:00.000Z"));
    assert_eq!(clock.today(), LocalDate::constant(2026, 7, 1));
    clock.set_time_zone(TimeZone::get("America/New_York").unwrap());
    assert_eq!(clock.now(), instant("2026-06-30T23:30:00.000Z"));
    assert_eq!(clock.today(), LocalDate::constant(2026, 6, 30));
    clock.set_time_zone(TimeZone::UTC);
    assert_eq!(clock.today(), LocalDate::constant(2026, 6, 30));
    // set_local reads the clock's current zone.
    clock.set_local("2026-06-30T12:00:00");
    assert_eq!(clock.now(), instant("2026-06-30T12:00:00.000Z"));
}

#[test]
fn negative_advance_goes_back() {
    let clock = FakeClock::new(instant("2026-01-16T00:00:00.000Z"));
    clock.advance(SignedDuration::from_mins(-90));
    assert_eq!(clock.now(), instant("2026-01-15T22:30:00.000Z"));
    clock.advance(-MS);
    assert_eq!(clock.now(), instant("2026-01-15T22:29:59.999Z"));
    // Sub-millisecond advances truncate toward the past.
    clock.advance(SignedDuration::from_micros(-1));
    assert_eq!(clock.now(), instant("2026-01-15T22:29:59.998Z"));
}

#[test]
#[should_panic(expected = "FakeClock::advance stays in years 0001-9999")]
fn advance_out_of_range_panics() {
    FakeClock::new(UtcInstant::MAX).advance(MS);
}

#[test]
#[should_panic(expected = "a civil date-time")]
fn set_local_rejects_garbage() {
    let _ = FakeClock::at_local("tomorrow");
}

#[test]
fn poisoned_fake_clock_still_works() {
    let clock = FakeClock::new(UtcInstant::MIN);
    let inner = clock.clone();
    let _ = std::thread::spawn(move || {
        inner.set(UtcInstant::MAX);
        inner.advance(MS);
    })
    .join();
    assert_eq!(clock.now(), UtcInstant::MAX);
}

// ---------- start_of_day ----------

#[test]
fn a_day_starts_at_local_midnight_whatever_its_length() {
    let paris = fixtures::paris();
    for crossing in MIDNIGHT_CROSSINGS {
        let start = start_of_day(crossing.date_after, &paris);
        assert_eq!(start, crossing.midnight, "{}", crossing.name);
    }
    for (day, next, hours) in [
        ("2026-03-28", "2026-03-29", 24),
        ("2026-03-29", "2026-03-30", 23),
        ("2026-10-25", "2026-10-26", 25),
    ] {
        let start = |date: &str| start_of_day(date.parse().unwrap(), &paris);
        let length = SignedDuration::from_hours(hours);
        assert_eq!(start(day).checked_add(length), Some(start(next)), "{day}");
        assert_eq!(end_of_day(day.parse().unwrap(), &paris), Some(start(next)));
    }
    // Midnight does not exist there on that day: the clocks go from 23:59:59 to 01:00.
    let cairo = TimeZone::get("Africa/Cairo").unwrap();
    let skipped = start_of_day(LocalDate::constant(2026, 4, 24), &cairo);
    assert_eq!(skipped, instant("2026-04-23T22:00:00.000Z"));
}

#[test]
fn the_start_of_the_extreme_days_is_clamped() {
    let paris = fixtures::paris();
    assert_eq!(start_of_day(LocalDate::MIN, &paris), UtcInstant::MIN);
    assert_eq!(end_of_day(LocalDate::MAX, &paris), None);
    let behind = TimeZone::get("America/New_York").unwrap();
    assert_eq!(start_of_day(LocalDate::MAX, &behind), UtcInstant::MAX);
}
