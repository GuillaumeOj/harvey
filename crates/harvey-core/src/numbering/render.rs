//! [`render`]: a reference from a pattern, and the keys of its counter.

use std::fmt::{self, Write as _};

use super::pattern::Segment;
use super::{NumberingError, NumberingReset, NumberingScope, Pattern};
use crate::{Id, LocalDate};

/// The values a reference is made of. `Debug` hides the codes: a client's names the client.
#[derive(Clone, Copy)]
pub struct RenderCtx<'a> {
    /// The creation (matter) or issue (invoice) date, in the local time zone.
    pub local_date: LocalDate,
    /// The sequence value.
    pub seq: u32,
    /// The code of the practice area, for `{AREA}`. Empty is none.
    pub area_code: Option<&'a str>,
    /// The client's short code, for `{CLIENT}`. Empty is none.
    pub client_short_code: Option<&'a str>,
}

impl fmt::Debug for RenderCtx<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RenderCtx")
            .field("local_date", &self.local_date)
            .field("seq", &self.seq)
            .finish_non_exhaustive()
    }
}

/// What `ctx` lacks for `pattern`: [`NumberingError::AreaCodeMissing`], then
/// [`NumberingError::ClientShortCodeMissing`].
#[must_use]
pub fn missing_codes(pattern: &Pattern, ctx: &RenderCtx<'_>) -> Vec<NumberingError> {
    let uses = |segment| pattern.segments().contains(&segment);
    let mut missing = Vec::new();
    if given(ctx.area_code).is_none() && uses(Segment::Area) {
        missing.push(NumberingError::AreaCodeMissing);
    }
    if given(ctx.client_short_code).is_none() && uses(Segment::Client) {
        missing.push(NumberingError::ClientShortCodeMissing);
    }
    missing
}

/// `code`, unless it is empty.
fn given(code: Option<&str>) -> Option<&str> {
    code.filter(|c| !c.is_empty())
}

/// The reference of `ctx`. A sequence wider than its `{SEQ:n}` is written in full.
///
/// # Errors
///
/// The first of [`missing_codes`].
pub fn render(pattern: &Pattern, ctx: &RenderCtx<'_>) -> Result<String, NumberingError> {
    if let Some(&error) = missing_codes(pattern, ctx).first() {
        return Err(error);
    }
    let date = ctx.local_date.as_date();
    let mut out = String::new();
    for segment in pattern.segments() {
        // Writing to a `String` does not fail.
        let _ = match segment {
            Segment::Literal(text) => out.write_str(text),
            Segment::Year => write!(out, "{:04}", date.year()),
            Segment::ShortYear => write!(out, "{:02}", date.year() % 100),
            Segment::Month => write!(out, "{:02}", date.month()),
            Segment::Seq(width) => write!(out, "{:0width$}", ctx.seq, width = usize::from(*width)),
            Segment::Area => out.write_str(ctx.area_code.unwrap_or_default()),
            Segment::Client => out.write_str(ctx.client_short_code.unwrap_or_default()),
        };
    }
    Ok(out)
}

/// The period a counter belongs to: `""`, `YYYY` or `YYYY-MM`.
#[must_use]
pub fn period_key(reset: NumberingReset, date: LocalDate) -> String {
    let date = date.as_date();
    match reset {
        NumberingReset::Never => String::new(),
        NumberingReset::Yearly => format!("{:04}", date.year()),
        NumberingReset::Monthly => format!("{:04}-{:02}", date.year(), date.month()),
    }
}

/// The scope a counter belongs to: the practice area's id, or `""` with a global counter (or without an area, which
/// a per-area scheme refuses before it counts).
#[must_use]
pub fn scope_key(scope: NumberingScope, practice_area_id: Option<Id>) -> String {
    match (scope, practice_area_id) {
        (NumberingScope::PracticeArea, Some(id)) => id.to_string(),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn date(text: &str) -> LocalDate {
        text.parse().unwrap()
    }

    fn ctx(seq: u32) -> RenderCtx<'static> {
        RenderCtx {
            local_date: date("2026-03-09"),
            seq,
            area_code: Some("FAM"),
            client_short_code: Some("DUP"),
        }
    }

    fn rendered(text: &str, ctx: &RenderCtx<'_>) -> Result<String, NumberingError> {
        render(&Pattern::parse(text).unwrap(), ctx)
    }

    #[test]
    fn tokens_and_literals() {
        let cases = [
            ("{YYYY}-{SEQ:4}", 42, "2026-0042"),
            ("{YY}/{SEQ:3}", 42, "26/042"),
            ("{AREA}-{YYYY}-{SEQ:3}", 1, "FAM-2026-001"),
            ("{CLIENT}.{MM}.{SEQ:1}", 7, "DUP.03.7"),
            ("{{n°}} {SEQ:2}", 5, "{n°}} 05"),
            ("{SEQ:4}", 10_000, "10000"),
            ("{SEQ:8}", 99_999_999, "99999999"),
        ];
        for (text, seq, reference) in cases {
            assert_eq!(rendered(text, &ctx(seq)).unwrap(), reference, "{text}");
        }
    }

    #[test]
    fn years_are_padded() {
        let early = RenderCtx {
            local_date: date("0005-01-01"),
            ..ctx(1)
        };
        assert_eq!(
            rendered("{YYYY}/{YY}/{SEQ:1}", &early).unwrap(),
            "0005/05/1"
        );
    }

    #[test]
    fn a_code_the_pattern_uses_is_required() {
        for none in [None, Some("")] {
            let bare = RenderCtx {
                area_code: none,
                client_short_code: none,
                ..ctx(1)
            };
            assert_eq!(
                rendered("{CLIENT}{AREA}{SEQ:1}", &bare),
                Err(NumberingError::AreaCodeMissing)
            );
            assert_eq!(
                missing_codes(&Pattern::parse("{CLIENT}{AREA}{SEQ:1}").unwrap(), &bare),
                [
                    NumberingError::AreaCodeMissing,
                    NumberingError::ClientShortCodeMissing
                ]
            );
            assert_eq!(
                rendered("{CLIENT}{SEQ:1}", &bare),
                Err(NumberingError::ClientShortCodeMissing)
            );
            // A code the pattern does not use is not asked for.
            assert_eq!(rendered("{SEQ:1}", &bare).unwrap(), "1");
        }
        for (error, field, key) in [
            (
                NumberingError::AreaCodeMissing,
                "practice_area_id",
                "numbering.area_code_missing",
            ),
            (
                NumberingError::ClientShortCodeMissing,
                "client.short_code",
                "numbering.client_short_code_missing",
            ),
        ] {
            assert_eq!((error.field(), error.key()), (field, key));
        }
    }

    #[test]
    fn debug_hides_the_codes() {
        let shown = format!("{:?}", ctx(1));
        assert!(!shown.contains("FAM") && !shown.contains("DUP"), "{shown}");
    }

    #[test]
    fn period_keys_at_the_ends_of_years_and_months() {
        use NumberingReset::{Monthly, Never, Yearly};
        let cases = [
            (Never, "2026-12-31", ""),
            (Yearly, "2026-12-31", "2026"),
            (Yearly, "2027-01-01", "2027"),
            (Monthly, "2026-01-31", "2026-01"),
            (Monthly, "2026-02-01", "2026-02"),
            (Monthly, "2026-12-31", "2026-12"),
            (Monthly, "2027-01-01", "2027-01"),
            (Yearly, "0001-01-01", "0001"),
        ];
        for (reset, day, key) in cases {
            assert_eq!(period_key(reset, date(day)), key, "{reset} {day}");
        }
    }

    #[test]
    fn scope_keys() {
        use NumberingScope::{Global, PracticeArea};
        let id = Id::new();
        assert_eq!(scope_key(Global, Some(id)), "");
        assert_eq!(scope_key(Global, None), "");
        assert_eq!(scope_key(PracticeArea, Some(id)), id.to_string());
        assert_eq!(scope_key(PracticeArea, None), "");
    }
}
