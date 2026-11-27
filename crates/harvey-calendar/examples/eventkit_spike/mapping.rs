//! Pure mappings from raw EventKit values (integers, floats) to labels.
//!
//! Kept free of objc2 types so they are unit-tested on every platform, and
//! so #100 can lift them into `harvey-calendar` as is.

/// `EKAuthorizationStatus` raw value → (EventKit name, Harvey state).
pub fn authorization(raw: isize) -> (&'static str, &'static str) {
    match raw {
        0 => (
            "notDetermined",
            "NotDetermined: show onboarding, offer request",
        ),
        1 => (
            "restricted",
            "Restricted: MDM/parental, no request possible",
        ),
        2 => ("denied", "Denied: offer System Settings deep link"),
        3 => ("fullAccess", "FullAccess: calendar features on"),
        4 => (
            "writeOnly",
            "WriteOnly: treat as Denied (Harvey must read back)",
        ),
        _ => ("unknown", "Unknown: treat as Denied, log raw value"),
    }
}

/// `EKSourceType` raw value → label used in the spike and in #100.
pub fn source_type(raw: isize, title: &str) -> &'static str {
    match raw {
        0 => "local",
        1 => "exchange",
        // iCloud is a CalDAV source; Apple gives no other marker than the title.
        2 if title == "iCloud" => "caldav-icloud",
        2 => "caldav",
        3 => "mobileme",
        4 => "subscribed",
        5 => "birthdays",
        _ => "other",
    }
}

/// `EKCalendarType` raw value → label.
pub fn calendar_type(raw: isize) -> &'static str {
    match raw {
        0 => "local",
        1 => "caldav",
        2 => "exchange",
        3 => "subscription",
        4 => "birthday",
        _ => "other",
    }
}

/// CGColor components → `#RRGGBB`. Handles gray(+alpha) and RGB(+alpha).
pub fn color_hex(components: &[f64]) -> Option<String> {
    let (r, g, b) = match components.len() {
        1 | 2 => (components[0], components[0], components[0]),
        3 | 4 => (components[0], components[1], components[2]),
        _ => return None,
    };
    Some(format!("#{:02X}{:02X}{:02X}", byte(r), byte(g), byte(b)))
}

fn byte(c: f64) -> u8 {
    // Clamped to 0..=255 first, so the cast cannot truncate or lose the sign.
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let b = (c.clamp(0.0, 1.0) * 255.0).round() as u8;
    b
}

/// Harvey reminder priority ↔ EventKit (0 none, 1 high, 5 medium, 9 low).
pub fn priority_label(raw: usize) -> &'static str {
    match raw {
        0 => "none",
        1..=4 => "high",
        5 => "medium",
        6..=9 => "low",
        _ => "invalid",
    }
}

/// UTC ISO-8601 (`YYYY-MM-DDTHH:MM:SSZ`) from Unix seconds.
pub fn iso_utc(unix: f64) -> String {
    // Spike dates are in 1970..2100, well inside i64.
    #[allow(clippy::cast_possible_truncation)]
    let secs = unix.floor() as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

/// Days since 1970-01-01 → (year, month, day). Howard Hinnant's algorithm.
pub fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    // d is 1..=31 and m is 1..=12 by construction.
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    (y, m as u32, d as u32)
}

/// How an all-day `endDate` relates to its `startDate`, for content_hash
/// rules. EventKit is expected to return the last day at 23:59:59 (local),
/// i.e. an inclusive end one second before the exclusive midnight.
#[derive(Debug, Clone, PartialEq)]
pub struct AllDayEnd {
    /// `endDate - startDate` in seconds, as returned.
    pub span_secs: f64,
    /// Number of calendar days covered, with the end read as inclusive.
    pub days_inclusive: i64,
    /// Whether the end looks like `next midnight - 1 s` (inclusive form).
    pub end_is_inclusive_235959: bool,
}

pub fn all_day_end(start_unix: f64, end_unix: f64) -> AllDayEnd {
    let span_secs = end_unix - start_unix;
    // Local days are 23 h or 25 h across a DST change, so the span is whole
    // days ± 1 h: an end at 23:59:59 is one second short of a whole hour.
    let end_is_inclusive_235959 = (span_secs.rem_euclid(3600.0) - 3599.0).abs() < 0.5;
    // Rounded day count; spans are a few days, far inside i64.
    #[allow(clippy::cast_possible_truncation)]
    let days_inclusive = ((span_secs + 1.0) / 86_400.0).round() as i64;
    AllDayEnd {
        span_secs,
        days_inclusive,
        end_is_inclusive_235959,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authorization_covers_all_states() {
        let names: Vec<_> = (0..=5).map(|raw| authorization(raw).0).collect();
        assert_eq!(
            names,
            [
                "notDetermined",
                "restricted",
                "denied",
                "fullAccess",
                "writeOnly",
                "unknown"
            ]
        );
        assert!(authorization(4).1.starts_with("WriteOnly: treat as Denied"));
    }

    #[test]
    fn source_types() {
        assert_eq!(source_type(0, "On My Mac"), "local");
        assert_eq!(source_type(2, "iCloud"), "caldav-icloud");
        assert_eq!(source_type(2, "Other"), "caldav");
        assert_eq!(source_type(4, ""), "subscribed");
        assert_eq!(source_type(5, ""), "birthdays");
        assert_eq!(source_type(42, ""), "other");
        assert_eq!(calendar_type(3), "subscription");
        assert_eq!(calendar_type(9), "other");
    }

    #[test]
    fn colors() {
        assert_eq!(color_hex(&[1.0, 0.0, 0.5, 1.0]).as_deref(), Some("#FF0080"));
        assert_eq!(color_hex(&[0.2, 0.4, 0.6]).as_deref(), Some("#336699"));
        assert_eq!(color_hex(&[0.5, 1.0]).as_deref(), Some("#808080"));
        assert_eq!(
            color_hex(&[2.0, -1.0, 0.0, 1.0]).as_deref(),
            Some("#FF0000")
        );
        assert_eq!(color_hex(&[]), None);
        assert_eq!(color_hex(&[0.0; 5]), None);
    }

    #[test]
    fn priorities() {
        assert_eq!(priority_label(0), "none");
        assert_eq!(priority_label(1), "high");
        assert_eq!(priority_label(5), "medium");
        assert_eq!(priority_label(9), "low");
        assert_eq!(priority_label(10), "invalid");
    }

    #[test]
    fn iso_dates() {
        assert_eq!(iso_utc(0.0), "1970-01-01T00:00:00Z");
        assert_eq!(iso_utc(951_782_400.0), "2000-02-29T00:00:00Z");
        assert_eq!(iso_utc(1_774_746_000.5), "2026-03-29T01:00:00Z");
        assert_eq!(iso_utc(-1.0), "1969-12-31T23:59:59Z");
    }

    #[test]
    fn all_day_end_forms() {
        let start = 1_000_000.0;
        let inclusive = all_day_end(start, start + 86_399.0);
        assert!(inclusive.end_is_inclusive_235959);
        assert_eq!(inclusive.days_inclusive, 1);

        let exclusive = all_day_end(start, start + 86_400.0);
        assert!(!exclusive.end_is_inclusive_235959);
        assert_eq!(exclusive.days_inclusive, 1);

        let two_days = all_day_end(start, start + 2.0 * 86_400.0 - 1.0);
        assert_eq!(two_days.days_inclusive, 2);
        // 23 h and 25 h DST days stay recognisable as one inclusive day.
        let short_day = all_day_end(start, start + 82_799.0);
        assert_eq!(short_day.days_inclusive, 1);
        assert!(short_day.end_is_inclusive_235959);
        let long_day = all_day_end(start, start + 89_999.0);
        assert_eq!(long_day.days_inclusive, 1);
        assert!(long_day.end_is_inclusive_235959);
        assert!(!all_day_end(start, start + 82_800.0).end_is_inclusive_235959);
    }
}
