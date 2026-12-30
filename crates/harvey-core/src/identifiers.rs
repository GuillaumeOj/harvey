//! French company identifiers (SIREN, SIRET, VAT number): one normalisation and one set of rules for the firm profile
//! and the companies. Each entity keeps its own error keys.

/// The SIREN of La Poste, whose SIRETs have a rule of their own.
const LA_POSTE: &str = "356000000";
/// The SIRET of La Poste's head office, the one that follows Luhn.
const LA_POSTE_HEAD_OFFICE: &str = "35600000000048";

/// Identifiers: every whitespace character goes (ASCII, no-break, narrow no-break). Nothing left is `None`.
pub(crate) fn compact(text: &str) -> Option<String> {
    let text: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    (!text.is_empty()).then_some(text)
}

/// [`compact`], in upper case: how a VAT number is stored.
pub(crate) fn compact_vat(text: &str) -> Option<String> {
    compact(text).map(|text| text.to_ascii_uppercase())
}

pub(crate) fn all_digits(text: &str, len: usize) -> bool {
    text.len() == len && text.bytes().all(|b| b.is_ascii_digit())
}

/// The Luhn sum check of an all-digit string.
fn luhn(digits: &str) -> bool {
    let sum: u32 = digits
        .bytes()
        .rev()
        .enumerate()
        .map(|(i, b)| {
            let d = u32::from(b - b'0');
            if i % 2 == 1 {
                let d = d * 2;
                if d > 9 { d - 9 } else { d }
            } else {
                d
            }
        })
        .sum();
    sum.is_multiple_of(10)
}

/// 9 digits and Luhn.
pub(crate) fn valid_siren(siren: &str) -> bool {
    all_digits(siren, 9) && luhn(siren)
}

/// 14 digits and Luhn. The SIRETs of La Poste have a digit sum that is a multiple of 5 instead, but for its head office.
pub(crate) fn valid_siret(siret: &str) -> bool {
    if !all_digits(siret, 14) {
        return false;
    }
    if siret.starts_with(LA_POSTE) && siret != LA_POSTE_HEAD_OFFICE {
        let sum: u32 = siret.bytes().map(|b| u32::from(b - b'0')).sum();
        return sum.is_multiple_of(5);
    }
    luhn(siret)
}

/// The 9 digits embedded in a valid French VAT number (`FR` + key + SIREN), `None` when it is not valid.
pub(crate) fn vat_siren(vat: &str) -> Option<&str> {
    let rest = vat.strip_prefix("FR")?;
    if !all_digits(rest, 11) {
        return None;
    }
    let (key, siren) = rest.split_at(2);
    let key: u32 = key.parse().ok()?;
    let siren_number: u32 = siren.parse().ok()?;
    (key == (12 + 3 * (siren_number % 97)) % 97).then_some(siren)
}

/// Whether the VAT number may go with `siren`: a French one contains it, another says nothing about it.
pub(crate) fn vat_matches_siren(vat: &str, siren: &str) -> bool {
    vat_siren(vat).is_none_or(|embedded| embedded == siren)
}

/// A VAT number of any country: an `FR` one as in [`vat_siren`], another `^[A-Z]{2}[A-Z0-9]{2,12}$`. The country is not
/// checked against a list.
pub(crate) fn valid_vat(vat: &str) -> bool {
    if vat.starts_with("FR") {
        return vat_siren(vat).is_some();
    }
    (4..=14).contains(&vat.len())
        && vat
            .bytes()
            .enumerate()
            .all(|(i, b)| b.is_ascii_uppercase() || (i >= 2 && b.is_ascii_digit()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whitespace_goes_and_vat_is_upper_cased() {
        for (text, want) in [
            ("732 829 320", Some("732829320")),
            (" 732\u{a0}829\u{202f}320\t\n", Some("732829320")),
            ("abc-1.2", Some("abc-1.2")),
            ("", None),
            (" \u{a0}\u{202f} ", None),
        ] {
            assert_eq!(compact(text).as_deref(), want, "{text:?}");
        }
        assert_eq!(
            compact_vat("fr 44\u{a0}732 829 320").as_deref(),
            Some("FR44732829320")
        );
        assert_eq!(compact_vat(" "), None);
    }

    #[test]
    fn sirens() {
        for ok in ["732829320", "356000000", "000000000"] {
            assert!(valid_siren(ok), "{ok}");
        }
        for bad in [
            "",
            "732829321",
            "73282932",
            "7328293200",
            "73282932A",
            "732 829 320",
            "７３２８２９３２０",
            "٧٣٢٨٢٩٣٢٠",
        ] {
            assert!(!valid_siren(bad), "{bad}");
        }
    }

    #[test]
    fn sirets_and_la_poste() {
        for ok in [
            "73282932000074",
            // La Poste: digit sum 15, Luhn fails.
            "35600000000001",
            // Its head office: Luhn, digit sum 26.
            "35600000000048",
        ] {
            assert!(valid_siret(ok), "{ok}");
        }
        for bad in [
            "",
            "73282932000075",
            "7328293200007",
            "732829320000740",
            "7328293200007A",
            "35600000000002",
            // Luhn, but not the head office.
            "35600000000014",
            // A digit sum of 40 elsewhere than at La Poste is not enough.
            "73282932000013",
            "７３２８２９３２００００７４",
        ] {
            assert!(!valid_siret(bad), "{bad}");
        }
    }

    #[test]
    fn french_vat_keys_and_their_siren() {
        for (vat, siren) in [
            ("FR44732829320", Some("732829320")),
            ("FR39356000000", Some("356000000")),
            ("FR45732829320", None),
            ("FR4473282932", None),
            ("FR447328293200", None),
            ("FRAB732829320", None),
            ("fr44732829320", None),
            ("DE44732829320", None),
            ("44732829320", None),
            ("FR４４732829320", None),
            ("", None),
        ] {
            assert_eq!(vat_siren(vat), siren, "{vat}");
        }
    }

    #[test]
    fn vat_numbers_of_any_country() {
        for ok in [
            "DE123456789",
            "BE0123456789",
            "NL123456789B01",
            "ESX1234567X",
            "ATU12345678",
            "XI12",
            "ZZAB",
            "FR44732829320",
        ] {
            assert!(valid_vat(ok), "{ok}");
        }
        for bad in [
            "",
            "DE",
            "DE1",
            "DE1234567890123",
            "D123456",
            "12345678",
            "de123456789",
            "DE 123",
            "DE-123",
            "DEé12",
            "DE１２",
            "FR45732829320",
            "FR12",
        ] {
            assert!(!valid_vat(bad), "{bad}");
        }
    }
}
