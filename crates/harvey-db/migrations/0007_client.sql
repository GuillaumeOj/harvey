-- Clients and prospects (#57): one record per person or company, at a stage. The rules live in `harvey_core`; the
-- CHECKs below mirror them and are a safety net. Which `lost_reason` a status asks for is the service's: a CHECK cannot
-- read a semantic. Empty billing fields follow the contact and are resolved when read.

CREATE TABLE client (
    id TEXT NOT NULL PRIMARY KEY,
    person_id TEXT NULL REFERENCES person (id) ON DELETE RESTRICT,
    company_id TEXT NULL REFERENCES company (id) ON DELETE RESTRICT,
    stage TEXT NOT NULL,
    prospect_status_id TEXT NULL REFERENCES ref_value (id) ON DELETE RESTRICT,
    client_status_id TEXT NULL REFERENCES ref_value (id) ON DELETE RESTRICT,
    lost_reason TEXT NULL,
    source_id TEXT NULL REFERENCES ref_value (id) ON DELETE RESTRICT,
    expected_area_id TEXT NULL REFERENCES ref_value (id) ON DELETE RESTRICT,
    first_contact_date TEXT NULL,
    converted_at TEXT NULL,
    short_code TEXT NULL,
    is_professional INTEGER NOT NULL,
    billing_name TEXT NULL,
    billing_address_line1 TEXT NULL,
    billing_address_line2 TEXT NULL,
    billing_postal_code TEXT NULL,
    billing_city TEXT NULL,
    billing_country TEXT NULL,
    billing_siren TEXT NULL,
    billing_vat_number TEXT NULL,
    mcp_excluded INTEGER NOT NULL,
    archived_at TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_client_contact CHECK ((person_id IS NULL) <> (company_id IS NULL)),
    CONSTRAINT ck_client_stage CHECK (stage IN ('prospect', 'client')),
    CONSTRAINT ck_client_stage_fields CHECK (
        (
            stage = 'prospect'
            AND prospect_status_id IS NOT NULL
            AND client_status_id IS NULL
            AND converted_at IS NULL
        )
        OR (stage = 'client' AND client_status_id IS NOT NULL)
    ),
    CONSTRAINT ck_client_lost_reason CHECK (lost_reason IS NULL OR LENGTH(lost_reason) BETWEEN 1 AND 500),
    CONSTRAINT ck_client_first_contact_date CHECK (
        first_contact_date IS NULL OR first_contact_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    ),
    CONSTRAINT ck_client_short_code CHECK (
        short_code IS NULL OR (LENGTH(short_code) BETWEEN 1 AND 10 AND short_code NOT GLOB '*[^A-Z0-9]*')
    ),
    CONSTRAINT ck_client_is_professional CHECK (is_professional IN (0, 1)),
    CONSTRAINT ck_client_billing_name CHECK (billing_name IS NULL OR LENGTH(billing_name) BETWEEN 1 AND 200),
    CONSTRAINT ck_client_billing_address CHECK (
        (billing_country IS NULL)
        = (
            billing_address_line1 IS NULL
            AND billing_address_line2 IS NULL
            AND billing_postal_code IS NULL
            AND billing_city IS NULL
        )
    ),
    CONSTRAINT ck_client_billing_address_line1 CHECK (
        billing_address_line1 IS NULL OR LENGTH(billing_address_line1) BETWEEN 1 AND 200
    ),
    CONSTRAINT ck_client_billing_address_line2 CHECK (
        billing_address_line2 IS NULL OR LENGTH(billing_address_line2) BETWEEN 1 AND 200
    ),
    CONSTRAINT ck_client_billing_postal_code CHECK (
        billing_postal_code IS NULL OR LENGTH(billing_postal_code) BETWEEN 1 AND 20
    ),
    CONSTRAINT ck_client_billing_city CHECK (billing_city IS NULL OR LENGTH(billing_city) BETWEEN 1 AND 100),
    CONSTRAINT ck_client_billing_country CHECK (
        billing_country IS NULL OR (LENGTH(billing_country) = 2 AND billing_country NOT GLOB '*[^A-Z]*')
    ),
    CONSTRAINT ck_client_billing_siren CHECK (
        billing_siren IS NULL OR (LENGTH(billing_siren) = 9 AND billing_siren NOT GLOB '*[^0-9]*')
    ),
    CONSTRAINT ck_client_billing_vat_number CHECK (
        billing_vat_number IS NULL
        OR (
            LENGTH(billing_vat_number) BETWEEN 4 AND 14
            AND billing_vat_number GLOB '[A-Z][A-Z]*'
            AND billing_vat_number NOT GLOB '*[^A-Z0-9]*'
        )
    ),
    CONSTRAINT ck_client_mcp_excluded CHECK (mcp_excluded IN (0, 1))
) STRICT;

-- One record per contact and per short code, archived records included.
CREATE UNIQUE INDEX ux_client_person_id ON client (person_id)
WHERE person_id IS NOT NULL;
CREATE UNIQUE INDEX ux_client_company_id ON client (company_id)
WHERE company_id IS NOT NULL;
CREATE UNIQUE INDEX ux_client_short_code ON client (short_code)
WHERE short_code IS NOT NULL;
