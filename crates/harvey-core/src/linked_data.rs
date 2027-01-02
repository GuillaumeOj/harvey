//! The linked-data registry (#54): the columns that keep a person, a company or a client from being hard-deleted
//! (FR-08), and the steps every hard delete shares.
//!
//! In one write transaction: [`prepare_hard_delete`] ([`refuse_linked`] for a client), the entity's own `DELETE`s
//! (errors through [`delete_refused`]), then [`finish_hard_delete`].

use harvey_db::DbError;
use harvey_db::repos::references::is_referenced;

use crate::richtext::{MentionTarget, redact_mentions};
use crate::{Change, CoreError, EntityKey, Id, WriteTx, redact_change_log};

/// A column that references a contact or a client through a foreign key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LinkedData {
    /// The referenced table: `"person"`, `"company"` or `"client"`.
    pub target: &'static str,
    /// The referencing table, `[a-z_][a-z0-9_]*`.
    pub table: &'static str,
    /// The referencing column, `[a-z_][a-z0-9_]*`.
    pub column: &'static str,
}

/// Every referencing column but those of `contact_point`, which belongs to its owner and is deleted with it.
/// `tests/schema_registries.rs` fails on a foreign key that is missing here.
pub const LINKED_DATA: &[LinkedData] = &[
    LinkedData {
        target: "person",
        table: "person_company",
        column: "person_id",
    },
    LinkedData {
        target: "company",
        table: "person_company",
        column: "company_id",
    },
    LinkedData {
        target: "person",
        table: "client",
        column: "person_id",
    },
    LinkedData {
        target: "company",
        table: "client",
        column: "company_id",
    },
    LinkedData {
        target: "client",
        table: "matter",
        column: "client_id",
    },
    LinkedData {
        target: "client",
        table: "note",
        column: "client_id",
    },
    LinkedData {
        target: "person",
        table: "matter_party",
        column: "person_id",
    },
    LinkedData {
        target: "company",
        table: "matter_party",
        column: "company_id",
    },
];

/// The `(table, column)` pairs of `links` that reference `target`.
fn columns_of(links: &[LinkedData], target: &str) -> Vec<(&'static str, &'static str)> {
    links
        .iter()
        .filter(|l| l.target == target)
        .map(|l| (l.table, l.column))
        .collect()
}

/// Refuses when a column of `links` references `target` (`Conflict { key: linked }`), then redacts its mentions.
///
/// # Errors
///
/// See above; those of [`redact_mentions`]; a database error.
pub(crate) async fn prepare_hard_delete(
    tx: &mut WriteTx<'_>,
    target: MentionTarget,
    links: &[LinkedData],
    linked: &'static str,
) -> Result<(), CoreError> {
    refuse_linked(tx, target.entity.name(), target.id, links, linked).await?;
    redact_mentions(tx, target).await
}

/// Refuses when a column of `links` references the row `id` of `target`. All there is to prepare for a record that
/// cannot be mentioned.
///
/// # Errors
///
/// `Conflict { key: linked }`; a database error.
pub(crate) async fn refuse_linked(
    tx: &mut WriteTx<'_>,
    target: &str,
    id: Id,
    links: &[LinkedData],
    linked: &'static str,
) -> Result<(), CoreError> {
    if is_referenced(tx.conn(), id, &columns_of(links, target)).await? {
        return Err(CoreError::Conflict { key: linked });
    }
    Ok(())
}

/// The error of a refused `DELETE`: `Conflict { key: linked }` when a foreign key refuses it, so a column missing from
/// [`LINKED_DATA`] still gives the right message.
pub(crate) fn delete_refused(error: DbError, linked: &'static str) -> CoreError {
    if error.is_foreign_key() {
        CoreError::Conflict { key: linked }
    } else {
        error.into()
    }
}

/// Nulls the diffs of the deleted row and records its content-free `hard_delete`.
///
/// # Errors
///
/// A database error.
pub(crate) async fn finish_hard_delete(
    tx: &mut WriteTx<'_>,
    entity: &'static str,
    id: impl Into<EntityKey>,
) -> Result<(), CoreError> {
    let id = id.into();
    redact_change_log(tx, entity, id.clone()).await?;
    tx.record(Change::hard_delete(entity, id)).await
}
