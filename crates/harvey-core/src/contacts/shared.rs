//! What persons, companies and clients share besides the points: the notes of a patch, the search and the page of a
//! list, the display name of a person. Matters (#70) use most of it too.

use harvey_db::repos::contact_point::{ContactPointRow, Owner};
use harvey_db::repos::person::{Archived, Direction};
use harvey_db::repos::{company, person};
use sqlx::SqliteConnection;

use super::types::{ArchivedFilter, ContactPoint};
use super::{COMPANY, PERSON};
use crate::fields::{clean, invalid};
use crate::fold::fold;
use crate::richtext::{RichText, RichTextColumns, RichTextDocument, RichTextError};
use crate::settings::SortDirection;
use crate::{CoreError, Id};

/// The longest search, in characters.
const MAX_QUERY: usize = 200;
/// The largest page.
const MAX_LIMIT: u32 = 500;

/// The country of an address as it is stored: upper case, `FR` when the input names none. Its shape is not checked.
pub(super) fn address_country(country: Option<&str>) -> String {
    country
        .and_then(clean)
        .map_or_else(|| "FR".to_owned(), |country| country.to_ascii_uppercase())
}

/// Returned by a write closure that finds nothing to change: the caller turns it back into a read. Never leaves the
/// service.
pub(crate) const NOTHING_TO_DO: CoreError = CoreError::Conflict {
    key: "contact.nothing_to_do",
};

/// `done`, or what `read` gives when the write found nothing to change.
///
/// # Errors
///
/// Those of `done` and `read`.
pub(crate) async fn or_unchanged<T>(
    done: Result<T, CoreError>,
    read: impl Future<Output = Result<T, CoreError>>,
) -> Result<T, CoreError> {
    match done {
        Err(e) if e == NOTHING_TO_DO => read.await,
        done => done,
    }
}

/// The notes of a patch, parsed before the write transaction: `None` leaves the stored ones. The error waits for its
/// turn in the order of the rules.
pub(crate) type NotesPatch = Option<Result<RichTextColumns, RichTextError>>;

/// Parses the notes of a patch.
pub(crate) fn parse_notes(notes: Option<&RichTextDocument>) -> NotesPatch {
    notes.map(|notes| notes.to_rich_text().map(|n| n.to_columns()))
}

/// Applies the notes of a patch, which the caller knows as `field`, to their two columns.
///
/// # Errors
///
/// `Validation { field, key: "rich_text.*" }`.
pub(crate) fn set_notes(
    json: &mut Option<String>,
    text: &mut Option<String>,
    patch: &NotesPatch,
    field: &'static str,
) -> Result<(), CoreError> {
    if let Some(notes) = patch {
        let columns = notes.as_ref().map_err(|e| e.for_field(field))?;
        json.clone_from(&columns.json);
        text.clone_from(&columns.text);
    }
    Ok(())
}

/// The notes of the stored record `id` of `entity`; `None` when empty.
///
/// # Errors
///
/// `Internal` when they do not parse.
pub(crate) fn stored_notes(
    entity: &'static str,
    id: Id,
    json: Option<&str>,
) -> Result<Option<RichTextDocument>, CoreError> {
    match json {
        None => Ok(None),
        json => Ok(Some(
            (&RichText::from_stored(entity, id, json)?).try_into()?,
        )),
    }
}

/// The points of stored rows, in their order.
///
/// # Errors
///
/// `Internal` for a kind the table's `CHECK` forbids.
pub(super) fn contact_points(rows: Vec<ContactPointRow>) -> Result<Vec<ContactPoint>, CoreError> {
    rows.into_iter().map(ContactPoint::try_from).collect()
}

/// How a person is named wherever another record shows them: « Prénom Nom », the last name alone without a first name.
/// A company has its name as `last_name` and no first name.
pub(crate) fn display_name(first_name: Option<&str>, last_name: &str) -> String {
    match first_name {
        Some(first_name) => format!("{first_name} {last_name}"),
        None => last_name.to_owned(),
    }
}

/// The [`display_name`] of the person or the company `owner`, archived or not. It reads nothing else of it.
///
/// # Errors
///
/// `NotFound { entity: "person" | "company" }`; a database error.
pub(crate) async fn contact_name(
    conn: &mut SqliteConnection,
    owner: Owner,
) -> Result<String, CoreError> {
    match owner {
        Owner::Person(id) => person::names(conn, &[id])
            .await?
            .pop()
            .map(|name| display_name(name.first_name.as_deref(), &name.last_name))
            .ok_or(CoreError::NotFound { entity: PERSON }),
        Owner::Company(id) => company::names(conn, &[id])
            .await?
            .pop()
            .map(|company| company.name)
            .ok_or(CoreError::NotFound { entity: COMPANY }),
    }
}

/// How a list sorted by last name shows a person: « Nom Prénom », the last name alone without a first name. A company
/// is as in [`display_name`].
pub(crate) fn list_name(first_name: Option<&str>, last_name: &str) -> String {
    match first_name {
        Some(first_name) => format!("{last_name} {first_name}"),
        None => last_name.to_owned(),
    }
}

/// The trimmed search text of a list filter, once it and the page size are checked.
///
/// # Errors
///
/// `Validation`: `query` (`too_long`), `limit` (`limit_invalid`).
pub(crate) fn list_text<'a>(
    query: Option<&'a str>,
    limit: u32,
    too_long: &'static str,
    limit_invalid: &'static str,
) -> Result<&'a str, CoreError> {
    let text = query.unwrap_or_default().trim();
    if text.chars().count() > MAX_QUERY {
        return Err(invalid("query", too_long));
    }
    ensure_limit(limit, limit_invalid)?;
    Ok(text)
}

/// Checks the page size of a list.
///
/// # Errors
///
/// `Validation { field: "limit", key }`.
pub(crate) fn ensure_limit(limit: u32, key: &'static str) -> Result<(), CoreError> {
    if (1..=MAX_LIMIT).contains(&limit) {
        Ok(())
    } else {
        Err(invalid("limit", key))
    }
}

/// The folded words of a search.
pub(crate) fn search_words(text: &str) -> Vec<String> {
    fold(text).split_whitespace().map(str::to_owned).collect()
}

impl From<ArchivedFilter> for Archived {
    fn from(filter: ArchivedFilter) -> Self {
        match filter {
            ArchivedFilter::Exclude => Self::Exclude,
            ArchivedFilter::Include => Self::Include,
            ArchivedFilter::Only => Self::Only,
        }
    }
}

impl From<SortDirection> for Direction {
    fn from(direction: SortDirection) -> Self {
        match direction {
            SortDirection::Asc => Self::Asc,
            SortDirection::Desc => Self::Desc,
        }
    }
}
