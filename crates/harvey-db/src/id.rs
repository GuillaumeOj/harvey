//! Row identifiers: UUIDv7 in one canonical text form.
//!
//! [`Id`] is any row id; [`EntityId<T>`] is the same id tagged with the entity it names, so a [`UserId`] cannot be
//! passed where another entity's id is expected. Both are stored as `TEXT`, serialized as a JSON string and exported
//! to TypeScript as `string`, always in the canonical form: lowercase, hyphenated, 36 characters
//! (`0190a5c0-0000-7000-8000-000000000001`).
//!
//! Parsing is strict wherever text comes in ([`FromStr`], SQLite decode, serde): only the canonical form of a
//! version 7, RFC 4122 variant UUID is accepted. Uppercase, braces, URN, unhyphenated, nil, max and other versions
//! are refused with [`IdError`], which never holds the input (it may come from a URL).

use std::cmp::Ordering;
use std::fmt;
use std::hash::{Hash, Hasher};
use std::marker::PhantomData;
use std::str::FromStr;

use uuid::Uuid;

use crate::text_value::text_value;

/// Length of the canonical text form.
const TEXT_LEN: usize = 36;
/// Byte offsets of the hyphens in the canonical text form.
const HYPHENS: [usize; 4] = [8, 13, 18, 23];
/// Byte offset of the version digit.
const VERSION_AT: usize = 14;
/// Byte offset of the digit that carries the variant bits.
const VARIANT_AT: usize = 19;

/// Why a text is not a canonical UUIDv7. Holds no part of the input.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum IdError {
    /// Not 36 characters of lowercase hex with hyphens at 8, 13, 18 and 23.
    #[error("id is not a lowercase hyphenated UUID")]
    Format,
    /// Well formed, but not version 7 with the RFC 4122 variant (this includes nil and max).
    #[error("id is not a UUIDv7")]
    Version,
}

/// A row id: a UUIDv7 (time-ordered), written in its canonical text form.
///
/// `Ord` follows the bytes, which for v7 ids is the order of creation (to the millisecond, then monotonic within
/// this process), and equals the order of the canonical texts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Id(Uuid);

impl Id {
    /// A new UUIDv7 from the system time.
    ///
    /// Not from the [`Clock`](crate::time::Clock) on purpose: ids only need to be unique and roughly time-ordered,
    /// and `uuid` keeps them monotonic within a process.
    #[must_use]
    pub fn new() -> Self {
        Self(Uuid::now_v7())
    }

    /// An id from a `u128` literal, for constants.
    ///
    /// Nothing is checked: the value must be a UUIDv7 with the RFC variant, or the id's text will not parse back.
    /// Every constant built with it has a test that checks it.
    #[must_use]
    pub const fn from_u128_unchecked(value: u128) -> Self {
        Self(Uuid::from_u128(value))
    }

    /// The underlying UUID.
    #[must_use]
    pub const fn as_uuid(&self) -> &Uuid {
        &self.0
    }

    /// Whether this id is a UUIDv7 with the RFC 4122 variant (what parsing accepts).
    #[must_use]
    pub fn is_v7(&self) -> bool {
        self.0.get_version_num() == 7 && self.0.get_variant() == uuid::Variant::RFC4122
    }
}

impl Default for Id {
    /// Same as [`Id::new`].
    fn default() -> Self {
        Self::new()
    }
}

impl fmt::Display for Id {
    /// The canonical form: lowercase, hyphenated.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(&self.0.hyphenated(), f)
    }
}

impl FromStr for Id {
    type Err = IdError;

    /// Strict: only the canonical form of a UUIDv7 with the RFC 4122 variant.
    fn from_str(s: &str) -> Result<Self, IdError> {
        let bytes = s.as_bytes();
        if bytes.len() != TEXT_LEN {
            return Err(IdError::Format);
        }
        for (i, &b) in bytes.iter().enumerate() {
            let ok = if HYPHENS.contains(&i) {
                b == b'-'
            } else {
                matches!(b, b'0'..=b'9' | b'a'..=b'f')
            };
            if !ok {
                return Err(IdError::Format);
            }
        }
        if bytes[VERSION_AT] != b'7' || !matches!(bytes[VARIANT_AT], b'8' | b'9' | b'a' | b'b') {
            return Err(IdError::Version);
        }
        Uuid::try_parse_ascii(bytes)
            .map(Self)
            .map_err(|_| IdError::Format)
    }
}

text_value!(Id, "a lowercase hyphenated UUIDv7");

/// An entity kind with ids: implemented by the marker types of this module ([`User`], …).
pub trait Entity {
    /// The entity's table name (`"user"`); [`EntityId`]'s `Debug` prints it.
    const NAME: &'static str;
}

/// An [`Id`] tagged with the entity it names: `EntityId<User>` ([`UserId`]) and `EntityId<Matter>` are different
/// types. Same text form, storage, serde and specta behaviour as [`Id`].
///
/// ```compile_fail,E0308
/// use harvey_db::id::{Entity, EntityId, UserId};
///
/// struct Matter;
/// impl Entity for Matter {
///     const NAME: &'static str = "matter";
/// }
///
/// fn takes_matter(_: EntityId<Matter>) {}
/// takes_matter(UserId::new()); // mismatched types
/// ```
pub struct EntityId<T: Entity> {
    id: Id,
    marker: PhantomData<fn() -> T>,
}

impl<T: Entity> EntityId<T> {
    /// A new UUIDv7 for this entity (see [`Id::new`]).
    #[must_use]
    pub fn new() -> Self {
        Self::from_id(Id::new())
    }

    /// Tags an existing id. Nothing is checked: the caller knows which entity it names.
    #[must_use]
    pub const fn from_id(id: Id) -> Self {
        Self {
            id,
            marker: PhantomData,
        }
    }

    /// An entity id from a `u128` literal, for constants. Nothing is checked (see [`Id::from_u128_unchecked`]).
    #[must_use]
    pub const fn from_u128_unchecked(value: u128) -> Self {
        Self::from_id(Id::from_u128_unchecked(value))
    }

    /// The untagged id.
    #[must_use]
    pub const fn id(self) -> Id {
        self.id
    }
}

impl<T: Entity> Default for EntityId<T> {
    /// Same as [`EntityId::new`].
    fn default() -> Self {
        Self::new()
    }
}

impl<T: Entity> Clone for EntityId<T> {
    fn clone(&self) -> Self {
        *self
    }
}

impl<T: Entity> Copy for EntityId<T> {}

impl<T: Entity> PartialEq for EntityId<T> {
    fn eq(&self, other: &Self) -> bool {
        self.id == other.id
    }
}

impl<T: Entity> Eq for EntityId<T> {}

impl<T: Entity> PartialOrd for EntityId<T> {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl<T: Entity> Ord for EntityId<T> {
    fn cmp(&self, other: &Self) -> Ordering {
        self.id.cmp(&other.id)
    }
}

impl<T: Entity> Hash for EntityId<T> {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.id.hash(state);
    }
}

impl<T: Entity> fmt::Debug for EntityId<T> {
    /// The entity name and the id: `user:0190a5c0-0000-7000-8000-000000000001`.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}:{}", T::NAME, self.id)
    }
}

impl<T: Entity> fmt::Display for EntityId<T> {
    /// The id's canonical form, without the entity name.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(&self.id, f)
    }
}

impl<T: Entity> FromStr for EntityId<T> {
    type Err = IdError;

    /// As strict as [`Id`]'s.
    fn from_str(s: &str) -> Result<Self, IdError> {
        s.parse().map(Self::from_id)
    }
}

impl<T: Entity> From<EntityId<T>> for Id {
    fn from(value: EntityId<T>) -> Self {
        value.id
    }
}

text_value!(EntityId<T>, T: Entity, "a lowercase hyphenated UUIDv7");

/// Marker for the `user` table.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum User {}

impl Entity for User {
    const NAME: &'static str = "user";
}

/// Id of a `user` row.
pub type UserId = EntityId<User>;

/// The one user of v1 (§1.4): every `created_by` / `updated_by` written by v1 code is this id. Seeded by migration
/// 0001.
pub const SEEDED_USER_ID: UserId =
    UserId::from_u128_unchecked(0x0190_a5c0_0000_7000_8000_0000_0000_0001);
