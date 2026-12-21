CREATE TABLE firm_profile (
    id TEXT NOT NULL PRIMARY KEY,
    name TEXT NULL,
    address_line1 TEXT NULL,
    address_line2 TEXT NULL,
    postal_code TEXT NULL,
    city TEXT NULL,
    country TEXT NOT NULL DEFAULT 'FR',
    siren TEXT NULL,
    siret TEXT NULL,
    vat_number TEXT NULL,
    bar TEXT NULL,
    vat_regime TEXT NOT NULL DEFAULT 'cash',
    mediator TEXT NULL,
    payment_terms TEXT NULL,
    late_rate_bp INTEGER NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_firm_profile_id CHECK (id = 'firm'),
    CONSTRAINT ck_firm_profile_name CHECK (name IS NULL OR LENGTH(name) BETWEEN 1 AND 200),
    CONSTRAINT ck_firm_profile_address_line1 CHECK (address_line1 IS NULL OR LENGTH(address_line1) BETWEEN 1 AND 200),
    CONSTRAINT ck_firm_profile_address_line2 CHECK (address_line2 IS NULL OR LENGTH(address_line2) BETWEEN 1 AND 200),
    CONSTRAINT ck_firm_profile_postal_code CHECK (postal_code IS NULL OR LENGTH(postal_code) BETWEEN 1 AND 20),
    CONSTRAINT ck_firm_profile_city CHECK (city IS NULL OR LENGTH(city) BETWEEN 1 AND 100),
    CONSTRAINT ck_firm_profile_country CHECK (LENGTH(country) = 2 AND country NOT GLOB '*[^A-Z]*'),
    CONSTRAINT ck_firm_profile_siren CHECK (siren IS NULL OR (LENGTH(siren) = 9 AND siren NOT GLOB '*[^0-9]*')),
    CONSTRAINT ck_firm_profile_siret CHECK (siret IS NULL OR (LENGTH(siret) = 14 AND siret NOT GLOB '*[^0-9]*')),
    CONSTRAINT ck_firm_profile_vat_number CHECK (
        vat_number IS NULL
        OR (LENGTH(vat_number) = 13 AND vat_number GLOB 'FR[0-9]*' AND SUBSTR(vat_number, 3) NOT GLOB '*[^0-9]*')
    ),
    CONSTRAINT ck_firm_profile_bar CHECK (bar IS NULL OR LENGTH(bar) BETWEEN 1 AND 100),
    CONSTRAINT ck_firm_profile_vat_regime CHECK (vat_regime IN ('cash', 'debit', 'franchise')),
    CONSTRAINT ck_firm_profile_mediator CHECK (mediator IS NULL OR LENGTH(mediator) BETWEEN 1 AND 1000),
    CONSTRAINT ck_firm_profile_payment_terms CHECK (payment_terms IS NULL OR LENGTH(payment_terms) BETWEEN 1 AND 1000),
    CONSTRAINT ck_firm_profile_late_rate_bp CHECK (late_rate_bp IS NULL OR late_rate_bp >= 0)
) STRICT;

INSERT INTO firm_profile (id, country, vat_regime, created_at, updated_at, created_by, updated_by)
VALUES (
    'firm',
    'FR',
    'cash',
    '2026-01-01T00:00:00.000Z',
    '2026-01-01T00:00:00.000Z',
    '0190a5c0-0000-7000-8000-000000000001',
    '0190a5c0-0000-7000-8000-000000000001'
);
