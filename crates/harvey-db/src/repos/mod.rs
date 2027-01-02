//! SQL repositories: one module per table, functions taking `&mut SqliteConnection` so they run inside the caller's
//! transaction. They hold no rules; the services of `harvey-core` do.

/// `Debug` for a type that holds personal data: the listed fields only, every other one is left out.
/// (`harvey_core::redacted_debug!` is out of reach: this crate depends on no workspace crate.)
macro_rules! redacted_debug {
    ($ty:ident { $($field:ident),* }) => {
        impl ::core::fmt::Debug for $ty {
            fn fmt(&self, f: &mut ::core::fmt::Formatter<'_>) -> ::core::fmt::Result {
                f.debug_struct(::core::stringify!($ty))
                    $(.field(::core::stringify!($field), &self.$field))*
                    .finish_non_exhaustive()
            }
        }
    };
}

pub mod change_log;
pub mod client;
pub mod company;
pub mod contact_point;
pub mod duplicate;
pub mod firm_profile;
mod list_query;
pub mod matter;
pub mod matter_party;
pub mod numbering;
mod owner;
pub mod person;
pub mod person_company;
pub mod quick_matter;
pub mod ref_value;
pub mod references;
pub mod rich_text;

use crate::error::DbError;

/// Refuses a table or column name that is not `[a-z_][a-z0-9_]*`. Names come from registries (code, never input).
fn check_identifier(name: &str) -> Result<(), DbError> {
    let mut bytes = name.bytes();
    let valid = bytes
        .next()
        .is_some_and(|b| b.is_ascii_lowercase() || b == b'_')
        && bytes.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
    if valid {
        Ok(())
    } else {
        Err(DbError::Other("db.identifier_invalid"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifiers_are_checked() {
        for ok in ["a", "ref_holder", "_x", "col_2"] {
            assert_eq!(check_identifier(ok), Ok(()), "{ok}");
        }
        for bad in ["", "2a", "A", "a-b", "a b", "a;drop", "a.b"] {
            assert_eq!(
                check_identifier(bad),
                Err(DbError::Other("db.identifier_invalid")),
                "{bad}"
            );
        }
    }
}
