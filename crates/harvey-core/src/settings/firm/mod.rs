//! The firm's identity (#43, §7.2 `firm_profile`): the profile, its patch and the rules a patch obeys.
//!
//! The rules are pure functions on the merged row (stored + patch), tested without a database. `Debug` and `Display`
//! of the profile and the patch never print a value (NFR-02): the firm's SIREN and address are personal data.

use std::fmt;

use harvey_db::repos::firm_profile::FirmProfileRow;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{CoreError, UtcInstant};

/// The VAT regime of the firm (FR-94).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum VatRegime {
    /// VAT due on receipt (« encaissements »).
    Cash,
    /// VAT due on invoicing (« débits »).
    Debit,
    /// No VAT (« franchise en base »).
    Franchise,
}

impl VatRegime {
    /// The stored text, which is also the serde name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Cash => "cash",
            Self::Debit => "debit",
            Self::Franchise => "franchise",
        }
    }

    fn parse(text: &str) -> Option<Self> {
        match text {
            "cash" => Some(Self::Cash),
            "debit" => Some(Self::Debit),
            "franchise" => Some(Self::Franchise),
            _ => None,
        }
    }
}

/// The firm profile, as the UI reads it. Every optional field is `None` until set.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[allow(missing_docs)] // the fields are the columns of `firm_profile` (docs/schema.md)
pub struct FirmProfile {
    /// Always `"firm"`.
    pub id: String,
    pub name: Option<String>,
    pub address_line1: Option<String>,
    pub address_line2: Option<String>,
    pub postal_code: Option<String>,
    pub city: Option<String>,
    /// ISO 3166-1 alpha-2, `"FR"` by default.
    pub country: String,
    /// 9 digits.
    pub siren: Option<String>,
    /// 14 digits.
    pub siret: Option<String>,
    /// `FR` + 11 digits.
    pub vat_number: Option<String>,
    pub bar: Option<String>,
    pub vat_regime: VatRegime,
    pub mediator: Option<String>,
    pub payment_terms: Option<String>,
    /// Late-payment rate in basis points, ≥ 0.
    pub late_rate_bp: Option<i32>,
    pub created_at: UtcInstant,
    /// The version to send back as `expected_updated_at`.
    pub updated_at: UtcInstant,
}

impl fmt::Debug for FirmProfile {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("FirmProfile")
            .field("id", &self.id)
            .finish_non_exhaustive()
    }
}

impl fmt::Display for FirmProfile {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "FirmProfile {{ id: {:?} }}", self.id)
    }
}

/// A change to the profile. `None` leaves a field as it is, `Some("")` clears it (stored `NULL`).
#[derive(Clone, PartialEq, Eq, Default, Serialize, Deserialize, specta::Type)]
#[allow(missing_docs)] // the fields are those of `FirmProfile`
pub struct FirmProfilePatch {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub address_line1: Option<String>,
    #[serde(default)]
    pub address_line2: Option<String>,
    #[serde(default)]
    pub postal_code: Option<String>,
    #[serde(default)]
    pub city: Option<String>,
    /// `Some("")` is refused: the country is mandatory.
    #[serde(default)]
    pub country: Option<String>,
    #[serde(default)]
    pub siren: Option<String>,
    #[serde(default)]
    pub siret: Option<String>,
    #[serde(default)]
    pub vat_number: Option<String>,
    #[serde(default)]
    pub bar: Option<String>,
    #[serde(default)]
    pub vat_regime: Option<VatRegime>,
    #[serde(default)]
    pub mediator: Option<String>,
    #[serde(default)]
    pub payment_terms: Option<String>,
    #[serde(default)]
    pub late_rate_bp: Option<i32>,
}

impl FirmProfilePatch {
    /// The names of the fields this patch sets.
    #[must_use]
    pub fn fields(&self) -> Vec<&'static str> {
        let set = [
            ("name", self.name.is_some()),
            ("address_line1", self.address_line1.is_some()),
            ("address_line2", self.address_line2.is_some()),
            ("postal_code", self.postal_code.is_some()),
            ("city", self.city.is_some()),
            ("country", self.country.is_some()),
            ("siren", self.siren.is_some()),
            ("siret", self.siret.is_some()),
            ("vat_number", self.vat_number.is_some()),
            ("bar", self.bar.is_some()),
            ("vat_regime", self.vat_regime.is_some()),
            ("mediator", self.mediator.is_some()),
            ("payment_terms", self.payment_terms.is_some()),
            ("late_rate_bp", self.late_rate_bp.is_some()),
        ];
        set.into_iter()
            .filter_map(|(name, is_set)| is_set.then_some(name))
            .collect()
    }
}

impl fmt::Debug for FirmProfilePatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("FirmProfilePatch")
            .field("fields", &self.fields())
            .finish()
    }
}

impl fmt::Display for FirmProfilePatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "FirmProfilePatch {{ fields: {:?} }}", self.fields())
    }
}

impl FirmProfile {
    /// The profile of a stored row.
    ///
    /// # Errors
    ///
    /// [`CoreError::Internal`] for a stored value the table's `CHECK`s forbid (a regime that is not one of the
    /// three, a rate outside `i32`).
    pub fn from_row(row: &FirmProfileRow) -> Result<Self, CoreError> {
        Ok(Self {
            id: row.id.clone(),
            name: row.name.clone(),
            address_line1: row.address_line1.clone(),
            address_line2: row.address_line2.clone(),
            postal_code: row.postal_code.clone(),
            city: row.city.clone(),
            country: row.country.clone(),
            siren: row.siren.clone(),
            siret: row.siret.clone(),
            vat_number: row.vat_number.clone(),
            bar: row.bar.clone(),
            vat_regime: VatRegime::parse(&row.vat_regime).ok_or(CoreError::Internal)?,
            mediator: row.mediator.clone(),
            payment_terms: row.payment_terms.clone(),
            late_rate_bp: row
                .late_rate_bp
                .map(i32::try_from)
                .transpose()
                .map_err(|_| CoreError::Internal)?,
            created_at: row.created_at,
            updated_at: row.updated_at,
        })
    }

    /// Writes the editable fields of `self` over `row`.
    pub(super) fn write_to(&self, row: &mut FirmProfileRow) {
        row.name.clone_from(&self.name);
        row.address_line1.clone_from(&self.address_line1);
        row.address_line2.clone_from(&self.address_line2);
        row.postal_code.clone_from(&self.postal_code);
        row.city.clone_from(&self.city);
        row.country.clone_from(&self.country);
        row.siren.clone_from(&self.siren);
        row.siret.clone_from(&self.siret);
        row.vat_number.clone_from(&self.vat_number);
        row.bar.clone_from(&self.bar);
        row.vat_regime = self.vat_regime.as_str().to_owned();
        row.mediator.clone_from(&self.mediator);
        row.payment_terms.clone_from(&self.payment_terms);
        row.late_rate_bp = self.late_rate_bp.map(i64::from);
    }

    /// The editable fields as a `change_log` side (values are in `change_log`, as for every entity).
    pub(super) fn change_json(&self) -> Value {
        json!({
            "id": self.id,
            "name": self.name,
            "address_line1": self.address_line1,
            "address_line2": self.address_line2,
            "postal_code": self.postal_code,
            "city": self.city,
            "country": self.country,
            "siren": self.siren,
            "siret": self.siret,
            "vat_number": self.vat_number,
            "bar": self.bar,
            "vat_regime": self.vat_regime.as_str(),
            "mediator": self.mediator,
            "payment_terms": self.payment_terms,
            "late_rate_bp": self.late_rate_bp,
        })
    }

    /// Whether `self` and `other` hold the same editable fields.
    pub(super) fn same_fields(&self, other: &Self) -> bool {
        self.change_json() == other.change_json()
    }

    /// Applies `patch` (normalising what it sets), then checks the whole result.
    ///
    /// # Errors
    ///
    /// The first `Validation { field, key }` in table order; see `api-contract.md`.
    pub fn merged(&self, patch: &FirmProfilePatch) -> Result<Self, CoreError> {
        let mut next = self.clone();
        set_text(&mut next.name, &patch.name, clean);
        set_text(&mut next.address_line1, &patch.address_line1, clean);
        set_text(&mut next.address_line2, &patch.address_line2, clean);
        set_text(&mut next.postal_code, &patch.postal_code, clean);
        set_text(&mut next.city, &patch.city, clean);
        if let Some(country) = &patch.country {
            next.country = country.trim().to_ascii_uppercase();
        }
        set_text(&mut next.siren, &patch.siren, digits_text);
        set_text(&mut next.siret, &patch.siret, digits_text);
        set_text(&mut next.vat_number, &patch.vat_number, vat_text);
        set_text(&mut next.bar, &patch.bar, clean);
        if let Some(regime) = patch.vat_regime {
            next.vat_regime = regime;
        }
        set_text(&mut next.mediator, &patch.mediator, clean);
        set_text(&mut next.payment_terms, &patch.payment_terms, clean);
        if patch.late_rate_bp.is_some() {
            next.late_rate_bp = patch.late_rate_bp;
        }
        next.validate()?;
        Ok(next)
    }

    /// Checks every rule, in the order of the table of `api-contract.md`; the first failure is returned.
    ///
    /// # Errors
    ///
    /// `Validation { field, key }`.
    pub fn validate(&self) -> Result<(), CoreError> {
        too_long("name", &self.name, 200)?;
        too_long("address_line1", &self.address_line1, 200)?;
        too_long("address_line2", &self.address_line2, 200)?;
        too_long("postal_code", &self.postal_code, 20)?;
        too_long("city", &self.city, 100)?;
        if !is_country(&self.country) {
            return Err(invalid("country", "firm.country_invalid"));
        }
        let siren = self.siren.as_deref();
        if let Some(siren) = siren
            && !valid_siren(siren)
        {
            return Err(invalid("siren", "firm.siren_invalid"));
        }
        if let Some(siret) = self.siret.as_deref() {
            if !valid_siret(siret) {
                return Err(invalid("siret", "firm.siret_invalid"));
            }
            if siren.is_some_and(|siren| !siret.starts_with(siren)) {
                return Err(invalid("siret", "firm.siret_siren_mismatch"));
            }
        }
        if let Some(vat) = self.vat_number.as_deref() {
            let Some(embedded) = vat_siren(vat) else {
                return Err(invalid("vat_number", "firm.vat_number_invalid"));
            };
            if siren.is_some_and(|siren| siren != embedded) {
                return Err(invalid("vat_number", "firm.vat_siren_mismatch"));
            }
        }
        too_long("bar", &self.bar, 100)?;
        too_long("mediator", &self.mediator, 1000)?;
        too_long("payment_terms", &self.payment_terms, 1000)?;
        if self.late_rate_bp.is_some_and(|rate| rate < 0) {
            return Err(invalid("late_rate_bp", "firm.late_rate_invalid"));
        }
        Ok(())
    }
}

const fn invalid(field: &'static str, key: &'static str) -> CoreError {
    CoreError::Validation { field, key }
}

/// Applies a patch field: `None` leaves `slot`, anything else is normalised by `f` (`None` result = cleared).
fn set_text(slot: &mut Option<String>, patch: &Option<String>, f: fn(&str) -> String) {
    if let Some(text) = patch {
        let text = f(text);
        *slot = (!text.is_empty()).then_some(text);
    }
}

fn clean(text: &str) -> String {
    text.trim().to_owned()
}

/// Identifiers: every whitespace character goes (ASCII, no-break, narrow no-break).
fn digits_text(text: &str) -> String {
    text.chars().filter(|c| !c.is_whitespace()).collect()
}

fn vat_text(text: &str) -> String {
    digits_text(text).to_ascii_uppercase()
}

fn too_long(field: &'static str, value: &Option<String>, max: usize) -> Result<(), CoreError> {
    match value {
        Some(text) if text.chars().count() > max => Err(invalid(field, "firm.too_long")),
        _ => Ok(()),
    }
}

fn is_country(text: &str) -> bool {
    text.len() == 2 && text.bytes().all(|b| b.is_ascii_uppercase())
}

fn all_digits(text: &str, len: usize) -> bool {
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

fn valid_siren(siren: &str) -> bool {
    all_digits(siren, 9) && luhn(siren)
}

/// 14 digits and Luhn; La Poste (SIREN `356000000`) fails Luhn: its digit sum is a multiple of 5 instead.
fn valid_siret(siret: &str) -> bool {
    if !all_digits(siret, 14) {
        return false;
    }
    if siret.starts_with("356000000") {
        let sum: u32 = siret.bytes().map(|b| u32::from(b - b'0')).sum();
        return sum.is_multiple_of(5);
    }
    luhn(siret)
}

/// The 9 digits embedded in a valid French VAT number (`FR` + key + SIREN), `None` when it is not valid.
fn vat_siren(vat: &str) -> Option<&str> {
    let rest = vat.strip_prefix("FR")?;
    if !all_digits(rest, 11) {
        return None;
    }
    let (key, siren) = rest.split_at(2);
    let key: u32 = key.parse().ok()?;
    let siren_number: u32 = siren.parse().ok()?;
    (key == (12 + 3 * (siren_number % 97)) % 97).then_some(siren)
}

#[cfg(test)]
mod tests;
