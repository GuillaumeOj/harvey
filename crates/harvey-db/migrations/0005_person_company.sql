-- Affiliations: the link between a person and a company (#56). The rules, overlapping periods among them, live in
-- `harvey_core::contacts`; the CHECKs below mirror the others and are a safety net. A link is deleted, never archived.

CREATE TABLE person_company (
    id TEXT NOT NULL PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES person (id) ON DELETE RESTRICT,
    company_id TEXT NOT NULL REFERENCES company (id) ON DELETE RESTRICT,
    role_id TEXT NOT NULL REFERENCES ref_value (id) ON DELETE RESTRICT,
    start_date TEXT NULL,
    end_date TEXT NULL,
    is_primary_contact INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_person_company_start_date CHECK (
        start_date IS NULL OR start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    ),
    CONSTRAINT ck_person_company_end_date CHECK (
        end_date IS NULL OR end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
    ),
    CONSTRAINT ck_person_company_end_date_order CHECK (
        start_date IS NULL OR end_date IS NULL OR end_date >= start_date
    ),
    CONSTRAINT ck_person_company_is_primary_contact CHECK (is_primary_contact IN (0, 1))
) STRICT;

CREATE INDEX ix_person_company_person_id ON person_company (person_id);
CREATE INDEX ix_person_company_company_id ON person_company (company_id);
CREATE INDEX ix_person_company_role_id ON person_company (role_id);
CREATE UNIQUE INDEX ux_person_company_company_id ON person_company (company_id)
WHERE is_primary_contact = 1;
