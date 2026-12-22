//! The `harvey://` URL grammar (#48): `harvey://{person|company|client|matter}/{uuid v7}`, nothing else.
//!
//! A URL can come from anywhere (a calendar item, a note, another app), so [`HarveyUrl::parse`] accepts exactly the
//! canonical text and [`UrlRejected`] never holds any part of the input (NFR-02). It only names a page: nothing here
//! reads the database, and a URL can do nothing but navigate.

use std::fmt;

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::Id;

/// The scheme of stored links. Dev builds receive `harvey-dev` from macOS and turn it into this before parsing.
pub const HARVEY_SCHEME: &str = "harvey";

/// The longest URL parsed, in bytes.
pub const MAX_HARVEY_URL_BYTES: usize = 64;

/// What a URL may point at. Closed: a new entity is a reviewed change.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum HarveyEntity {
    /// A person.
    Person,
    /// A company.
    Company,
    /// A client.
    Client,
    /// A matter.
    Matter,
}

impl HarveyEntity {
    /// The URL host.
    const fn as_str(self) -> &'static str {
        match self {
            Self::Person => "person",
            Self::Company => "company",
            Self::Client => "client",
            Self::Matter => "matter",
        }
    }

    fn parse(s: &str) -> Option<Self> {
        match s {
            "person" => Some(Self::Person),
            "company" => Some(Self::Company),
            "client" => Some(Self::Client),
            "matter" => Some(Self::Matter),
            _ => None,
        }
    }
}

/// A parsed `harvey://` URL. `Display` writes the canonical URL.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct HarveyUrl {
    entity: HarveyEntity,
    id: Id,
}

impl HarveyUrl {
    /// The URL of an entity.
    #[must_use]
    pub const fn new(entity: HarveyEntity, id: Id) -> Self {
        Self { entity, id }
    }

    /// What the URL points at.
    #[must_use]
    pub const fn entity(&self) -> HarveyEntity {
        self.entity
    }

    /// The id of the entity. Nothing says it exists.
    #[must_use]
    pub const fn id(&self) -> Id {
        self.id
    }

    /// Accepts only the canonical text: what is accepted is what [`Display`](fmt::Display) writes back.
    ///
    /// # Errors
    ///
    /// The first rule the text breaks, as a [`UrlRejected`].
    pub fn parse(url: &str) -> Result<Self, UrlRejected> {
        if url.len() > MAX_HARVEY_URL_BYTES {
            return Err(UrlRejected::TooLong);
        }
        // `%` would let a second decoding step read another URL, and `\` is a `/` to a browser.
        if !url
            .bytes()
            .all(|b| b.is_ascii_graphic() && !matches!(b, b'%' | b'\\'))
        {
            return Err(UrlRejected::Characters);
        }
        let rest = url
            .strip_prefix(HARVEY_SCHEME)
            .and_then(|r| r.strip_prefix(':'))
            .ok_or(UrlRejected::Scheme)?;
        let rest = rest.strip_prefix("//").ok_or(UrlRejected::Path)?;
        if let Some(at) = rest.find(['?', '#']) {
            return Err(if rest[at..].starts_with('?') {
                UrlRejected::Query
            } else {
                UrlRejected::Fragment
            });
        }
        let (authority, path) = rest
            .split_once('/')
            .map_or((rest, None), |(a, p)| (a, Some(p)));
        if authority.contains('@') {
            return Err(UrlRejected::Userinfo);
        }
        if authority.contains(':') {
            return Err(UrlRejected::Port);
        }
        let entity = HarveyEntity::parse(authority).ok_or(UrlRejected::Entity)?;
        let id = path
            .filter(|p| !p.is_empty() && !p.contains('/'))
            .ok_or(UrlRejected::Path)?;
        let id = id.parse().map_err(|_| UrlRejected::Id)?;
        Ok(Self { entity, id })
    }
}

impl fmt::Display for HarveyUrl {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{HARVEY_SCHEME}://{}/{}", self.entity.as_str(), self.id)
    }
}

/// Why a URL was refused. Holds no input.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UrlRejected {
    /// Over [`MAX_HARVEY_URL_BYTES`].
    TooLong,
    /// Whitespace, a control or non-ASCII character, `%` or `\`.
    Characters,
    /// Not `harvey:`, in lower case.
    Scheme,
    /// Something before `@` in the authority.
    Userinfo,
    /// A `:` in the authority.
    Port,
    /// A `?`.
    Query,
    /// A `#`.
    Fragment,
    /// No `//`, no id, an extra segment or a trailing slash.
    Path,
    /// Not one of [`HarveyEntity`], in lower case.
    Entity,
    /// Not a canonical UUIDv7.
    Id,
}

impl UrlRejected {
    /// The value of the `reason` log field.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::TooLong => "too_long",
            Self::Characters => "characters",
            Self::Scheme => "scheme",
            Self::Userinfo => "userinfo",
            Self::Port => "port",
            Self::Query => "query",
            Self::Fragment => "fragment",
            Self::Path => "path",
            Self::Entity => "entity",
            Self::Id => "id",
        }
    }
}

impl fmt::Display for UrlRejected {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl std::error::Error for UrlRejected {}

#[cfg(test)]
mod tests {
    use super::{HarveyEntity, HarveyUrl, MAX_HARVEY_URL_BYTES, UrlRejected};

    const ID: &str = "0190a5c0-0000-7000-8000-00000000000a";

    #[test]
    fn accepts_each_entity_and_prints_it_back() {
        for (name, entity) in [
            ("person", HarveyEntity::Person),
            ("company", HarveyEntity::Company),
            ("client", HarveyEntity::Client),
            ("matter", HarveyEntity::Matter),
        ] {
            let text = format!("harvey://{name}/{ID}");
            let url = HarveyUrl::parse(&text).expect("a canonical URL");
            assert_eq!(url.entity(), entity);
            assert_eq!(url.id().to_string(), ID);
            assert_eq!(url.to_string(), text);
            assert_eq!(HarveyUrl::new(entity, url.id()), url);
            assert_eq!(
                serde_json::to_string(&entity).expect("serializes"),
                format!("\"{name}\"")
            );
        }
    }

    #[test]
    fn refuses_everything_else_with_its_reason() {
        use UrlRejected as R;
        let long = format!("harvey://matter/{ID}{}", "a".repeat(MAX_HARVEY_URL_BYTES));
        let upper_id = ID.to_uppercase();
        let v4 = "0b7e5c1a-0000-4000-8000-000000000015";
        let nil = "00000000-0000-0000-0000-000000000000";
        for (url, reason) in [
            (long, R::TooLong),
            (format!("harvey://matter/{ID} "), R::Characters),
            (format!(" harvey://matter/{ID}"), R::Characters),
            (format!("harvey://matter/\t{ID}"), R::Characters),
            (format!("harvey://matter/{ID}\n"), R::Characters),
            (format!("harvey://matter/{ID}\0"), R::Characters),
            (format!("harvey://mätter/{ID}"), R::Characters),
            (format!("harvey://matter%2F{ID}"), R::Characters),
            (format!("harvey://matter\\{ID}"), R::Characters),
            (String::new(), R::Scheme),
            (format!("HARVEY://matter/{ID}"), R::Scheme),
            (format!("harvey-dev://matter/{ID}"), R::Scheme),
            (format!("https://matter/{ID}"), R::Scheme),
            (format!("harvey://user@matter/{ID}"), R::Userinfo),
            (format!("harvey://matter:80/{ID}"), R::Port),
            (format!("harvey://matter/{ID}?a=b"), R::Query),
            (format!("harvey://matter/{ID}?"), R::Query),
            (format!("harvey://matter?x/{ID}"), R::Query),
            (format!("harvey://matter/{ID}#top"), R::Fragment),
            (format!("harvey://matter/{ID}#?"), R::Fragment),
            (format!("harvey:matter/{ID}"), R::Path),
            ("harvey://matter".to_owned(), R::Path),
            ("harvey://matter/".to_owned(), R::Path),
            (format!("harvey://matter/{ID}/"), R::Path),
            (format!("harvey://matter/{ID}/edit"), R::Path),
            (format!("harvey://matter//{ID}"), R::Path),
            (format!("harvey://invoice/{ID}"), R::Entity),
            (format!("harvey://Matter/{ID}"), R::Entity),
            (format!("harvey:///{ID}"), R::Entity),
            (format!("harvey://matter/{upper_id}"), R::Id),
            (format!("harvey://matter/{v4}"), R::Id),
            (format!("harvey://matter/{nil}"), R::Id),
            ("harvey://matter/42".to_owned(), R::Id),
        ] {
            assert_eq!(HarveyUrl::parse(&url), Err(reason), "{url:?}");
        }
    }

    #[test]
    fn a_reason_prints_as_its_log_value() {
        for (reason, value) in [
            (UrlRejected::TooLong, "too_long"),
            (UrlRejected::Characters, "characters"),
            (UrlRejected::Scheme, "scheme"),
            (UrlRejected::Userinfo, "userinfo"),
            (UrlRejected::Port, "port"),
            (UrlRejected::Query, "query"),
            (UrlRejected::Fragment, "fragment"),
            (UrlRejected::Path, "path"),
            (UrlRejected::Entity, "entity"),
            (UrlRejected::Id, "id"),
        ] {
            assert_eq!(reason.as_str(), value);
            assert_eq!(reason.to_string(), value);
        }
    }
}
