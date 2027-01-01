//! The pattern grammar (SPEC Appendix B): `{YYYY}`, `{YY}`, `{MM}`, `{SEQ:n}`, `{AREA}`, `{CLIENT}` and literal text,
//! with `{{` for a literal `{`.

use std::collections::BTreeSet;
use std::fmt;

use super::NumberingError;
use crate::fields::is_over;

/// The longest pattern, in characters.
pub const MAX_PATTERN_CHARS: usize = 100;

/// The widest `{SEQ:n}`.
const MAX_SEQ_WIDTH: u8 = 8;

#[derive(Clone, PartialEq, Eq)]
pub(super) enum Segment {
    /// Never empty, never next to another literal.
    Literal(String),
    Year,
    ShortYear,
    Month,
    /// The width, 1 to 8.
    Seq(u8),
    Area,
    Client,
}

/// A well-formed pattern: known tokens and exactly one sequence. `Display` prints it back; `Debug` hides it, as its
/// literal text is the user's.
#[derive(Clone, PartialEq, Eq)]
pub struct Pattern {
    segments: Vec<Segment>,
}

/// What a scan found. A refused text keeps its segments: [`validate`](super::validate) checks them too.
pub(super) struct Scan {
    pub(super) segments: Vec<Segment>,
    pub(super) errors: BTreeSet<NumberingError>,
}

impl Scan {
    /// The pattern of a text without error, which is the only way to make a [`Pattern`].
    pub(super) fn into_pattern(self) -> Result<Pattern, BTreeSet<NumberingError>> {
        if self.errors.is_empty() {
            Ok(Pattern {
                segments: self.segments,
            })
        } else {
            Err(self.errors)
        }
    }
}

impl Pattern {
    /// Reads a pattern. This checks the text only: the rules of a reset, a scope and a target are
    /// [`validate`](super::validate)'s.
    ///
    /// # Errors
    ///
    /// The first error of the text, in the order of [`NumberingError`].
    pub fn parse(text: &str) -> Result<Self, NumberingError> {
        // A refused text has at least one error.
        scan(text)
            .into_pattern()
            .map_err(|errors| errors.into_iter().next().expect("an error"))
    }

    pub(super) fn segments(&self) -> &[Segment] {
        &self.segments
    }
}

fn push_literal(segments: &mut Vec<Segment>, text: &str) {
    if text.is_empty() {
        return;
    }
    match segments.last_mut() {
        Some(Segment::Literal(last)) => last.push_str(text),
        _ => segments.push(Segment::Literal(text.to_owned())),
    }
}

/// The segment of the token `{name}`.
fn token(name: &str) -> Result<Segment, NumberingError> {
    Ok(match name {
        "YYYY" => Segment::Year,
        "YY" => Segment::ShortYear,
        "MM" => Segment::Month,
        "AREA" => Segment::Area,
        "CLIENT" => Segment::Client,
        _ => {
            let digits = name
                .strip_prefix("SEQ:")
                .filter(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()))
                .ok_or(NumberingError::UnknownToken)?;
            let width = digits
                .parse()
                .ok()
                .filter(|w| (1..=MAX_SEQ_WIDTH).contains(w))
                .ok_or(NumberingError::SeqWidth)?;
            Segment::Seq(width)
        }
    })
}

/// Reads the whole text, whatever its errors. A `{` that meets another `{` or the end before its `}` is
/// unterminated, and the scan goes on from that other `{`.
pub(super) fn scan(text: &str) -> Scan {
    let mut segments = Vec::new();
    let mut errors = BTreeSet::new();
    if is_over(Some(text), MAX_PATTERN_CHARS) {
        errors.insert(NumberingError::TooLong);
    }
    let mut sequences = 0_usize;
    let mut rest = text;
    while let Some(open) = rest.find('{') {
        push_literal(&mut segments, &rest[..open]);
        let after = &rest[open + 1..];
        if let Some(next) = after.strip_prefix('{') {
            push_literal(&mut segments, "{");
            rest = next;
            continue;
        }
        let end = after.find(['{', '}']).unwrap_or(after.len());
        let Some(next) = after[end..].strip_prefix('}') else {
            errors.insert(NumberingError::Unterminated);
            rest = &after[end..];
            continue;
        };
        rest = next;
        let segment = token(&after[..end]);
        // A bad width still counts as a sequence.
        if matches!(segment, Ok(Segment::Seq(_)) | Err(NumberingError::SeqWidth)) {
            sequences += 1;
        }
        match segment {
            Ok(segment) => segments.push(segment),
            Err(error) => {
                errors.insert(error);
            }
        }
    }
    push_literal(&mut segments, rest);
    if sequences != 1 {
        errors.insert(if sequences == 0 {
            NumberingError::SeqMissing
        } else {
            NumberingError::SeqMultiple
        });
    }
    Scan { segments, errors }
}

impl fmt::Display for Pattern {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for segment in &self.segments {
            match segment {
                Segment::Literal(text) => f.write_str(&text.replace('{', "{{"))?,
                Segment::Year => f.write_str("{YYYY}")?,
                Segment::ShortYear => f.write_str("{YY}")?,
                Segment::Month => f.write_str("{MM}")?,
                Segment::Seq(width) => write!(f, "{{SEQ:{width}}}")?,
                Segment::Area => f.write_str("{AREA}")?,
                Segment::Client => f.write_str("{CLIENT}")?,
            }
        }
        Ok(())
    }
}

impl fmt::Debug for Pattern {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Pattern").finish_non_exhaustive()
    }
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;
    use crate::numbering::{NumberingReset, NumberingScope, NumberingTarget, validate};

    #[test]
    fn printing_is_canonical() {
        let cases = [
            ("{YYYY}-{SEQ:4}", "{YYYY}-{SEQ:4}"),
            ("{YY}/{MM}/{SEQ:04}", "{YY}/{MM}/{SEQ:4}"),
            ("{AREA}.{CLIENT}.{SEQ:1}", "{AREA}.{CLIENT}.{SEQ:1}"),
            ("{SEQ:000000000000000000000008}", "{SEQ:8}"),
            // A `{` is doubled again; a lone `}` is literal text.
            ("{{YYYY}}{{{SEQ:2}}", "{{YYYY}}{{{SEQ:2}}"),
            ("n° {SEQ:3} é😀}", "n° {SEQ:3} é😀}"),
        ];
        for (text, printed) in cases {
            let pattern = Pattern::parse(text).unwrap();
            assert_eq!(pattern.to_string(), printed, "{text}");
            assert!(Pattern::parse(printed).unwrap() == pattern, "{text}");
        }
    }

    #[test]
    fn adjacent_literals_are_merged() {
        let pattern = Pattern::parse("a{{b{SEQ:1}").unwrap();
        assert!(
            pattern.segments() == [Segment::Literal("a{b".to_owned()), Segment::Seq(1)],
            "{pattern}"
        );
    }

    #[test]
    fn first_error_of_the_text() {
        use NumberingError as E;
        let long = format!("{{SEQ:1}}{}", "é".repeat(94));
        let cases = [
            (long.as_str(), E::TooLong),
            ("{SEQ:4", E::Unterminated),
            ("{YY{SEQ:4}", E::Unterminated),
            ("{SEQ:4}{", E::Unterminated),
            ("{SEQ}", E::UnknownToken),
            ("{SEQ:}", E::UnknownToken),
            ("{SEQ:x}", E::UnknownToken),
            ("{SEQ:+4}", E::UnknownToken),
            ("{SEQ: 4}", E::UnknownToken),
            ("{yyyy}{SEQ:4}", E::UnknownToken),
            ("{}{SEQ:4}", E::UnknownToken),
            ("{SEQ:0}", E::SeqWidth),
            ("{SEQ:9}", E::SeqWidth),
            ("{SEQ:99999999999999999999999}", E::SeqWidth),
            ("", E::SeqMissing),
            ("{{SEQ:4}", E::SeqMissing),
            ("{SEQ:4}{SEQ:4}", E::SeqMultiple),
        ];
        for (text, error) in cases {
            assert_eq!(Pattern::parse(text).unwrap_err(), error, "{text}");
        }
    }

    #[test]
    fn a_hundred_characters_are_accepted() {
        let text = format!("{{SEQ:1}}{}", "é".repeat(93));
        assert_eq!(text.chars().count(), MAX_PATTERN_CHARS);
        assert!(Pattern::parse(&text).is_ok());
    }

    #[test]
    fn the_scan_goes_on_after_an_unterminated_token() {
        let errors: Vec<_> = scan("{YY{nope}{SEQ:0}{").errors.into_iter().collect();
        assert_eq!(
            errors,
            [
                NumberingError::Unterminated,
                NumberingError::UnknownToken,
                NumberingError::SeqWidth,
            ]
        );
    }

    #[test]
    fn debug_hides_the_text() {
        let pattern = Pattern::parse("Dupont-{SEQ:4}").unwrap();
        assert_eq!(format!("{pattern:?}"), "Pattern { .. }");
    }

    /// The text of a valid pattern, literal braces and multi-byte characters included.
    fn valid_text() -> impl Strategy<Value = String> {
        fn part() -> impl Strategy<Value = String> {
            prop_oneof![
                Just("{YYYY}".to_owned()),
                Just("{YY}".to_owned()),
                Just("{MM}".to_owned()),
                Just("{AREA}".to_owned()),
                Just("{CLIENT}".to_owned()),
                Just("{{".to_owned()),
                "[-/ .}0-9A-Zé€😀:]{1,4}",
            ]
        }
        (
            prop::collection::vec(part(), 0..6),
            1..=8_u8,
            prop::collection::vec(part(), 0..6),
        )
            .prop_map(|(before, width, after)| {
                format!("{}{{SEQ:{width}}}{}", before.concat(), after.concat())
            })
    }

    /// Strings made mostly of what the scan looks at.
    fn hostile_text() -> impl Strategy<Value = String> {
        prop_oneof![
            any::<String>(),
            "[{}0-9SEQYMAé€😀:]{0,140}",
            prop::collection::vec(
                prop_oneof![
                    Just("{"),
                    Just("}"),
                    Just("SEQ:"),
                    Just("YYYY"),
                    Just("99999999999"),
                    Just("é"),
                    Just("😀"),
                ],
                0..60
            )
            .prop_map(|parts| parts.concat()),
        ]
    }

    proptest! {
        #[test]
        fn parse_print_parse(text in valid_text()) {
            prop_assume!(text.chars().count() <= MAX_PATTERN_CHARS);
            let pattern = Pattern::parse(&text).unwrap();
            let printed = pattern.to_string();
            let again = Pattern::parse(&printed).unwrap();
            prop_assert!(again == pattern, "{printed}");
            prop_assert_eq!(again.to_string(), printed);
        }

        #[test]
        fn no_text_panics(text in hostile_text()) {
            let parsed = Pattern::parse(&text);
            if let Ok(pattern) = &parsed {
                prop_assert!(Pattern::parse(&pattern.to_string()).unwrap() == *pattern);
            }
            for &reset in NumberingReset::ALL {
                for &scope in NumberingScope::ALL {
                    for &target in NumberingTarget::ALL {
                        if let Err(errors) = validate(&text, reset, scope, target) {
                            prop_assert!(errors.is_sorted_by(|a, b| a < b), "{errors:?}");
                        }
                    }
                }
            }
        }
    }
}
