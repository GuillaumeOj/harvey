-- Persons, companies and their contact points (#54). The rules live in `harvey_core::contacts`; the CHECKs below mirror
-- them and are a safety net. `search_name` is the folded name, computed in Rust.

CREATE TABLE person (
    id TEXT NOT NULL PRIMARY KEY,
    civility TEXT NULL,
    first_name TEXT NULL,
    last_name TEXT NOT NULL,
    birth_date TEXT NULL,
    birth_place TEXT NULL,
    nationality TEXT NULL,
    profession TEXT NULL,
    notes_json TEXT NULL,
    notes_text TEXT NULL,
    search_name TEXT NOT NULL,
    archived_at TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_person_civility CHECK (civility IS NULL OR civility IN ('monsieur', 'madame')),
    CONSTRAINT ck_person_first_name CHECK (first_name IS NULL OR LENGTH(first_name) BETWEEN 1 AND 100),
    CONSTRAINT ck_person_last_name CHECK (LENGTH(last_name) BETWEEN 1 AND 100),
    CONSTRAINT ck_person_birth_date CHECK (
        birth_date IS NULL OR birth_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    ),
    CONSTRAINT ck_person_birth_place CHECK (birth_place IS NULL OR LENGTH(birth_place) BETWEEN 1 AND 200),
    CONSTRAINT ck_person_nationality CHECK (nationality IS NULL OR LENGTH(nationality) BETWEEN 1 AND 100),
    CONSTRAINT ck_person_profession CHECK (profession IS NULL OR LENGTH(profession) BETWEEN 1 AND 200),
    CONSTRAINT ck_person_notes_json CHECK (JSON_VALID(notes_json))
) STRICT;

-- A list ends its order on `id`: with it in the index, a page is read in order, without a sort.
CREATE INDEX ix_person_search_name_id ON person (search_name, id);
CREATE INDEX ix_person_created_at_id ON person (created_at, id);
CREATE INDEX ix_person_updated_at_id ON person (updated_at, id);

CREATE TABLE company (
    id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL,
    legal_form TEXT NULL,
    siren TEXT NULL,
    siret TEXT NULL,
    vat_number TEXT NULL,
    website TEXT NULL,
    notes_json TEXT NULL,
    notes_text TEXT NULL,
    search_name TEXT NOT NULL,
    archived_at TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_company_name CHECK (LENGTH(name) BETWEEN 1 AND 200),
    CONSTRAINT ck_company_legal_form CHECK (legal_form IS NULL OR LENGTH(legal_form) BETWEEN 1 AND 100),
    CONSTRAINT ck_company_siren CHECK (siren IS NULL OR (LENGTH(siren) = 9 AND siren NOT GLOB '*[^0-9]*')),
    CONSTRAINT ck_company_siret CHECK (siret IS NULL OR (LENGTH(siret) = 14 AND siret NOT GLOB '*[^0-9]*')),
    CONSTRAINT ck_company_vat_number CHECK (
        vat_number IS NULL
        OR (
            LENGTH(vat_number) BETWEEN 4 AND 14
            AND vat_number GLOB '[A-Z][A-Z]*'
            AND vat_number NOT GLOB '*[^A-Z0-9]*'
        )
    ),
    CONSTRAINT ck_company_website CHECK (website IS NULL OR LENGTH(website) BETWEEN 1 AND 2048),
    CONSTRAINT ck_company_notes_json CHECK (JSON_VALID(notes_json))
) STRICT;

CREATE INDEX ix_company_search_name_id ON company (search_name, id);

CREATE TABLE contact_point (
    id TEXT NOT NULL PRIMARY KEY,
    person_id TEXT NULL REFERENCES person (id) ON DELETE RESTRICT,
    company_id TEXT NULL REFERENCES company (id) ON DELETE RESTRICT,
    kind TEXT NOT NULL,
    label TEXT NULL,
    value TEXT NULL,
    value_key TEXT NULL,
    address_line1 TEXT NULL,
    address_line2 TEXT NULL,
    postal_code TEXT NULL,
    city TEXT NULL,
    country TEXT NULL,
    is_primary INTEGER NOT NULL,
    position INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_contact_point_owner CHECK ((person_id IS NULL) <> (company_id IS NULL)),
    CONSTRAINT ck_contact_point_kind CHECK (kind IN ('email', 'phone', 'address', 'other')),
    CONSTRAINT ck_contact_point_shape CHECK (
        (kind = 'address' AND country IS NOT NULL AND value IS NULL)
        OR (
            kind <> 'address'
            AND value IS NOT NULL
            AND address_line1 IS NULL
            AND address_line2 IS NULL
            AND postal_code IS NULL
            AND city IS NULL
            AND country IS NULL
        )
    ),
    CONSTRAINT ck_contact_point_label CHECK (label IS NULL OR LENGTH(label) BETWEEN 1 AND 100),
    CONSTRAINT ck_contact_point_value CHECK (
        value IS NULL
        OR LENGTH(value) BETWEEN 1 AND CASE kind WHEN 'email' THEN 254 WHEN 'phone' THEN 50 ELSE 500 END
    ),
    CONSTRAINT ck_contact_point_value_key CHECK (value_key IS NULL OR kind IN ('email', 'phone')),
    CONSTRAINT ck_contact_point_address_line1 CHECK (
        address_line1 IS NULL OR LENGTH(address_line1) BETWEEN 1 AND 200
    ),
    CONSTRAINT ck_contact_point_address_line2 CHECK (
        address_line2 IS NULL OR LENGTH(address_line2) BETWEEN 1 AND 200
    ),
    CONSTRAINT ck_contact_point_postal_code CHECK (postal_code IS NULL OR LENGTH(postal_code) BETWEEN 1 AND 20),
    CONSTRAINT ck_contact_point_city CHECK (city IS NULL OR LENGTH(city) BETWEEN 1 AND 100),
    CONSTRAINT ck_contact_point_country CHECK (
        country IS NULL OR (LENGTH(country) = 2 AND country NOT GLOB '*[^A-Z]*')
    ),
    CONSTRAINT ck_contact_point_is_primary CHECK (is_primary IN (0, 1)),
    CONSTRAINT ck_contact_point_position CHECK (position >= 0)
) STRICT;

CREATE UNIQUE INDEX ux_contact_point_person_id_kind ON contact_point (person_id, kind)
WHERE is_primary = 1 AND person_id IS NOT NULL;
CREATE UNIQUE INDEX ux_contact_point_company_id_kind ON contact_point (company_id, kind)
WHERE is_primary = 1 AND company_id IS NOT NULL;
CREATE INDEX ix_contact_point_person_id_position ON contact_point (person_id, position);
CREATE INDEX ix_contact_point_company_id_position ON contact_point (company_id, position);
CREATE INDEX ix_contact_point_kind_value_key ON contact_point (kind, value_key);
