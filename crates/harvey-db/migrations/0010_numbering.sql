-- Numbering schemes and their counters (#69). The grammar of a pattern and the rules of a scheme live in
-- `harvey_core::numbering`; the CHECKs below mirror the bounds and are a safety net.

CREATE TABLE numbering_scheme (
    id TEXT NOT NULL PRIMARY KEY,
    target TEXT NOT NULL,
    pattern TEXT NOT NULL,
    reset TEXT NOT NULL, -- noqa: RF04
    scope TEXT NOT NULL,
    active INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_numbering_scheme_target CHECK (target IN ('matter', 'invoice')),
    CONSTRAINT ck_numbering_scheme_pattern CHECK (LENGTH(pattern) BETWEEN 1 AND 100),
    CONSTRAINT ck_numbering_scheme_reset CHECK (reset IN ('never', 'yearly', 'monthly')),
    CONSTRAINT ck_numbering_scheme_scope CHECK (scope IN ('global', 'practice_area')),
    CONSTRAINT ck_numbering_scheme_active CHECK (active IN (0, 1)),
    CONSTRAINT ck_numbering_scheme_invoice_scope CHECK (target <> 'invoice' OR scope = 'global')
) STRICT;

-- One active scheme per target. The others stay: their counters are read with it.
CREATE UNIQUE INDEX ux_numbering_scheme_target_active ON numbering_scheme (target)
WHERE active = 1;

-- `period_key` is `''`, `YYYY` or `YYYY-MM`. `scope_key` is a `ref_value.id` or `''`, without a foreign key: `''` is no
-- id, and a counter must not stop the deletion of an unused area.
CREATE TABLE numbering_counter (
    scheme_id TEXT NOT NULL REFERENCES numbering_scheme (id) ON DELETE RESTRICT,
    period_key TEXT NOT NULL,
    scope_key TEXT NOT NULL,
    next_value INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    PRIMARY KEY (scheme_id, period_key, scope_key),
    CONSTRAINT ck_numbering_counter_period_key CHECK (
        period_key = ''
        OR period_key GLOB '[0-9][0-9][0-9][0-9]'
        OR period_key GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
    ),
    CONSTRAINT ck_numbering_counter_next_value CHECK (next_value >= 1)
) STRICT;

-- The default matter scheme (FR-32). The invoice scheme comes with invoices (#94).
INSERT INTO numbering_scheme (
    id, target, pattern, reset, scope, active, created_at, updated_at, created_by, updated_by
)
VALUES (
    '0190a5c0-0000-7000-8000-000000000002',
    'matter',
    '{YYYY}-{SEQ:4}',
    'yearly',
    'global',
    1,
    '2026-01-01T00:00:00.000Z',
    '2026-01-01T00:00:00.000Z',
    '0190a5c0-0000-7000-8000-000000000001',
    '0190a5c0-0000-7000-8000-000000000001'
);
