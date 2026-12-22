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

pub mod contact_point;
pub mod firm_profile;
pub mod person;
pub mod ref_value;
