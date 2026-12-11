//! One text codec for the value types stored as `TEXT` (`Id`, `EntityId`, `UtcInstant`, `LocalDate`).
//!
//! A type with a canonical `Display` and a strict `FromStr` gets, through [`text_value!`], the same text form in
//! SQLite (`TEXT`), serde (a JSON string) and specta (`string`). Decoding goes through `FromStr`, so it is as strict
//! as parsing.

use std::fmt;
use std::marker::PhantomData;
use std::str::FromStr;

/// Serde visitor that accepts a string and parses it with `FromStr`.
pub(crate) struct ParseVisitor<T> {
    expecting: &'static str,
    marker: PhantomData<T>,
}

impl<T> ParseVisitor<T> {
    pub(crate) const fn new(expecting: &'static str) -> Self {
        Self {
            expecting,
            marker: PhantomData,
        }
    }
}

impl<T> serde::de::Visitor<'_> for ParseVisitor<T>
where
    T: FromStr,
    T::Err: fmt::Display,
{
    type Value = T;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.expecting)
    }

    fn visit_str<E: serde::de::Error>(self, v: &str) -> Result<T, E> {
        v.parse().map_err(E::custom)
    }
}

/// Implements sqlx (`TEXT`), serde (string) and specta (`string`) for a type through its `Display` / `FromStr`.
///
/// `text_value!(Type, "what serde expects")`, or `text_value!(Type<T>, T: Bound, "…")` for one generic parameter.
macro_rules! text_value {
    ($ty:ty, $($g:ident : $bound:path,)? $expecting:literal) => {
        impl<$($g: $bound)?> ::sqlx::Type<::sqlx::Sqlite> for $ty {
            fn type_info() -> ::sqlx::sqlite::SqliteTypeInfo {
                <::std::string::String as ::sqlx::Type<::sqlx::Sqlite>>::type_info()
            }

            fn compatible(ty: &::sqlx::sqlite::SqliteTypeInfo) -> bool {
                <::std::string::String as ::sqlx::Type<::sqlx::Sqlite>>::compatible(ty)
            }
        }

        impl<$($g: $bound)?> ::sqlx::Encode<'_, ::sqlx::Sqlite> for $ty {
            fn encode_by_ref(
                &self,
                buf: &mut <::sqlx::Sqlite as ::sqlx::Database>::ArgumentBuffer,
            ) -> ::std::result::Result<::sqlx::encode::IsNull, ::sqlx::error::BoxDynError> {
                <::std::string::String as ::sqlx::Encode<'_, ::sqlx::Sqlite>>::encode(self.to_string(), buf)
            }
        }

        impl<'r, $($g: $bound)?> ::sqlx::Decode<'r, ::sqlx::Sqlite> for $ty {
            fn decode(
                value: ::sqlx::sqlite::SqliteValueRef<'r>,
            ) -> ::std::result::Result<Self, ::sqlx::error::BoxDynError> {
                let text = <&str as ::sqlx::Decode<'r, ::sqlx::Sqlite>>::decode(value)?;
                Ok(text.parse::<Self>()?)
            }
        }

        impl<$($g: $bound)?> ::serde::Serialize for $ty {
            fn serialize<S: ::serde::Serializer>(&self, serializer: S) -> ::std::result::Result<S::Ok, S::Error> {
                serializer.collect_str(self)
            }
        }

        impl<'de, $($g: $bound)?> ::serde::Deserialize<'de> for $ty {
            fn deserialize<D: ::serde::Deserializer<'de>>(deserializer: D) -> ::std::result::Result<Self, D::Error> {
                deserializer.deserialize_str($crate::text_value::ParseVisitor::new($expecting))
            }
        }

        impl<$($g: $bound)?> ::specta::Type for $ty {
            fn definition(types: &mut ::specta::Types) -> ::specta::datatype::DataType {
                <::std::string::String as ::specta::Type>::definition(types)
            }
        }
    };
}

pub(crate) use text_value;
