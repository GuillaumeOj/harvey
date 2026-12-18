//! The link allowlist, shared by the rich-text model (#49) and the opener (#48).
//!
//! A link is kept only when [`is_allowed_href`] accepts it: an absolute URL whose scheme is one of
//! [`ALLOWED_LINK_SCHEMES`]. Relative links, `javascript:`, `data:`, `file:` and plain `http:` are refused. The
//! `harvey:` grammar (`HarveyUrl`) is #48's: only the scheme is checked here.

/// The schemes a stored link may use, lower case.
pub const ALLOWED_LINK_SCHEMES: [&str; 4] = ["https", "mailto", "tel", "harvey"];

/// The longest href kept, in bytes.
pub const MAX_HREF_BYTES: usize = 2048;

/// Whether `href` may be stored and opened.
///
/// Rules: at most [`MAX_HREF_BYTES`] bytes; no control character, whitespace or backslash anywhere (so ` javascript:` and
/// `java\tscript:` are refused, not trimmed); an RFC 3986 scheme (`ALPHA *( ALPHA / DIGIT / "+" / "-" / "." )`)
/// followed by `:`, compared case-insensitively with [`ALLOWED_LINK_SCHEMES`]; `https` must be followed by `//` and a
/// non-empty host.
pub fn is_allowed_href(href: &str) -> bool {
    if href.is_empty() || href.len() > MAX_HREF_BYTES {
        return false;
    }
    // A backslash is not a URL character, and browsers read it as `/` in an `https` URL: `https://evil.test\@good.test`
    // has the host `good.test` for RFC 3986 and `evil.test` for a browser.
    if href
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
    {
        return false;
    }
    let Some((scheme, rest)) = href.split_once(':') else {
        return false;
    };
    let mut chars = scheme.chars();
    let valid_scheme = chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'));
    if !valid_scheme {
        return false;
    }
    let Some(allowed) = ALLOWED_LINK_SCHEMES
        .iter()
        .find(|s| s.eq_ignore_ascii_case(scheme))
    else {
        return false;
    };
    match *allowed {
        "https" => rest.strip_prefix("//").is_some_and(has_host),
        _ => !rest.is_empty(),
    }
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
    use super::{MAX_HREF_BYTES, is_allowed_href};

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
