//! The duplicate rules (#60): what of a draft can be compared, and how two names are the same.

use super::client_types::ContactKind;
use super::duplicate_types::DuplicateDraft;
use super::points::{MAX_POINTS, email_key, number_key};
use super::shared::search_words;
use crate::Id;
use crate::fields::clean;
use crate::identifiers::{all_digits, compact};

/// The legal forms ignored at both ends of a company name, as [`name_words`] writes them. « Association » is not one:
/// it is usually part of the name.
const LEGAL_FORMS: &[&str] = &[
    "sa", "sas", "sasu", "sarl", "eurl", "sci", "snc", "scp", "scm", "scs", "sca", "selarl",
    "selas", "selasu", "selurl", "selafa", "gie", "ei", "eirl",
];

/// The digits of a SIREN, and of a SIRET.
const SIREN_DIGITS: usize = 9;
const SIRET_DIGITS: usize = 14;

/// What a draft is compared with: folded and keyed, without the values that cannot match. It has no `Debug`: it is
/// personal data.
pub(super) struct Search {
    pub kind: ContactKind,
    pub exclude_id: Option<Id>,
    /// The words of [`person_name`] or [`company_name`]; empty when there is no name yet.
    name: Vec<String>,
    pub emails: Vec<String>,
    pub phones: Vec<String>,
    pub sirens: Vec<String>,
}

impl Search {
    pub(super) fn new(draft: &DuplicateDraft) -> Self {
        match draft {
            DuplicateDraft::Person {
                exclude_id,
                first_name,
                last_name,
                emails,
                phones,
            } => Self {
                kind: ContactKind::Person,
                exclude_id: *exclude_id,
                name: person_name(first_name.as_deref(), last_name),
                emails: keys(emails, email_key),
                phones: keys(phones, number_key),
                sirens: Vec::new(),
            },
            DuplicateDraft::Company {
                exclude_id,
                name,
                siren,
                siret,
                emails,
                phones,
            } => Self {
                kind: ContactKind::Company,
                exclude_id: *exclude_id,
                name: company_name(name),
                emails: keys(emails, email_key),
                phones: keys(phones, number_key),
                sirens: sirens(siren.as_deref(), siret.as_deref()),
            },
        }
    }

    /// Whether any record could be a candidate: a SIREN, or a name with an email or a phone.
    pub(super) fn can_match(&self) -> bool {
        !self.sirens.is_empty()
            || (self.has_name() && !(self.emails.is_empty() && self.phones.is_empty()))
    }

    pub(super) fn has_name(&self) -> bool {
        !self.name.is_empty()
    }

    /// Whether a stored record of this kind has the name of the draft. A company has its name as `last_name`. A draft
    /// without a name has the name of no record, not even of one whose name has no words.
    pub(super) fn same_name(&self, first_name: Option<&str>, last_name: &str) -> bool {
        self.has_name()
            && self.name
                == match self.kind {
                    ContactKind::Person => person_name(first_name, last_name),
                    ContactKind::Company => company_name(last_name),
                }
    }
}

/// The keys of the first [`MAX_POINTS`] values, those that have one, each once.
fn keys(values: &[String], key: fn(&str) -> Option<String>) -> Vec<String> {
    let mut keys: Vec<String> = values
        .iter()
        .take(MAX_POINTS)
        .filter_map(|value| clean(value).and_then(|value| key(&value)))
        .collect();
    keys.sort();
    keys.dedup();
    keys
}

/// The complete SIREN of the draft and that of its complete SIRET.
fn sirens(siren: Option<&str>, siret: Option<&str>) -> Vec<String> {
    let complete = |text: Option<&str>, digits: usize| {
        text.and_then(compact)
            .filter(|text| all_digits(text, digits))
    };
    let of_siret = complete(siret, SIRET_DIGITS).map(|siret| siret[..SIREN_DIGITS].to_owned());
    let mut sirens: Vec<String> = complete(siren, SIREN_DIGITS)
        .into_iter()
        .chain(of_siret)
        .collect();
    sirens.dedup();
    sirens
}

/// The folded words of a name, a hyphen counting as a space.
fn name_words(name: &str) -> Vec<String> {
    search_words(&name.replace(['-', '\u{2010}', '\u{2011}'], " "))
}

/// The words of a person's whole name, sorted: neither the order nor the field a word is in matters.
pub(super) fn person_name(first_name: Option<&str>, last_name: &str) -> Vec<String> {
    let mut words = name_words(&format!("{} {last_name}", first_name.unwrap_or_default()));
    words.sort();
    words
}

/// The words of a company name, a comma or a parenthesis counting as a space, without dots (« S.A.S. » is « SAS ») and
/// without the legal forms at both ends, the last word excepted: a legal form alone is kept.
pub(super) fn company_name(name: &str) -> Vec<String> {
    let mut words = name_words(&name.replace('.', "").replace([',', '(', ')'], " "));
    let is_form = |word: &String| LEGAL_FORMS.contains(&word.as_str());
    let (mut start, mut end) = (0, words.len());
    while end - start > 1 && is_form(&words[end - 1]) {
        end -= 1;
    }
    while end - start > 1 && is_form(&words[start]) {
        start += 1;
    }
    words.truncate(end);
    words.drain(..start);
    words
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn person_names_ignore_case_accents_spaces_hyphens_and_order() {
        let want = person_name(Some("Jean-Pierre"), "Lefèvre");
        for (first, last) in [
            (Some("jean pierre"), "LEFEVRE"),
            (Some("  Jean \u{a0} Pierre "), "Lefe\u{300}vre"),
            (Some("Jean\u{2010}Pierre"), "Lefevre"),
            (Some("Lefèvre"), "Jean-Pierre"),
            (None, "Lefevre Pierre Jean"),
        ] {
            assert_eq!(person_name(first, last), want, "{first:?} {last}");
        }
        for (first, last) in [(Some("Jean"), "Lefèvre"), (None, "Lefèvre")] {
            assert_ne!(person_name(first, last), want, "{first:?} {last}");
        }
        assert!(person_name(Some(" "), " - ").is_empty());
        assert_eq!(person_name(None, "Lefèvre, (Jean)"), ["(jean)", "lefevre,"]);
    }

    #[test]
    fn company_names_ignore_each_legal_form_at_both_ends() {
        let want = company_name("Les Tilleuls");
        for form in LEGAL_FORMS {
            let dotted: String = form.chars().flat_map(|c| [c, '.']).collect();
            for form in [(*form).to_owned(), form.to_uppercase(), dotted] {
                for name in [
                    format!("{form} Les Tilleuls"),
                    format!("Les-Tilleuls {form}"),
                    format!("{form} les  tilleuls {form}"),
                ] {
                    assert_eq!(company_name(&name), want, "{name}");
                }
            }
        }
    }

    #[test]
    fn company_names_keep_their_other_words() {
        for (name, words) in [
            ("SAS", &["sas"][..]),
            ("S.A.S.", &["sas"]),
            ("SCI SA", &["sci"]),
            (
                "Association Les Tilleuls",
                &["association", "les", "tilleuls"],
            ),
            ("Tilleuls SAS Les", &["tilleuls", "sas", "les"]),
            ("Les Tilleuls", &["les", "tilleuls"]),
            ("Saseurl", &["saseurl"]),
            (" . ", &[]),
            ("Les Tilleuls, SAS", &["les", "tilleuls"]),
            ("Les Tilleuls (SAS)", &["les", "tilleuls"]),
            ("Les Tilleuls(S.A.S.)", &["les", "tilleuls"]),
            ("(SCI) Les,Tilleuls", &["les", "tilleuls"]),
            ("Les Tilleuls (Lyon)", &["les", "tilleuls", "lyon"]),
            (" (,) ", &[]),
        ] {
            assert_eq!(company_name(name), words, "{name}");
        }
    }

    #[test]
    fn only_complete_sirens_and_sirets_count() {
        for (siren, siret, want) in [
            (Some("732 829 320"), None, &["732829320"][..]),
            (None, Some("732 829 320 00074"), &["732829320"]),
            (Some("732829320"), Some("73282932000074"), &["732829320"]),
            (
                Some("356000000"),
                Some("73282932000074"),
                &["356000000", "732829320"],
            ),
            (Some("732829"), Some("73282932000"), &[]),
            (Some("73282932000074"), Some("732829320"), &[]),
            (Some("73282932A"), Some(" "), &[]),
            (None, None, &[]),
        ] {
            assert_eq!(sirens(siren, siret), want, "{siren:?} {siret:?}");
        }
    }

    #[test]
    fn values_that_cannot_match_are_left_out_and_only_50_are_read() {
        let owned = |values: &[&str]| values.iter().map(|v| (*v).to_owned()).collect::<Vec<_>>();
        assert_eq!(
            keys(
                &owned(&["", " ", "jean@", " Jean@X.FR ", "jean@x.fr"]),
                email_key
            ),
            ["jean@x.fr"]
        );
        assert_eq!(
            keys(&owned(&["+", "tél.", "+33 6 12 34 56 78"]), number_key),
            ["0612345678"]
        );
        let many: Vec<String> = (0..60).map(|i| format!("{i}@x.fr")).collect();
        assert_eq!(keys(&many, email_key).len(), MAX_POINTS);
    }
}
