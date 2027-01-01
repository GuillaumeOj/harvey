-- The parties of a matter (#71): a person, a company or a free name, with a role. The rules live in `harvey_core`;
-- the CHECKs below mirror them and are a safety net. A party is deleted, never archived.

CREATE TABLE matter_party (
    id TEXT NOT NULL PRIMARY KEY,
    matter_id TEXT NOT NULL REFERENCES matter (id) ON DELETE RESTRICT,
    person_id TEXT NULL REFERENCES person (id) ON DELETE RESTRICT,
    company_id TEXT NULL REFERENCES company (id) ON DELETE RESTRICT,
    free_name TEXT NULL,
    role_id TEXT NOT NULL REFERENCES ref_value (id) ON DELETE RESTRICT,
    court TEXT NULL,
    chamber TEXT NULL,
    case_number TEXT NULL,
    other_references TEXT NULL,
    notes_json TEXT NULL,
    notes_text TEXT NULL,
    position INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_matter_party_owner CHECK (
        (person_id IS NOT NULL) + (company_id IS NOT NULL) + (free_name IS NOT NULL) = 1
    ),
    CONSTRAINT ck_matter_party_free_name CHECK (free_name IS NULL OR LENGTH(free_name) BETWEEN 1 AND 200),
    CONSTRAINT ck_matter_party_notes_json CHECK (JSON_VALID(notes_json)),
    CONSTRAINT ck_matter_party_position CHECK (position >= 0)
) STRICT;

CREATE INDEX ix_matter_party_matter_id ON matter_party (matter_id);
CREATE INDEX ix_matter_party_person_id ON matter_party (person_id);
CREATE INDEX ix_matter_party_company_id ON matter_party (company_id);
CREATE INDEX ix_matter_party_role_id ON matter_party (role_id);
-- A person or a company has a role once on a matter. Two equal free names are two parties.
CREATE UNIQUE INDEX ux_matter_party_matter_id_person_id_role_id ON matter_party (matter_id, person_id, role_id)
WHERE person_id IS NOT NULL;
CREATE UNIQUE INDEX ux_matter_party_matter_id_company_id_role_id ON matter_party (matter_id, company_id, role_id)
WHERE company_id IS NOT NULL;
