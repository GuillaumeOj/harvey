use super::*;

const T0: UtcInstant = UtcInstant::from_millisecond_unchecked(1_767_225_600_000);
const SIREN: &str = "732829320";
const SIRET: &str = "73282932000074";
const VAT: &str = "FR44732829320";

fn blank() -> FirmProfile {
    FirmProfile {
        id: "firm".into(),
        name: None,
        address_line1: None,
        address_line2: None,
        postal_code: None,
        city: None,
        country: "FR".into(),
        siren: None,
        siret: None,
        vat_number: None,
        bar: None,
        vat_regime: VatRegime::Cash,
        mediator: None,
        payment_terms: None,
        late_rate_bp: None,
        created_at: T0,
        updated_at: T0,
    }
}

fn s(text: &str) -> Option<String> {
    Some(text.to_owned())
}

fn err(field: &'static str, key: &'static str) -> CoreError {
    CoreError::Validation { field, key }
}

#[allow(clippy::needless_pass_by_value)] // call sites build the patch inline
fn with(patch: FirmProfilePatch) -> Result<FirmProfile, CoreError> {
    blank().merged(&patch)
}

#[test]
fn a_valid_profile_is_accepted() {
    let p = with(FirmProfilePatch {
        name: s("Cabinet Dupont"),
        address_line1: s("1 rue de la Paix"),
        address_line2: s("Bâtiment B"),
        postal_code: s("75002"),
        city: s("Paris"),
        country: s("fr"),
        siren: s(SIREN),
        siret: s(SIRET),
        vat_number: s(VAT),
        bar: s("Paris"),
        vat_regime: Some(VatRegime::Franchise),
        mediator: s("Médiateur"),
        payment_terms: s("30 jours"),
        late_rate_bp: Some(1_000),
    })
    .unwrap();
    assert_eq!(p.country, "FR");
    assert_eq!(p.siret.as_deref(), Some(SIRET));
    assert_eq!(p.vat_regime, VatRegime::Franchise);
    assert_eq!(p.late_rate_bp, Some(1_000));
}

#[test]
fn text_is_trimmed_and_empty_clears() {
    let mut p = with(FirmProfilePatch {
        name: s("  Cabinet  "),
        city: s("Lyon"),
        ..FirmProfilePatch::default()
    })
    .unwrap();
    assert_eq!(p.name.as_deref(), Some("Cabinet"));
    p = p
        .merged(&FirmProfilePatch {
            name: s("   "),
            city: s(""),
            ..FirmProfilePatch::default()
        })
        .unwrap();
    assert_eq!((p.name, p.city), (None, None));
}

#[test]
fn absent_fields_are_left_alone() {
    let p = with(FirmProfilePatch {
        name: s("A"),
        ..FirmProfilePatch::default()
    })
    .unwrap();
    let q = p.merged(&FirmProfilePatch::default()).unwrap();
    assert_eq!(p, q);
}

#[test]
fn identifiers_drop_every_whitespace_character() {
    let p = with(FirmProfilePatch {
        siren: s(" 732 829\u{a0}320 "),
        siret: s("732\u{202f}829 320\t00074"),
        vat_number: s("fr 44 732 829 320"),
        ..FirmProfilePatch::default()
    })
    .unwrap();
    assert_eq!(p.siren.as_deref(), Some(SIREN));
    assert_eq!(p.siret.as_deref(), Some(SIRET));
    assert_eq!(p.vat_number.as_deref(), Some(VAT));
}

#[test]
fn identifier_rules() {
    let cases: &[(&str, FirmProfilePatch, Option<CoreError>)] = &[
        (
            "siren bad checksum",
            FirmProfilePatch {
                siren: s("732829321"),
                ..FirmProfilePatch::default()
            },
            Some(err("siren", "firm.siren_invalid")),
        ),
        (
            "siren too short",
            FirmProfilePatch {
                siren: s("73282932"),
                ..FirmProfilePatch::default()
            },
            Some(err("siren", "firm.siren_invalid")),
        ),
        (
            "siren letters",
            FirmProfilePatch {
                siren: s("73282932A"),
                ..FirmProfilePatch::default()
            },
            Some(err("siren", "firm.siren_invalid")),
        ),
        (
            "siren non-ascii digits",
            FirmProfilePatch {
                siren: s("٧٣٢٨٢٩٣٢٠"),
                ..FirmProfilePatch::default()
            },
            Some(err("siren", "firm.siren_invalid")),
        ),
        (
            "siret bad checksum",
            FirmProfilePatch {
                siret: s("73282932000075"),
                ..FirmProfilePatch::default()
            },
            Some(err("siret", "firm.siret_invalid")),
        ),
        (
            "siret wrong length",
            FirmProfilePatch {
                siret: s("7328293200007"),
                ..FirmProfilePatch::default()
            },
            Some(err("siret", "firm.siret_invalid")),
        ),
        (
            "La Poste valid (digit sum multiple of 5, not Luhn)",
            FirmProfilePatch {
                siret: s("35600000000001"),
                ..FirmProfilePatch::default()
            },
            None,
        ),
        (
            "La Poste bad sum",
            FirmProfilePatch {
                siret: s("35600000000002"),
                ..FirmProfilePatch::default()
            },
            Some(err("siret", "firm.siret_invalid")),
        ),
        (
            "siret of another siren",
            FirmProfilePatch {
                siren: s(SIREN),
                siret: s("55210055400013"),
                ..FirmProfilePatch::default()
            },
            Some(err("siret", "firm.siret_siren_mismatch")),
        ),
        (
            "vat valid",
            FirmProfilePatch {
                vat_number: s(VAT),
                ..FirmProfilePatch::default()
            },
            None,
        ),
        (
            "vat bad key",
            FirmProfilePatch {
                vat_number: s("FR45732829320"),
                ..FirmProfilePatch::default()
            },
            Some(err("vat_number", "firm.vat_number_invalid")),
        ),
        (
            "vat foreign",
            FirmProfilePatch {
                vat_number: s("DE123456789"),
                ..FirmProfilePatch::default()
            },
            Some(err("vat_number", "firm.vat_number_invalid")),
        ),
        (
            "vat too short",
            FirmProfilePatch {
                vat_number: s("FR4473282932"),
                ..FirmProfilePatch::default()
            },
            Some(err("vat_number", "firm.vat_number_invalid")),
        ),
        (
            "vat of another siren",
            FirmProfilePatch {
                siren: s("552100554"),
                vat_number: s(VAT),
                ..FirmProfilePatch::default()
            },
            Some(err("vat_number", "firm.vat_siren_mismatch")),
        ),
        (
            "first error in table order: siren before vat",
            FirmProfilePatch {
                siren: s("1"),
                vat_number: s("x"),
                ..FirmProfilePatch::default()
            },
            Some(err("siren", "firm.siren_invalid")),
        ),
    ];
    for (name, patch, expected) in cases {
        assert_eq!(with(patch.clone()).err(), *expected, "{name}");
    }
}

#[test]
fn mismatch_fires_on_a_stored_identifier_when_only_the_siren_changes() {
    let stored = with(FirmProfilePatch {
        siren: s(SIREN),
        siret: s(SIRET),
        vat_number: s(VAT),
        ..FirmProfilePatch::default()
    })
    .unwrap();
    let other = FirmProfilePatch {
        siren: s("552100554"),
        ..FirmProfilePatch::default()
    };
    assert_eq!(
        stored.merged(&other).err(),
        Some(err("siret", "firm.siret_siren_mismatch"))
    );
    // Sent together, the three agree.
    let all = FirmProfilePatch {
        siren: s("552100554"),
        siret: s("55210055400013"),
        vat_number: s("FR96552100554"),
        ..FirmProfilePatch::default()
    };
    assert_eq!(
        stored.merged(&all).unwrap().siret.as_deref(),
        Some("55210055400013")
    );
    // Or the stale ones are cleared.
    let cleared = FirmProfilePatch {
        siren: s("552100554"),
        siret: s(""),
        vat_number: s(""),
        ..FirmProfilePatch::default()
    };
    assert_eq!(stored.merged(&cleared).unwrap().vat_number, None);
}

#[test]
fn length_limits_count_chars_after_trim() {
    let long = |n: usize| Some("é".repeat(n));
    let at = |p: FirmProfilePatch| with(p).err();
    assert_eq!(
        at(FirmProfilePatch {
            name: long(200),
            ..Default::default()
        }),
        None
    );
    assert_eq!(
        at(FirmProfilePatch {
            name: long(201),
            ..Default::default()
        }),
        Some(err("name", "firm.too_long"))
    );
    assert_eq!(
        at(FirmProfilePatch {
            address_line1: long(201),
            ..Default::default()
        }),
        Some(err("address_line1", "firm.too_long"))
    );
    assert_eq!(
        at(FirmProfilePatch {
            address_line2: long(201),
            ..Default::default()
        }),
        Some(err("address_line2", "firm.too_long"))
    );
    assert_eq!(
        at(FirmProfilePatch {
            postal_code: long(21),
            ..Default::default()
        }),
        Some(err("postal_code", "firm.too_long"))
    );
    assert_eq!(
        at(FirmProfilePatch {
            city: long(101),
            ..Default::default()
        }),
        Some(err("city", "firm.too_long"))
    );
    assert_eq!(
        at(FirmProfilePatch {
            bar: long(101),
            ..Default::default()
        }),
        Some(err("bar", "firm.too_long"))
    );
    assert_eq!(
        at(FirmProfilePatch {
            mediator: long(1001),
            ..Default::default()
        }),
        Some(err("mediator", "firm.too_long"))
    );
    assert_eq!(
        at(FirmProfilePatch {
            payment_terms: long(1001),
            ..Default::default()
        }),
        Some(err("payment_terms", "firm.too_long"))
    );
    assert_eq!(
        at(FirmProfilePatch {
            payment_terms: long(1000),
            ..Default::default()
        }),
        None
    );
    // Spaces around the text do not count.
    let padded = Some(format!("  {}  ", "a".repeat(200)));
    assert_eq!(
        at(FirmProfilePatch {
            name: padded,
            ..Default::default()
        }),
        None
    );
}

#[test]
fn country_and_rate_rules() {
    for bad in ["", "  ", "F", "FRA", "F1", "é"] {
        assert_eq!(
            with(FirmProfilePatch {
                country: s(bad),
                ..Default::default()
            })
            .err(),
            Some(err("country", "firm.country_invalid")),
            "{bad:?}"
        );
    }
    assert_eq!(
        with(FirmProfilePatch {
            country: s(" be "),
            ..Default::default()
        })
        .unwrap()
        .country,
        "BE"
    );
    assert_eq!(
        with(FirmProfilePatch {
            late_rate_bp: Some(-1),
            ..Default::default()
        })
        .err(),
        Some(err("late_rate_bp", "firm.late_rate_invalid"))
    );
    assert_eq!(
        with(FirmProfilePatch {
            late_rate_bp: Some(0),
            ..Default::default()
        })
        .unwrap()
        .late_rate_bp,
        Some(0)
    );
}

#[test]
fn debug_and_display_never_print_a_value() {
    let secret = "Cabinet Secret 732829320";
    let p = with(FirmProfilePatch {
        name: s(secret),
        siren: s(SIREN),
        ..Default::default()
    })
    .unwrap();
    let patch = FirmProfilePatch {
        name: s(secret),
        siren: s(SIREN),
        ..Default::default()
    };
    for text in [
        format!("{p:?}"),
        format!("{p}"),
        format!("{patch:?}"),
        format!("{patch}"),
    ] {
        assert!(
            !text.contains("Secret") && !text.contains("732829320"),
            "{text}"
        );
    }
    assert_eq!(format!("{p:?}"), "FirmProfile { id: \"firm\", .. }");
    assert_eq!(format!("{p}"), "FirmProfile { id: \"firm\" }");
    assert_eq!(
        format!("{patch:?}"),
        "FirmProfilePatch { fields: [\"name\", \"siren\"] }"
    );
    assert_eq!(
        format!("{patch}"),
        "FirmProfilePatch { fields: [\"name\", \"siren\"] }"
    );
}

#[test]
fn patch_fields_lists_every_set_field() {
    let all = FirmProfilePatch {
        name: s("a"),
        address_line1: s("a"),
        address_line2: s("a"),
        postal_code: s("a"),
        city: s("a"),
        country: s("a"),
        siren: s("a"),
        siret: s("a"),
        vat_number: s("a"),
        bar: s("a"),
        vat_regime: Some(VatRegime::Cash),
        mediator: s("a"),
        payment_terms: s("a"),
        late_rate_bp: Some(1),
    };
    assert_eq!(all.fields().len(), 14);
    assert!(FirmProfilePatch::default().fields().is_empty());
}

#[test]
fn the_patch_reads_absent_and_null_as_unchanged() {
    let patch: FirmProfilePatch =
        serde_json::from_str(r#"{"name": "A", "city": null, "vat_regime": "debit"}"#).unwrap();
    assert_eq!(patch.name.as_deref(), Some("A"));
    assert_eq!(patch.city, None);
    assert_eq!(patch.vat_regime, Some(VatRegime::Debit));
    assert!(serde_json::from_str::<FirmProfilePatch>(r#"{"vat_regime": "other"}"#).is_err());
}

#[test]
fn from_row_refuses_what_the_checks_forbid() {
    let mut row = row();
    assert!(FirmProfile::from_row(&row).is_ok());
    row.vat_regime = "weird".into();
    assert_eq!(FirmProfile::from_row(&row).err(), Some(CoreError::Internal));
    row.vat_regime = "cash".into();
    row.late_rate_bp = Some(i64::MAX);
    assert_eq!(FirmProfile::from_row(&row).err(), Some(CoreError::Internal));
}

fn row() -> FirmProfileRow {
    FirmProfileRow {
        id: "firm".into(),
        name: None,
        address_line1: None,
        address_line2: None,
        postal_code: None,
        city: None,
        country: "FR".into(),
        siren: None,
        siret: None,
        vat_number: None,
        bar: None,
        vat_regime: "cash".into(),
        mediator: None,
        payment_terms: None,
        late_rate_bp: None,
        created_at: T0,
        updated_at: T0,
        created_by: crate::SEEDED_USER_ID,
        updated_by: crate::SEEDED_USER_ID,
    }
}

#[test]
fn write_to_round_trips() {
    let p = with(FirmProfilePatch {
        name: s("A"),
        vat_regime: Some(VatRegime::Debit),
        late_rate_bp: Some(5),
        ..Default::default()
    })
    .unwrap();
    let mut r = row();
    p.write_to(&mut r);
    assert_eq!(FirmProfile::from_row(&r).unwrap(), p);
}
