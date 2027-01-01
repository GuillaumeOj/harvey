//! [`NumberingError`]: what is wrong with a pattern, a scheme or the values of a reference.

use crate::CoreError;

/// One refusal of the numbering engine. It holds no value: the pattern and the reference never reach it.
///
/// The declaration order is the order in which [`validate`](super::validate) reports errors.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, thiserror::Error)]
#[error("{}: {}", self.field(), self.key())]
pub enum NumberingError {
    /// More than [`MAX_PATTERN_CHARS`](super::MAX_PATTERN_CHARS) characters.
    TooLong,
    /// A `{` without its `}`.
    Unterminated,
    /// A `{…}` that is no token.
    UnknownToken,
    /// A `{SEQ:n}` with `n` outside 1 to 8.
    SeqWidth,
    /// No sequence.
    SeqMissing,
    /// More than one sequence.
    SeqMultiple,
    /// `{AREA}` in an invoice pattern.
    InvoiceAreaNotAllowed,
    /// `{CLIENT}` in an invoice pattern.
    InvoiceClientNotAllowed,
    /// A yearly or monthly reset without a year token.
    ResetRequiresYear,
    /// A monthly reset without `{MM}`.
    ResetRequiresMonth,
    /// A per-practice-area matter counter without `{AREA}`.
    ScopeRequiresArea,
    /// A per-practice-area invoice counter.
    InvoiceGlobalOnly,
    /// `{AREA}` without a practice area, or with one that has no code.
    AreaCodeMissing,
    /// `{CLIENT}` without a client short code.
    ClientShortCodeMissing,
}

impl NumberingError {
    /// The field the error is about.
    #[must_use]
    pub const fn field(self) -> &'static str {
        match self {
            Self::TooLong
            | Self::Unterminated
            | Self::UnknownToken
            | Self::SeqWidth
            | Self::SeqMissing
            | Self::SeqMultiple
            | Self::InvoiceAreaNotAllowed
            | Self::InvoiceClientNotAllowed => "pattern",
            Self::ResetRequiresYear | Self::ResetRequiresMonth => "reset",
            Self::ScopeRequiresArea | Self::InvoiceGlobalOnly => "scope",
            Self::AreaCodeMissing => "practice_area_id",
            Self::ClientShortCodeMissing => "client.short_code",
        }
    }

    /// The i18n message key.
    #[must_use]
    pub const fn key(self) -> &'static str {
        match self {
            Self::TooLong => "numbering.pattern.too_long",
            Self::Unterminated => "numbering.pattern.unterminated",
            Self::UnknownToken => "numbering.pattern.unknown_token",
            Self::SeqWidth => "numbering.pattern.seq_width",
            Self::SeqMissing => "numbering.pattern.seq_missing",
            Self::SeqMultiple => "numbering.pattern.seq_multiple",
            Self::InvoiceAreaNotAllowed => "numbering.invoice.area_not_allowed",
            Self::InvoiceClientNotAllowed => "numbering.invoice.client_not_allowed",
            Self::ResetRequiresYear => "numbering.reset.requires_year",
            Self::ResetRequiresMonth => "numbering.reset.requires_month",
            Self::ScopeRequiresArea => "numbering.scope.requires_area",
            Self::InvoiceGlobalOnly => "numbering.invoice.global_only",
            Self::AreaCodeMissing => "numbering.area_code_missing",
            Self::ClientShortCodeMissing => "numbering.client_short_code_missing",
        }
    }
}

impl From<NumberingError> for CoreError {
    fn from(e: NumberingError) -> Self {
        Self::Validation {
            field: e.field(),
            key: e.key(),
        }
    }
}
