//! What every list that the user reorders shares.

use crate::Id;

/// `rows` in the order of `ids`; `None` unless `ids` holds the id of each of them exactly once.
pub(crate) fn in_order<T>(
    mut rows: Vec<T>,
    id_of: impl Fn(&T) -> Id,
    ids: &[Id],
) -> Option<Vec<T>> {
    let ordered = ids
        .iter()
        .map(|id| {
            let index = rows.iter().position(|row| id_of(row) == *id)?;
            Some(rows.remove(index))
        })
        .collect::<Option<Vec<_>>>()?;
    rows.is_empty().then_some(ordered)
}
