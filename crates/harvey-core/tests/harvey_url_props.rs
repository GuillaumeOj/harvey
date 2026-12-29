//! Properties of the `harvey://` parser (#48): it never panics, and it accepts only canonical text.

use harvey_core::harvey_url::HarveyUrl;
use proptest::prelude::*;

/// A canonical URL of any entity.
fn url() -> impl Strategy<Value = String> {
    (
        prop::sample::select(vec!["person", "company", "client", "matter"]),
        "[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",
    )
        .prop_map(|(entity, id)| format!("harvey://{entity}/{id}"))
}

fn accepted_is_canonical(text: &str) -> Result<(), TestCaseError> {
    if let Ok(parsed) = HarveyUrl::parse(text) {
        prop_assert_eq!(parsed.to_string(), text);
    }
    Ok(())
}

/// Any characters, controls included: `any::<String>()` never draws them.
fn any_text() -> impl Strategy<Value = String> {
    prop::collection::vec(any::<char>(), 0..64).prop_map(String::from_iter)
}

proptest! {
    #[test]
    fn any_string_is_parsed_without_panic(text in any_text(), tail in any_text()) {
        accepted_is_canonical(&text)?;
        // Random text alone rarely gets past the scheme.
        accepted_is_canonical(&format!("harvey://{tail}"))?;
        accepted_is_canonical(&format!("harvey://matter/{tail}"))?;
    }

    #[test]
    fn a_canonical_url_is_accepted(text in url()) {
        prop_assert_eq!(HarveyUrl::parse(&text).map(|u| u.to_string()), Ok(text));
    }

    #[test]
    fn a_one_character_change_is_refused_or_still_canonical(
        text in url(),
        at in any::<prop::sample::Index>(),
        c in prop_oneof![any::<char>(), prop::char::range(' ', '~')],
    ) {
        // A canonical URL is ASCII: every byte index is a character boundary.
        let at = at.index(text.len());
        let (head, rest) = text.split_at(at);
        let tail = &rest[1..];
        accepted_is_canonical(&format!("{head}{c}{tail}"))?;
        accepted_is_canonical(&format!("{head}{c}{rest}"))?;
        accepted_is_canonical(&format!("{head}{tail}"))?;
    }
}
