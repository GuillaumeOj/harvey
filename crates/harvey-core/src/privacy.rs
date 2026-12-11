//! Privacy plumbing (NFR-02): values that must never reach a log.
//!
//! Logging rule: log entity names, ids, counts and error kinds or keys. Never field values, rich text, search
//! queries, file names or paths. Every domain struct that holds personal data implements `Debug` through
//! [`redacted_debug!`](crate::redacted_debug) (or wraps its fields in [`Redacted`]); none derives `Debug`.

use std::fmt;
use std::ops::Deref;

use serde::{Deserialize, Serialize};

/// A value that prints as `[redacted]` in `Debug` and `Display`.
///
/// It redacts logs, not storage: serde is transparent, so the value is stored and sent as itself.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Redacted<T>(pub T);

impl<T> fmt::Debug for Redacted<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[redacted]")
    }
}

impl<T> fmt::Display for Redacted<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[redacted]")
    }
}

impl<T> Deref for Redacted<T> {
    type Target = T;

    fn deref(&self) -> &T {
        &self.0
    }
}

/// Implements `Debug` for a struct as `Type { id: <id> }`, naming only its id field.
///
/// ```
/// struct Contact { id: u32, name: String }
/// harvey_core::redacted_debug!(Contact, id);
/// let c = Contact { id: 7, name: "Jeanne Dupont".into() };
/// assert_eq!(format!("{c:?}"), "Contact { id: 7 }");
/// ```
#[macro_export]
macro_rules! redacted_debug {
    ($ty:ident, $id:ident) => {
        impl ::core::fmt::Debug for $ty {
            fn fmt(&self, f: &mut ::core::fmt::Formatter<'_>) -> ::core::fmt::Result {
                f.debug_struct(::core::stringify!($ty))
                    .field("id", &self.$id)
                    .finish()
            }
        }
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Person {
        id: u32,
        name: String,
    }
    crate::redacted_debug!(Person, id);

    #[test]
    fn redacted_hides_the_value_but_not_storage() {
        let r = Redacted("Jeanne Dupont".to_owned());
        assert_eq!(format!("{r:?} {r}"), "[redacted] [redacted]");
        assert_eq!(r.len(), 13);
        assert_eq!(serde_json::to_string(&r).unwrap(), "\"Jeanne Dupont\"");
        let back: Redacted<String> = serde_json::from_str("\"Jeanne Dupont\"").unwrap();
        assert_eq!(back.0, "Jeanne Dupont");
    }

    #[test]
    fn macro_names_the_id_only() {
        let p = Person {
            id: 9,
            name: "Jeanne Dupont".into(),
        };
        assert_eq!(format!("{p:?}"), "Person { id: 9 }");
        assert_eq!(format!("{p:#?}"), "Person {\n    id: 9,\n}");
        assert_eq!(p.name.len(), 13);
    }
}
