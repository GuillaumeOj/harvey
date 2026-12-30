//! What every typed text field shares: trimming, lengths, countries. The rules and their keys stay with each entity.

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
    if let Some(text) = patch {
        *slot = clean(text)
            .map(|date| date.parse())
            .transpose()
            .map_err(|_| invalid(field, key))?;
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
