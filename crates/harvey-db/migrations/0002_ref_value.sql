CREATE TABLE ref_value (
    id TEXT NOT NULL PRIMARY KEY,
    list TEXT NOT NULL,
    label TEXT NOT NULL,
    code TEXT NULL,
    color TEXT NOT NULL,
    position INTEGER NOT NULL,
    semantic TEXT NULL,
    is_default INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_ref_value_list CHECK (list IN (
        'prospect_status',
        'client_status',
        'matter_status',
        'invoice_status',
        'provision_status',
        'practice_area',
        'note_type',
        'party_role',
        'affiliation_role',
        'event_type',
        'prospect_source',
        'activity',
        'payment_method'
    )),
    CONSTRAINT ck_ref_value_label CHECK (LENGTH(label) BETWEEN 1 AND 100),
    CONSTRAINT ck_ref_value_code CHECK (
        code IS NULL OR (LENGTH(code) BETWEEN 1 AND 10 AND code NOT GLOB '*[^A-Z0-9]*')
    ),
    CONSTRAINT ck_ref_value_color CHECK (color IN (
        'bordeaux', 'rouille', 'ocre', 'olive', 'sauge', 'pin', 'ardoise', 'indigo', 'prune', 'taupe'
    )),
    CONSTRAINT ck_ref_value_position CHECK (position >= 0),
    -- `semantic IS NOT NULL` first: `NULL IN (…)` is NULL, and a CHECK that is NULL passes.
    CONSTRAINT ck_ref_value_semantic CHECK (
        (
            semantic IS NOT NULL
            AND (
                (list = 'prospect_status' AND semantic IN ('open', 'converted', 'lost'))
                OR (list = 'client_status' AND semantic IN ('active', 'inactive', 'former'))
                OR (list = 'matter_status' AND semantic IN ('open', 'closed'))
                OR (list = 'invoice_status' AND semantic IN ('draft', 'issued', 'partially_paid', 'paid', 'cancelled'))
                OR (list = 'provision_status' AND semantic IN ('requested', 'partial', 'received', 'cancelled'))
            )
        )
        OR (
            list NOT IN ('prospect_status', 'client_status', 'matter_status', 'invoice_status', 'provision_status')
            AND semantic IS NULL
        )
    ),
    CONSTRAINT ck_ref_value_is_default CHECK (is_default IN (0, 1)),
    CONSTRAINT ck_ref_value_active CHECK (active IN (0, 1))
) STRICT;

CREATE UNIQUE INDEX ux_ref_value_list_label ON ref_value (list, label COLLATE NOCASE); -- noqa: PRS
CREATE UNIQUE INDEX ux_ref_value_list_code ON ref_value (list, code) WHERE code IS NOT NULL;
CREATE UNIQUE INDEX ux_ref_value_list_default ON ref_value (list) WHERE is_default = 1;
CREATE INDEX ix_ref_value_list_position ON ref_value (list, position);
