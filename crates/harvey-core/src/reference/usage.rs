//! The usage registry: which columns reference which list.

use super::RefList;

/// A column that references `ref_value (id)` for one list, through the referencing-column template of
/// `docs/schema.md` (foreign key `ON DELETE RESTRICT` and the two `ref.wrong_list` triggers).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RefUsage {
    /// The referencing table, `[a-z_][a-z0-9_]*`.
    pub table: &'static str,
    /// The referencing column, `[a-z_][a-z0-9_]*`.
    pub column: &'static str,
    /// The list its values come from.
    pub list: RefList,
}

/// Every referencing column: each feature that adds a `ref_value` foreign key appends its column here, or `in_use`
/// and the delete rule ignore it (the foreign key still refuses the delete, as a `validation.reference_missing` error
/// rather than `ref.in_use`). `tests/schema_registries.rs` fails on a foreign key that is missing here.
pub const REF_USAGES: &[RefUsage] = &[
    RefUsage {
        table: "person_company",
        column: "role_id",
        list: RefList::AffiliationRole,
    },
    client("prospect_status_id", RefList::ProspectStatus),
    client("client_status_id", RefList::ClientStatus),
    client("source_id", RefList::ProspectSource),
    client("expected_area_id", RefList::PracticeArea),
    matter("status_id", RefList::MatterStatus),
    matter("practice_area_id", RefList::PracticeArea),
    RefUsage {
        table: "matter_party",
        column: "role_id",
        list: RefList::PartyRole,
    },
    RefUsage {
        table: "note",
        column: "type_id",
        list: RefList::NoteType,
    },
];

/// A column of the `client` table.
const fn client(column: &'static str, list: RefList) -> RefUsage {
    RefUsage {
        table: "client",
        column,
        list,
    }
}

/// A column of the `matter` table.
const fn matter(column: &'static str, list: RefList) -> RefUsage {
    RefUsage {
        table: "matter",
        column,
        list,
    }
}

/// The `(table, column)` pairs of `usages` that point into `list`.
pub(super) fn columns_of(usages: &[RefUsage], list: RefList) -> Vec<(&'static str, &'static str)> {
    usages
        .iter()
        .filter(|u| u.list == list)
        .map(|u| (u.table, u.column))
        .collect()
}
