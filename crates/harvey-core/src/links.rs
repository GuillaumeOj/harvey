//! The link allowlist, shared by the rich-text model (#49) and the opener (#48).
//!
//! A link is kept only when [`is_allowed_href`] accepts it: an absolute URL whose scheme is one of
//! [`ALLOWED_LINK_SCHEMES`]. Relative links, `javascript:`, `data:`, `file:` and plain `http:` are refused. Only the
//! scheme of a `harvey:` link is checked here, as stored documents rely on it: the strict grammar
//! ([`HarveyUrl`](crate::harvey_url::HarveyUrl)) applies when the link is opened.

/// The schemes a stored link may use, lower case.
pub const ALLOWED_LINK_SCHEMES: [&str; 4] = ["https", "mailto", "tel", "harvey"];

/// The longest href kept, in bytes.
pub const MAX_HREF_BYTES: usize = 2048;

/// The scheme of an accepted href: one per [`ALLOWED_LINK_SCHEMES`] entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkScheme {
    /// `https:`
    Https,
    /// `mailto:`
    Mailto,
    /// `tel:`
    Tel,
    /// `harvey:`
    Harvey,
}

/// Why [`check_href`] refused an href. Holds no input.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkRejected {
    /// No scheme, or one that is not in [`ALLOWED_LINK_SCHEMES`].
    SchemeNotAllowed,
    /// An allowed scheme, but the rest of the link is not.
    Invalid,
}

/// Whether `href` may be stored and opened, and with which scheme.
///
/// Rules: an RFC 3986 scheme followed by `:`, compared case-insensitively with [`ALLOWED_LINK_SCHEMES`]; at most
/// [`MAX_HREF_BYTES`] bytes; no control character, whitespace or backslash anywhere (so ` javascript:` and
/// `java\tscript:` are refused, not trimmed); `https` must be followed by `//` and a non-empty host, the other schemes
/// by something.
///
/// # Errors
///
/// [`LinkRejected::SchemeNotAllowed`] for a missing or unknown scheme, whatever else is wrong with the text,
/// [`LinkRejected::Invalid`] otherwise.
pub fn check_href(href: &str) -> Result<LinkScheme, LinkRejected> {
    let (scheme, rest) = href.split_once(':').ok_or(LinkRejected::SchemeNotAllowed)?;
    let allowed = ALLOWED_LINK_SCHEMES
        .iter()
        .find(|s| s.eq_ignore_ascii_case(scheme))
        .ok_or(LinkRejected::SchemeNotAllowed)?;
    let scheme = match *allowed {
        "https" => LinkScheme::Https,
        "mailto" => LinkScheme::Mailto,
        "tel" => LinkScheme::Tel,
        "harvey" => LinkScheme::Harvey,
        // A scheme added to the list without its variant stays refused (and fails the tests).
        _ => return Err(LinkRejected::SchemeNotAllowed),
    };
    // A backslash is not a URL character, and browsers read it as `/` in an `https` URL: `https://evil.test\@good.test`
    // has the host `good.test` for RFC 3986 and `evil.test` for a browser.
    if href.len() > MAX_HREF_BYTES
        || href
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
    {
        return Err(LinkRejected::Invalid);
    }
    let well_formed = match scheme {
        LinkScheme::Https => rest.strip_prefix("//").is_some_and(has_host),
        LinkScheme::Mailto | LinkScheme::Tel | LinkScheme::Harvey => !rest.is_empty(),
    };
    if well_formed {
        Ok(scheme)
    } else {
        Err(LinkRejected::Invalid)
    }
}

/// Whether `href` may be stored and opened: [`check_href`] without the reason.
pub fn is_allowed_href(href: &str) -> bool {
    check_href(href).is_ok()
}

/// The authority (up to the first `/`, `?` or `#`) has a non-empty host once userinfo and port are removed.
fn has_host(after_slashes: &str) -> bool {
    let authority = after_slashes
        .split(['/', '?', '#'])
        .next()
        .unwrap_or_default();
    let host_port = authority.rsplit_once('@').map_or(authority, |(_, h)| h);
    let host = if host_port.starts_with('[') {
        host_port.split_once(']').map_or("", |(h, _)| h)
    } else {
        host_port.split(':').next().unwrap_or_default()
    };
    !host.trim_start_matches('[').is_empty()
}

#[cfg(test)]
mod tests {
    use super::{
        ALLOWED_LINK_SCHEMES, LinkRejected, LinkScheme, MAX_HREF_BYTES, check_href, is_allowed_href,
    };

    #[test]
    fn each_allowed_scheme_has_its_variant() {
        let found: Vec<&str> = ALLOWED_LINK_SCHEMES
            .iter()
            .map(|name| {
                let scheme = check_href(&format!("{name}://exemple.test")).expect("allowed");
                match scheme {
                    LinkScheme::Https => "https",
                    LinkScheme::Mailto => "mailto",
                    LinkScheme::Tel => "tel",
                    LinkScheme::Harvey => "harvey",
                }
            })
            .collect();
        assert_eq!(found, ALLOWED_LINK_SCHEMES);
    }

    #[test]
    fn says_why_a_link_is_refused() {
        let long = format!("https://exemple.test/{}", "a".repeat(MAX_HREF_BYTES));
        let long_http = format!("http://exemple.test/{}", "a".repeat(MAX_HREF_BYTES));
        for href in [
            "",
            "exemple.test",
            ":x",
            "http://exemple.test",
            "javascript:alert(1)",
            "file:///etc/passwd",
            " https://exemple.test",
            "java\tscript:alert(1)",
            "http://exemple.test/ a",
            long_http.as_str(),
        ] {
            assert_eq!(
                check_href(href),
                Err(LinkRejected::SchemeNotAllowed),
                "{href:?}"
            );
        }
        for href in [
            "https:",
            "https://",
            "https:exemple.test",
            "https://exemple.test/ a",
            "https://exemple.test\\@evil.test/",
            "mailto:",
            "TEL:",
            "harvey://matter/\n",
            long.as_str(),
        ] {
            assert_eq!(check_href(href), Err(LinkRejected::Invalid), "{href:?}");
        }
        assert_eq!(check_href("HTTPS://exemple.test"), Ok(LinkScheme::Https));
    }

    #[test]
    fn accepts_the_allowed_schemes() {
        for href in [
            "https://exemple.test/dossier",
            "HTTPS://exemple.test",
            "https://user@exemple.test:8443/a?b#c",
            "https://[::1]/",
            "mailto:camille@exemple.test",
            "MailTo:camille@exemple.test",
            "tel:+33100000000",
            "harvey://matter/0b7e5c1a-0000-4000-8000-000000000015",
        ] {
            assert!(is_allowed_href(href), "{href}");
        }
    }

    #[test]
    fn refuses_everything_else() {
        let long = format!("https://exemple.test/{}", "a".repeat(MAX_HREF_BYTES));
        for href in [
            "",
            "javascript:alert(1)",
            "JaVaScRiPt:alert(1)",
            " javascript:alert(1)",
            "java\tscript:alert(1)",
            "https://exemple.test/\n",
            "https://exemple.test/ a",
            "https://exemple.test/\u{a0}",
            "https://exemple.test/\u{85}",
            "https://exemple.test\\@evil.test/",
            "data:text/html,x",
            "file:///etc/passwd",
            "http://exemple.test",
            "/relative",
            "relative/path",
            "#anchor",
            "//exemple.test",
            "https:",
            "https:exemple.test",
            "https://",
            "https:///path",
            "https://user@/x",
            "https://:443/",
            "https://[]/",
            "mailto:",
            "1https://x",
            "ht_tps://x",
            ":x",
            long.as_str(),
        ] {
            assert!(!is_allowed_href(href), "{href:?}");
        }
    }
}
