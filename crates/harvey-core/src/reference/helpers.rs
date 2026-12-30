//! Read helpers for the services that reference a list (matters, invoices, …).

use harvey_db::repos::ref_value as repo;
use harvey_db::repos::ref_value::{RefTagRow, RefValueRow};
use sqlx::SqliteConnection;

use super::{NOT_FOUND, RefColor, RefList, RefSemantic, RefTag, RefValue, StatusSemantic};
use crate::fields::invalid;
use crate::{CoreError, Ctx, Id};

/// A list column of a record that is written: see [`in_tx::ensure_assignable`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RefAssignment {
    /// The caller's field, which an error names.
    pub field: &'static str,
    /// The list the value must be of.
    pub list: RefList,
    /// The stored value; `None` on a new record.
    pub before: Option<Id>,
    /// The value to store.
    pub after: Option<Id>,
}

/// The helpers on an open transaction, for a service that reads a list in the middle of its own write.
pub mod in_tx {
    use super::*;

    /// The id of `list`'s default value.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "ref_value" }` when the list has no default (it is not seeded yet); a database error.
    pub async fn default_for(conn: &mut SqliteConnection, list: RefList) -> Result<Id, CoreError> {
        repo::default_of(conn, list.as_str())
            .await?
            .ok_or(NOT_FOUND)
    }

    /// The value a new record gets when only `semantic` fits: the default of its list if it carries it, else the first
    /// active value that does, by position.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "ref_value" }` when no active value carries it (the list is not seeded yet); a database
    /// error.
    pub async fn default_with_semantic<S: StatusSemantic>(
        conn: &mut SqliteConnection,
        semantic: S,
    ) -> Result<Id, CoreError> {
        let semantic: RefSemantic = semantic.into();
        let values = repo::list(conn, S::LIST.as_str()).await?;
        values
            .iter()
            .filter(|v| v.active && v.semantic.as_deref() == Some(semantic.as_str()))
            // The default first; ties keep the position order.
            .min_by_key(|v| !v.is_default)
            .map(|v| v.id)
            .ok_or(NOT_FOUND)
    }

    /// The value `id` as a record that uses it shows it.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "ref_value" }` for an unknown id; a database error.
    pub async fn tag_of(conn: &mut SqliteConnection, id: Id) -> Result<RefTag, CoreError> {
        let row = repo::get(conn, id).await?.ok_or(NOT_FOUND)?;
        RefTagRow {
            id: row.id,
            label: row.label,
            color: row.color,
            semantic: row.semantic,
            active: row.active,
        }
        .try_into()
    }

    /// Checks the values a record newly refers to: each one is of its list, then each one is active. A column that
    /// keeps its value is not checked, so a value that was deactivated since stays where it is.
    ///
    /// # Errors
    ///
    /// `Validation { field, key: "ref.wrong_list" | "ref.inactive" }` on the field of the first refused value;
    /// `NotFound { entity: "ref_value" }` for an unknown id; a database error.
    pub async fn ensure_assignable(
        conn: &mut SqliteConnection,
        columns: &[RefAssignment],
    ) -> Result<(), CoreError> {
        let mut inactive = None;
        for column in columns {
            let (field, list) = (column.field, column.list);
            let Some(id) = column.after.filter(|_| column.after != column.before) else {
                continue;
            };
            let row = repo::get(conn, id).await?.ok_or(NOT_FOUND)?;
            if row.list != list.as_str() {
                return Err(invalid(field, "ref.wrong_list"));
            }
            if !row.active {
                inactive = inactive.or(Some(field));
            }
        }
        match inactive {
            Some(field) => Err(invalid(field, "ref.inactive")),
            None => Ok(()),
        }
    }

    /// The ids of `list`'s values that carry `semantic`, by position, inactive ones included.
    ///
    /// # Errors
    ///
    /// `Validation { field: "semantic", key: "ref.semantic_invalid" }` when `semantic` is not one of `list`'s; a
    /// database error.
    pub async fn values_with_semantic(
        conn: &mut SqliteConnection,
        list: RefList,
        semantic: impl Into<RefSemantic>,
    ) -> Result<Vec<Id>, CoreError> {
        let semantic = semantic.into();
        if !list.semantics().contains(&semantic) {
            return Err(semantic_invalid());
        }
        Ok(repo::ids_with_semantic(conn, list.as_str(), semantic.as_str()).await?)
    }

    /// The semantic of value `id` (`None` on a non-status list).
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "ref_value" }` for an unknown id; a database error.
    pub async fn semantic_of(
        conn: &mut SqliteConnection,
        id: Id,
    ) -> Result<Option<RefSemantic>, CoreError> {
        let row = repo::get(conn, id).await?.ok_or(NOT_FOUND)?;
        semantic_in(id, row.semantic.as_deref())
    }

    /// Checks that value `id` belongs to `list`, as the referencing-column triggers do.
    ///
    /// # Errors
    ///
    /// `Validation { field: "ref_value", key: "ref.wrong_list" }` when it belongs to another list;
    /// `NotFound { entity: "ref_value" }` for an unknown id; a database error.
    pub async fn ensure_in_list(
        conn: &mut SqliteConnection,
        id: Id,
        list: RefList,
    ) -> Result<(), CoreError> {
        let row = repo::get(conn, id).await?.ok_or(NOT_FOUND)?;
        if row.list == list.as_str() {
            Ok(())
        } else {
            Err(CoreError::Validation {
                field: "ref_value",
                key: "ref.wrong_list",
            })
        }
    }

    /// Checks that value `id` can be chosen for `field`: it belongs to `list` and it is active. `stored` is what the
    /// record holds today (`None` on a creation): a value that does not change is accepted when it is inactive.
    ///
    /// # Errors
    ///
    /// `Validation { field, key: "ref.wrong_list" }` when it belongs to another list;
    /// `Validation { field, key: "ref.inactive" }` when it is inactive and new or changed;
    /// `NotFound { entity: "ref_value" }` for an unknown id; a database error.
    pub async fn ensure_selectable(
        conn: &mut SqliteConnection,
        id: Id,
        list: RefList,
        field: &'static str,
        stored: Option<Id>,
    ) -> Result<(), CoreError> {
        let row = repo::get(conn, id).await?.ok_or(NOT_FOUND)?;
        let key = if row.list != list.as_str() {
            "ref.wrong_list"
        } else if !row.active && stored != Some(id) {
            "ref.inactive"
        } else {
            return Ok(());
        };
        Err(CoreError::Validation { field, key })
    }
}

/// [`in_tx::default_for`] in its own read transaction.
///
/// # Errors
///
/// As [`in_tx::default_for`].
pub async fn default_for(ctx: &Ctx, list: RefList) -> Result<Id, CoreError> {
    ctx.read(|c| Box::pin(in_tx::default_for(c, list))).await
}

/// [`in_tx::values_with_semantic`] in its own read transaction.
///
/// # Errors
///
/// As [`in_tx::values_with_semantic`].
pub async fn values_with_semantic(
    ctx: &Ctx,
    list: RefList,
    semantic: impl Into<RefSemantic>,
) -> Result<Vec<Id>, CoreError> {
    let semantic = semantic.into();
    ctx.read(|c| Box::pin(in_tx::values_with_semantic(c, list, semantic)))
        .await
}

/// [`in_tx::semantic_of`] in its own read transaction.
///
/// # Errors
///
/// As [`in_tx::semantic_of`].
pub async fn semantic_of(ctx: &Ctx, id: Id) -> Result<Option<RefSemantic>, CoreError> {
    ctx.read(|c| Box::pin(in_tx::semantic_of(c, id))).await
}

/// [`in_tx::ensure_in_list`] in its own read transaction.
///
/// # Errors
///
/// As [`in_tx::ensure_in_list`].
pub async fn ensure_in_list(ctx: &Ctx, id: Id, list: RefList) -> Result<(), CoreError> {
    ctx.read(|c| Box::pin(in_tx::ensure_in_list(c, id, list)))
        .await
}

/// `Validation { field: "semantic", key: "ref.semantic_invalid" }`.
pub(crate) const fn semantic_invalid() -> CoreError {
    CoreError::Validation {
        field: "semantic",
        key: "ref.semantic_invalid",
    }
}

/// The DTO of a row. The texts were checked by the table's `CHECK`s, so a parse failure is a bug: logged by id,
/// `Internal`.
pub(super) fn to_value(row: RefValueRow, in_use: bool) -> Result<RefValue, CoreError> {
    let bad = |column: &'static str| out_of_schema(row.id, column);
    let list = list_of(&row)?;
    let color = RefColor::parse(&row.color).ok_or_else(|| bad("color"))?;
    let semantic = semantic_in(row.id, row.semantic.as_deref())?;
    let position = u32::try_from(row.position).map_err(|_| bad("position"))?;
    Ok(RefValue {
        id: row.id,
        list,
        label: row.label,
        code: row.code,
        color,
        position,
        semantic,
        is_default: row.is_default,
        active: row.active,
        in_use,
    })
}

impl TryFrom<RefTagRow> for RefTag {
    type Error = CoreError;

    /// `Internal` for a text the table's `CHECK`s forbid.
    fn try_from(row: RefTagRow) -> Result<Self, CoreError> {
        let color = RefColor::parse(&row.color).ok_or_else(|| out_of_schema(row.id, "color"))?;
        let semantic = semantic_in(row.id, row.semantic.as_deref())?;
        Ok(Self {
            id: row.id,
            label: row.label,
            color,
            semantic,
            active: row.active,
        })
    }
}

/// The semantic of the row `id`, whose column holds `text`.
fn semantic_in(id: Id, text: Option<&str>) -> Result<Option<RefSemantic>, CoreError> {
    text.map(|text| RefSemantic::parse(text).ok_or_else(|| out_of_schema(id, "semantic")))
        .transpose()
}

/// The list of a row (see [`to_value`] for a parse failure).
pub(super) fn list_of(row: &RefValueRow) -> Result<RefList, CoreError> {
    RefList::parse(&row.list).ok_or_else(|| out_of_schema(row.id, "list"))
}

/// A column holds text outside the schema's `CHECK` set: a bug, logged by id and column.
fn out_of_schema(id: Id, column: &'static str) -> CoreError {
    tracing::error!(%id, column, "ref_value row out of the schema's sets");
    CoreError::Internal
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{SEEDED_USER_ID, UtcInstant};

    fn row() -> RefValueRow {
        let t = UtcInstant::from_millisecond_unchecked(0);
        RefValueRow {
            id: Id::new(),
            list: "matter_status".into(),
            label: "Ouvert".into(),
            code: None,
            color: "indigo".into(),
            position: 0,
            semantic: Some("open".into()),
            is_default: true,
            active: true,
            created_at: t,
            updated_at: t,
            created_by: SEEDED_USER_ID,
            updated_by: SEEDED_USER_ID,
        }
    }

    #[test]
    fn rows_out_of_the_sets_are_internal() {
        assert!(to_value(row(), true).unwrap().in_use);
        let mut r = row();
        r.list = "x".into();
        assert_eq!(to_value(r, false), Err(CoreError::Internal));
        let mut r = row();
        r.color = "rouge".into();
        assert_eq!(to_value(r, false), Err(CoreError::Internal));
        let mut r = row();
        r.semantic = Some("x".into());
        assert_eq!(to_value(r, false), Err(CoreError::Internal));
        let mut r = row();
        r.position = -1;
        assert_eq!(to_value(r, false), Err(CoreError::Internal));
    }
}
