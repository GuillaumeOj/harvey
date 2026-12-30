//! What every typed text field shares: trimming, lengths, countries. The rules and their keys stay with each entity.

use std::str::FromStr;

use crate::{CoreError, LocalDate};

pub(crate) const fn invalid(field: &'static str, key: &'static str) -> CoreError {
    CoreError::Validation { field, key }
}

/// `text` trimmed; nothing when that leaves it empty.
pub(crate) fn clean(text: &str) -> Option<String> {
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

/// Applies a patch field: `None` leaves `slot`, anything else is normalised by `f` (`None` = cleared).
pub(crate) fn set_text(
    slot: &mut Option<String>,
    patch: &Option<String>,
    f: fn(&str) -> Option<String>,
) {
    if let Some(text) = patch {
        *slot = f(text);
    }
}

/// Applies a date patch: `None` leaves `slot`, a blank text clears it, anything else must be a real `YYYY-MM-DD` date.
///
/// # Errors
///
/// `Validation { field, key }` otherwise.
pub(crate) fn set_date(
    slot: &mut Option<LocalDate>,
    patch: Option<&str>,
    field: &'static str,
    key: &'static str,
) -> Result<(), CoreError> {
    set_parsed(slot, patch, invalid(field, key))
}

/// Applies a patch field that is not stored as text: `None` leaves `slot`, an empty text clears it.
///
/// # Errors
///
/// `error` when the text does not parse.
pub(crate) fn set_parsed<T: FromStr>(
    slot: &mut Option<T>,
    patch: Option<&str>,
    error: CoreError,
) -> Result<(), CoreError> {
    if let Some(text) = patch {
        *slot = clean(text)
            .map(|text| text.parse())
            .transpose()
            .map_err(|_| error)?;
    }
    Ok(())
}

/// Refuses a `value` over `max` characters.
///
/// # Errors
///
/// `Validation { field, key }`.
pub(crate) fn ensure_length(
    field: &'static str,
    value: Option<&str>,
    max: usize,
    key: &'static str,
) -> Result<(), CoreError> {
    if is_over(value, max) {
        return Err(invalid(field, key));
    }
    Ok(())
}

/// Whether `value` is over `max` characters.
pub(crate) fn is_over(value: Option<&str>, max: usize) -> bool {
    value.is_some_and(|text| text.chars().count() > max)
}

/// Two upper-case ASCII letters: the shape of an ISO 3166-1 alpha-2 code.
pub(crate) fn is_country(text: &str) -> bool {
    text.len() == 2 && text.bytes().all(|b| b.is_ascii_uppercase())
}
