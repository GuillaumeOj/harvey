//! [`validate`]: a pattern against its reset, scope and target.

use super::pattern::{Segment, scan};
use super::{NumberingError, NumberingReset, NumberingScope, NumberingTarget, Pattern};

/// The pattern of a scheme, if the scheme is allowed. It takes the text, so that a bad token does not hide the other
/// errors.
///
/// # Errors
///
/// Every error, each kind once, in the order of [`NumberingError`].
pub fn validate(
    text: &str,
    reset: NumberingReset,
    scope: NumberingScope,
    target: NumberingTarget,
) -> Result<Pattern, Vec<NumberingError>> {
    let mut scan = scan(text);
    let pattern = &scan.pattern;
    let invoice = target == NumberingTarget::Invoice;
    let per_area = scope == NumberingScope::PracticeArea;
    let has_year = pattern.has(&Segment::Year) || pattern.has(&Segment::ShortYear);
    let rules = [
        (
            invoice && pattern.has(&Segment::Area),
            NumberingError::InvoiceAreaNotAllowed,
        ),
        (
            invoice && pattern.has(&Segment::Client),
            NumberingError::InvoiceClientNotAllowed,
        ),
        (
            reset != NumberingReset::Never && !has_year,
            NumberingError::ResetRequiresYear,
        ),
        (
            reset == NumberingReset::Monthly && !pattern.has(&Segment::Month),
            NumberingError::ResetRequiresMonth,
        ),
        (
            !invoice && per_area && !pattern.has(&Segment::Area),
            NumberingError::ScopeRequiresArea,
        ),
        (invoice && per_area, NumberingError::InvoiceGlobalOnly),
    ];
    scan.errors.extend(
        rules
            .into_iter()
            .filter_map(|(broken, error)| broken.then_some(error)),
    );
    if scan.errors.is_empty() {
        Ok(scan.pattern)
    } else {
        Err(scan.errors.into_iter().collect())
    }
}

#[cfg(test)]
mod tests {
    use NumberingError as E;
    use NumberingReset::{Monthly, Never, Yearly};
    use NumberingScope::{Global, PracticeArea};
    use NumberingTarget::{Invoice, Matter};

    use super::*;
    use crate::CoreError;

    #[test]
    fn each_error_has_its_field_and_key() {
        let long = format!("{{SEQ:1}}{}", "x".repeat(94));
        #[rustfmt::skip]
        let cases = [
            (long.as_str(), Never, Global, Matter, E::TooLong, "pattern", "numbering.pattern.too_long"),
            ("{SEQ:1}{", Never, Global, Matter, E::Unterminated, "pattern", "numbering.pattern.unterminated"),
            ("{SEQ:1}{X}", Never, Global, Matter, E::UnknownToken, "pattern", "numbering.pattern.unknown_token"),
            ("{SEQ:9}", Never, Global, Matter, E::SeqWidth, "pattern", "numbering.pattern.seq_width"),
            ("", Never, Global, Matter, E::SeqMissing, "pattern", "numbering.pattern.seq_missing"),
            ("{SEQ:1}{SEQ:2}", Never, Global, Matter, E::SeqMultiple, "pattern", "numbering.pattern.seq_multiple"),
            ("{AREA}{SEQ:1}", Never, Global, Invoice, E::InvoiceAreaNotAllowed, "pattern", "numbering.invoice.area_not_allowed"),
            ("{CLIENT}{SEQ:1}", Never, Global, Invoice, E::InvoiceClientNotAllowed, "pattern", "numbering.invoice.client_not_allowed"),
            ("{SEQ:1}", Yearly, Global, Matter, E::ResetRequiresYear, "reset", "numbering.reset.requires_year"),
            ("{YY}{SEQ:1}", Monthly, Global, Matter, E::ResetRequiresMonth, "reset", "numbering.reset.requires_month"),
            ("{SEQ:1}", Never, PracticeArea, Matter, E::ScopeRequiresArea, "scope", "numbering.scope.requires_area"),
            ("{SEQ:1}", Never, PracticeArea, Invoice, E::InvoiceGlobalOnly, "scope", "numbering.invoice.global_only"),
        ];
        for (text, reset, scope, target, error, field, key) in cases {
            assert_eq!(
                validate(text, reset, scope, target).unwrap_err(),
                [error],
                "{key}"
            );
            assert_eq!(CoreError::from(error), CoreError::Validation { field, key });
            assert_eq!(error.to_string(), format!("{field}: {key}"));
        }
    }

    #[test]
    fn allowed_schemes() {
        let cases = [
            ("{SEQ:4}", Never, Global, Matter),
            ("{YY}{SEQ:4}", Yearly, Global, Invoice),
            ("{YYYY}{MM}{SEQ:4}", Monthly, Global, Invoice),
            ("{CLIENT}-{AREA}-{SEQ:4}", Never, PracticeArea, Matter),
            ("{AREA}{YYYY}{SEQ:4}", Yearly, PracticeArea, Matter),
            ("{MM}{SEQ:4}", Never, Global, Matter),
        ];
        for (text, reset, scope, target) in cases {
            let pattern = validate(text, reset, scope, target).unwrap();
            assert_eq!(pattern.to_string(), text);
        }
    }

    #[test]
    fn several_errors_at_once_in_table_order() {
        let text = format!(
            "{{CLIENT}}{{AREA}}{{nope}}{{SEQ:0}}{{SEQ:1}}{{{}",
            "x".repeat(100)
        );
        assert_eq!(
            validate(&text, Monthly, PracticeArea, Invoice).unwrap_err(),
            [
                E::TooLong,
                E::Unterminated,
                E::UnknownToken,
                E::SeqWidth,
                E::SeqMultiple,
                E::InvoiceAreaNotAllowed,
                E::InvoiceClientNotAllowed,
                E::ResetRequiresYear,
                E::ResetRequiresMonth,
                E::InvoiceGlobalOnly,
            ]
        );
        assert_eq!(
            validate("{yyyy}", Yearly, PracticeArea, Matter).unwrap_err(),
            [
                E::UnknownToken,
                E::SeqMissing,
                E::ResetRequiresYear,
                E::ScopeRequiresArea,
            ]
        );
    }

    #[test]
    fn each_kind_once_and_a_bad_width_is_still_a_sequence() {
        assert_eq!(
            validate("{a}{b}{SEQ:0}", Never, Global, Matter).unwrap_err(),
            [E::UnknownToken, E::SeqWidth]
        );
    }
}
