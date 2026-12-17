//! The French defaults of every list (SPEC Appendix A), seeded at first start by
//! [`ReferenceService::seed_defaults_if_empty`](super::ReferenceService::seed_defaults_if_empty).
//!
//! `tests/fixtures/appendix_a.json` holds the same data, written separately: a test compares the two.

use super::{RefColor, RefList, RefSemantic};

/// One seeded value. Its position is its index in the list; with no colour it takes
/// [`RefColor::rotation`] of that position.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SeedValue {
    /// The label.
    pub label: &'static str,
    /// The code (`practice_area`, `payment_method`).
    pub code: Option<&'static str>,
    /// The colour, when Appendix A gives one.
    pub color: Option<RefColor>,
    /// The semantic (status lists).
    pub semantic: Option<RefSemantic>,
    /// The list's default.
    pub is_default: bool,
}

/// A plain value.
const fn v(label: &'static str) -> SeedValue {
    SeedValue {
        label,
        code: None,
        color: None,
        semantic: None,
        is_default: false,
    }
}

/// A status value.
const fn s(label: &'static str, semantic: RefSemantic, color: RefColor) -> SeedValue {
    SeedValue {
        semantic: Some(semantic),
        color: Some(color),
        ..v(label)
    }
}

/// A coded value.
const fn c(label: &'static str, code: &'static str) -> SeedValue {
    SeedValue {
        code: Some(code),
        ..v(label)
    }
}

/// The same value, as the list's default.
const fn d(value: SeedValue) -> SeedValue {
    SeedValue {
        is_default: true,
        ..value
    }
}

use RefColor::{Ardoise, Bordeaux, Indigo, Ocre, Olive, Pin, Prune, Rouille, Sauge, Taupe};
use RefSemantic as S;

/// Every list, in [`RefList::ALL`] order, with its values in position order.
pub const SEED: &[(RefList, &[SeedValue])] = &[
    (
        RefList::ProspectStatus,
        &[
            d(s("Nouveau", S::Open, Indigo)),
            s("Contacté", S::Open, Ardoise),
            s("Rendez-vous fixé", S::Open, Pin),
            s("Proposition envoyée", S::Open, Ocre),
            s("Converti", S::Converted, Sauge),
            s("Perdu", S::Lost, Taupe),
        ],
    ),
    (
        RefList::ClientStatus,
        &[
            d(s("Actif", S::Active, Sauge)),
            s("Inactif", S::Inactive, Ocre),
            s("Ancien client", S::Former, Ardoise),
        ],
    ),
    (
        RefList::MatterStatus,
        &[
            d(s("Ouvert", S::Open, Indigo)),
            s("En attente", S::Open, Ocre),
            s("Médiation / négociation", S::Open, Prune),
            s("Audience fixée", S::Open, Bordeaux),
            s("En délibéré", S::Open, Rouille),
            s("En appel", S::Open, Olive),
            s("Exécution", S::Open, Pin),
            s("Clos", S::Closed, Ardoise),
        ],
    ),
    (
        RefList::InvoiceStatus,
        &[
            d(s("Brouillon", S::Draft, Ardoise)),
            s("Émise", S::Issued, Indigo),
            s("Partiellement payée", S::PartiallyPaid, Ocre),
            s("Payée", S::Paid, Sauge),
            s("Annulée par avoir", S::Cancelled, Taupe),
            s("Contestée", S::Issued, Bordeaux),
            s("Irrécouvrable", S::Issued, Rouille),
        ],
    ),
    (
        RefList::ProvisionStatus,
        &[
            d(s("Demandée", S::Requested, Indigo)),
            s("Partiellement reçue", S::Partial, Ocre),
            s("Reçue", S::Received, Sauge),
            s("Annulée", S::Cancelled, Taupe),
        ],
    ),
    (
        RefList::PracticeArea,
        &[
            d(c("Droit de la famille", "FAM")),
            c("Droit du travail", "TRA"),
            c("Droit des affaires", "AFF"),
            c("Droit des sociétés", "SOC"),
            c("Droit commercial", "COM"),
            c("Procédures collectives", "PCO"),
            c("Droit fiscal", "FIS"),
            c("Droit pénal", "PEN"),
            c("Droit immobilier", "IMM"),
            c("Droit civil", "CIV"),
            c("Droit administratif", "ADM"),
            c("Droit de la consommation", "CON"),
            c("Droit des étrangers", "ETR"),
            c("Dommage corporel", "DOM"),
            c("Droit de la sécurité sociale", "SSO"),
            c("Propriété intellectuelle", "PI"),
            c("Droit routier", "ROU"),
        ],
    ),
    (
        RefList::NoteType,
        &[
            d(v("Note")),
            v("Appel"),
            v("Rendez-vous"),
            v("Visioconférence"),
            v("Courriel"),
            v("Courrier"),
            v("Message RPVA / e-Barreau"),
            v("Audience"),
        ],
    ),
    (
        RefList::PartyRole,
        &[
            d(v("Demandeur")),
            v("Défendeur"),
            v("Partie adverse"),
            v("Partie civile / victime"),
            v("Prévenu / mis en cause"),
            v("Intervenant"),
            v("Avocat adverse"),
            v("Avocat postulant / correspondant"),
            v("Juridiction"),
            v("Juge / greffe"),
            v("Ministère public"),
            v("Expert"),
            v("Commissaire de justice"),
            v("Notaire"),
            v("Mandataire / administrateur judiciaire"),
            v("Médiateur / conciliateur"),
            v("Assureur"),
            v("Témoin"),
            v("Autre"),
        ],
    ),
    (
        RefList::AffiliationRole,
        &[
            d(v("Gérant")),
            v("Président"),
            v("Directeur général"),
            v("Administrateur"),
            v("Représentant légal"),
            v("Associé"),
            v("Bénéficiaire effectif"),
            v("Salarié"),
            v("Expert-comptable"),
            v("Autre"),
        ],
    ),
    (
        RefList::EventType,
        &[
            v("Audience de plaidoirie"),
            v("Audience de procédure / mise en état"),
            d(v("Rendez-vous")),
            v("Délai de procédure"),
            v("Échéance"),
            v("Expertise"),
            v("Médiation"),
            v("Délibéré"),
        ],
    ),
    (
        RefList::ProspectSource,
        &[
            d(v("Bouche-à-oreille")),
            v("Site web"),
            v("Confrère"),
            v("Ancien client"),
            v("Annuaire"),
            v("Protection juridique (assureur)"),
            v("Désignation / commission d'office"),
            v("Permanence"),
            v("Autre"),
        ],
    ),
    (
        RefList::Activity,
        &[
            d(v("Rédaction")),
            v("Recherche"),
            v("Étude du dossier"),
            v("Consultation"),
            v("Rendez-vous client"),
            v("Audience"),
            v("Plaidoirie"),
            v("Procédure / postulation"),
            v("Attente audience"),
            v("Correspondance"),
            v("Déplacement"),
            v("Négociation"),
        ],
    ),
    (
        RefList::PaymentMethod,
        &[
            d(c("Virement", "VIR")),
            c("Chèque", "CHQ"),
            c("Carte bancaire", "CB"),
            c("Prélèvement", "PRL"),
            c("Espèces", "ESP"),
            c("Assureur (protection juridique)", "PJ"),
            c("Prélèvement autorisé sur fonds CARPA", "CARPA"),
            c("Rétribution AJ (CARPA)", "AJ"),
        ],
    ),
];

#[cfg(test)]
mod tests {
    use super::*;

    /// The seed meets the rules the service enforces: so the first start yields a valid state.
    #[test]
    fn seed_is_valid() {
        let lists: Vec<RefList> = SEED.iter().map(|(l, _)| *l).collect();
        assert_eq!(lists, RefList::ALL);
        for (list, values) in SEED {
            assert_eq!(values.iter().filter(|v| v.is_default).count(), 1, "{list}");
            for value in *values {
                assert_eq!(value.semantic.is_some(), list.is_status(), "{list}");
                assert_eq!(value.color.is_some(), list.is_status(), "{list}");
                if let Some(s) = value.semantic {
                    assert!(list.semantics().contains(&s), "{list} {s}");
                }
                assert_eq!(
                    value.code.is_some(),
                    matches!(list, RefList::PracticeArea | RefList::PaymentMethod),
                    "{list}"
                );
            }
            for s in list.semantics() {
                assert!(values.iter().any(|v| v.semantic == Some(*s)), "{list} {s}");
            }
        }
    }
}
