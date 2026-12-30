//! The billing profile of a client: its own values, else those of its contact, read when needed and never copied. And
//! what a professional client in France must have.

use harvey_db::repos::client::{self as repo, ClientRow};
use harvey_db::repos::company::REGISTERED_ADDRESS_LABEL;
use harvey_db::repos::contact_point::{self as point_repo, ContactPointRow, Owner};
use harvey_db::repos::{company, person};
use sqlx::SqliteConnection;

use super::client_types::{BillingAddress, ClientBilling, ClientStage};
use super::shared::display_name;
use super::types::ContactPointKind;
use super::{CLIENT, COMPANY, PERSON};
use crate::fields::invalid;
use crate::identifiers::vat_matches_siren;
use crate::{CoreError, Id, UtcInstant};

/// The country whose professional clients must have a SIREN and a VAT number.
const FRANCE: &str = "FR";

/// What a client shows of its person or company. It has no `Debug`: it is personal data.
pub(super) struct Contact {
    pub display_name: String,
    pub archived_at: Option<UtcInstant>,
    /// `None` on a person, like the VAT number.
    siren: Option<String>,
    vat_number: Option<String>,
    /// By position.
    pub points: Vec<ContactPointRow>,
}

impl Contact {
    /// The person or the company `owner`, archived or not.
    ///
    /// # Errors
    ///
    /// `NotFound { entity: "person" | "company" }`; a database error.
    pub(super) async fn load(conn: &mut SqliteConnection, owner: Owner) -> Result<Self, CoreError> {
        let mut contact = match owner {
            Owner::Person(id) => {
                let row = person::get(conn, id)
                    .await?
                    .ok_or(CoreError::NotFound { entity: PERSON })?;
                Self {
                    display_name: display_name(row.first_name.as_deref(), &row.last_name),
                    archived_at: row.archived_at,
                    siren: None,
                    vat_number: None,
                    points: Vec::new(),
                }
            }
            Owner::Company(id) => {
                let row = company::get(conn, id)
                    .await?
                    .ok_or(CoreError::NotFound { entity: COMPANY })?;
                Self {
                    display_name: row.name,
                    archived_at: row.archived_at,
                    siren: row.siren,
                    vat_number: row.vat_number,
                    points: Vec::new(),
                }
            }
        };
        contact.points = point_repo::list(conn, owner).await?;
        Ok(contact)
    }

    /// The primary address, else the registered one of a company, else the first one.
    fn address(&self) -> Option<BillingAddress> {
        let addresses = || {
            self.points
                .iter()
                .filter(|p| p.kind == ContactPointKind::Address.as_str())
        };
        let is_registered = |p: &&ContactPointRow| {
            matches!(p.owner, Owner::Company(_))
                && p.label.as_deref() == Some(REGISTERED_ADDRESS_LABEL)
        };
        let point = addresses()
            .find(|p| p.is_primary)
            .or_else(|| addresses().find(is_registered))
            .or_else(|| addresses().next())?;
        Some(BillingAddress {
            line1: point.address_line1.clone(),
            line2: point.address_line2.clone(),
            postal_code: point.postal_code.clone(),
            city: point.city.clone(),
            country: point.country.clone(),
        })
    }
}

/// The client's own address, `None` when it follows the contact. It always has a country (`ck_client_billing_address`).
pub(super) fn own_address(row: &ClientRow) -> Option<BillingAddress> {
    row.billing_country.is_some().then(|| BillingAddress {
        line1: row.billing_address_line1.clone(),
        line2: row.billing_address_line2.clone(),
        postal_code: row.billing_postal_code.clone(),
        city: row.billing_city.clone(),
        country: row.billing_country.clone(),
    })
}

/// The billing profile of `row`, whose contact is `contact`. The address is taken as a whole from one or the other.
pub(super) fn resolve(row: &ClientRow, contact: &Contact) -> ClientBilling {
    let or = |own: &Option<String>, other: &Option<String>| own.clone().or_else(|| other.clone());
    ClientBilling {
        name: row
            .billing_name
            .clone()
            .unwrap_or_else(|| contact.display_name.clone()),
        address: own_address(row).or_else(|| contact.address()),
        siren: or(&row.billing_siren, &contact.siren),
        vat_number: or(&row.billing_vat_number, &contact.vat_number),
    }
}

/// The billing profile an invoice of the client `id` uses today, in the caller's transaction (#93, #94). An issued
/// invoice keeps a copy of its own.
///
/// # Errors
///
/// `NotFound { entity: "client" }`; a database error.
pub async fn billing_profile(
    conn: &mut SqliteConnection,
    id: Id,
) -> Result<ClientBilling, CoreError> {
    let row = repo::get(conn, id)
        .await?
        .ok_or(CoreError::NotFound { entity: CLIENT })?;
    let contact = Contact::load(conn, row.owner).await?;
    Ok(resolve(&row, &contact))
}

/// Whether `after` has another billing profile of its own than `before`.
pub(super) fn is_touched(before: &ClientRow, after: &ClientRow) -> bool {
    before.is_professional != after.is_professional
        || before.billing_name != after.billing_name
        || own_address(before) != own_address(after)
        || before.billing_siren != after.billing_siren
        || before.billing_vat_number != after.billing_vat_number
}

/// Checks the billing profile of `row`, whose contact is `contact`: the French VAT number against the SIREN, then what
/// a professional client in France must have. Called at the creation, at the conversion and when [`is_touched`], not at
/// other updates: a company that lost its SIREN must not block a change of status.
///
/// # Errors
///
/// `Validation` on `billing_vat_number` or `billing_siren`: see the last three rows of the table of `api-contract.md`.
pub(super) fn check(row: &ClientRow, contact: &Contact) -> Result<(), CoreError> {
    let billing = resolve(row, contact);
    let vat_number = billing.vat_number.as_deref();
    if let (Some(vat_number), Some(siren)) = (vat_number, &billing.siren)
        && !vat_matches_siren(vat_number, siren)
    {
        return Err(invalid("billing_vat_number", "client.vat_siren_mismatch"));
    }
    let country = billing.address.as_ref().and_then(|a| a.country.as_deref());
    let in_france = country.is_none_or(|country| country == FRANCE);
    if ClientStage::parse(&row.stage)? == ClientStage::Client && row.is_professional && in_france {
        if billing.siren.is_none() {
            return Err(invalid(
                "billing_siren",
                "client.professional_requires_siren",
            ));
        }
        if vat_number.is_none() {
            return Err(invalid(
                "billing_vat_number",
                "client.professional_requires_vat",
            ));
        }
    }
    Ok(())
}
