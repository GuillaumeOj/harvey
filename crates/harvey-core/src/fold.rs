//! Text folding for search and name sorts (#54): one form for what is stored (`search_name`, `value_key`) and what the
//! user types. Same rules as `ui/src/…/mentions/normalise.ts`, plus the ligatures and the whitespace.

use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// The digits of a French number after its country code.
const FRANCE: &str = "33";
/// The fewest digits a query needs to be searched as a phone number.
const MIN_PHONE_QUERY_DIGITS: usize = 3;

/// `text` without case, accents or typographic variants: NFD, combining marks removed, lower case, `’ ‘ ʼ` → `'`,
/// `œ` → `oe`, `æ` → `ae`, each whitespace run → one space, none at either end.
#[must_use]
pub fn fold(text: &str) -> String {
    let bare: String = text.nfd().filter(|c| !is_combining_mark(*c)).collect();
    let mut out = String::with_capacity(bare.len());
    for word in bare.to_lowercase().split_whitespace() {
        if !out.is_empty() {
            out.push(' ');
        }
        for c in word.chars() {
            match c {
                '\u{2019}' | '\u{2018}' | '\u{02bc}' => out.push('\''),
                'œ' => out.push_str("oe"),
                'æ' => out.push_str("ae"),
                c => out.push(c),
            }
        }
    }
    out
}

/// The search key of a phone number: its ASCII digits, a French number in its national form. `+33 6 12 34 56 78`,
/// `0033 6…`, `+33 (0)6…` and `06 12 34 56 78` all give `0612345678`; `+32 2 …` gives `322…`.
#[must_use]
pub fn phone_key(text: &str) -> String {
    let digits: String = text.chars().filter(char::is_ascii_digit).collect();
    let plus = text
        .chars()
        .find(|c| *c == '+' || c.is_ascii_digit())
        .is_some_and(|c| c == '+');
    let international = if plus {
        Some(digits.as_str())
    } else {
        digits.strip_prefix("00")
    };
    let Some(international) = international else {
        return digits;
    };
    match international.strip_prefix(FRANCE) {
        // Nothing after the country code: not a number yet.
        None | Some("") => international.to_owned(),
        Some(national) => format!("0{}", national.strip_prefix('0').unwrap_or(national)),
    }
}

/// The [`phone_key`] of a search query that can only be a phone number: digits and `+ . - ( ) /` or spaces, with at
/// least three digits.
#[must_use]
pub fn phone_query(query: &str) -> Option<String> {
    let mut digits = 0;
    for c in query.chars() {
        if c.is_ascii_digit() {
            digits += 1;
        } else if !(c.is_whitespace() || matches!(c, '+' | '.' | '-' | '(' | ')' | '/')) {
            return None;
        }
    }
    (digits >= MIN_PHONE_QUERY_DIGITS).then(|| phone_key(query))
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    #[test]
    fn folds_case_accents_ligatures_quotes_and_spaces() {
        for (text, want) in [
            ("Élodie", "elodie"),
            ("E\u{301}lodie", "elodie"),
            ("Lecœur", "lecoeur"),
            ("LECŒUR Æsa", "lecoeur aesa"),
            ("L’Hôpital ‘d ʼd", "l'hopital 'd 'd"),
            ("  Jean \t\u{a0}\u{202f} Luc\n", "jean luc"),
            ("Çağrı İnce", "cagrı ince"),
            ("Nguyễn", "nguyen"),
            ("100%_a", "100%_a"),
            ("", ""),
            (" \u{301} ", ""),
        ] {
            assert_eq!(fold(text), want, "{text:?}");
        }
    }

    #[test]
    fn phone_keys() {
        for (text, want) in [
            ("06 12 34 56 78", "0612345678"),
            ("+33 6 12 34 56 78", "0612345678"),
            ("0033 6 12 34 56 78", "0612345678"),
            ("+33 (0)6 12.34-56/78", "0612345678"),
            ("(+33) 6 12 34 56 78", "0612345678"),
            ("tél. +33612345678", "0612345678"),
            ("+32 2 123 45 67", "3221234567"),
            ("0032 2 123 45 67", "3221234567"),
            ("33612345678", "33612345678"),
            ("06 12 34 56 78 +33", "061234567833"),
            ("+33", "33"),
            ("17", "17"),
            ("", ""),
        ] {
            assert_eq!(phone_key(text), want, "{text:?}");
        }
    }

    #[test]
    fn phone_queries() {
        assert_eq!(phone_query("06 12 34").as_deref(), Some("061234"));
        assert_eq!(phone_query("+33 6.12").as_deref(), Some("0612"));
        assert_eq!(phone_query("(0)6-1/2").as_deref(), Some("0612"));
        for not in ["", "06", "+33", "061a", "rue 123", "12_3", "+ -"] {
            assert_eq!(phone_query(not), None, "{not:?}");
        }
    }

    proptest! {
        #[test]
        fn folding_twice_changes_nothing(text in any::<String>()) {
            let once = fold(&text);
            prop_assert_eq!(fold(&once), once);
        }
    }
}
