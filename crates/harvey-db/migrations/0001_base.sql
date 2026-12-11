CREATE TABLE user (
    id TEXT NOT NULL PRIMARY KEY,
    display_name TEXT NOT NULL,
    email TEXT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_user_is_active CHECK (is_active IN (0, 1))
) STRICT;

INSERT INTO user (id, display_name, email, is_active, created_at, updated_at, created_by, updated_by)
VALUES (
    '0190a5c0-0000-7000-8000-000000000001',
    'Utilisateur',
    NULL,
    1,
    '2026-01-01T00:00:00.000Z',
    '2026-01-01T00:00:00.000Z',
    '0190a5c0-0000-7000-8000-000000000001',
    '0190a5c0-0000-7000-8000-000000000001'
);

CREATE TABLE settings (
    key TEXT NOT NULL PRIMARY KEY,
    value_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_settings_value_json CHECK (JSON_VALID(value_json))
) STRICT;

CREATE TABLE change_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    action TEXT NOT NULL,
    source TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES user (id),
    at TEXT NOT NULL,
    before_json TEXT NULL,
    after_json TEXT NULL,
    CONSTRAINT ck_change_log_source CHECK (source IN ('app', 'mcp', 'widget')),
    CONSTRAINT ck_change_log_before_json CHECK (before_json IS NULL OR JSON_VALID(before_json)),
    CONSTRAINT ck_change_log_after_json CHECK (after_json IS NULL OR JSON_VALID(after_json))
) STRICT;

CREATE INDEX ix_change_log_entity_entity_id_id ON change_log (entity, entity_id, id);
CREATE INDEX ix_change_log_at ON change_log (at);
CREATE INDEX ix_change_log_source_id ON change_log (source, id);

CREATE TABLE maintenance (
    id INTEGER NOT NULL PRIMARY KEY,
    state TEXT NOT NULL,
    started_at TEXT NULL,
    generation INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    CONSTRAINT ck_maintenance_id CHECK (id = 1),
    CONSTRAINT ck_maintenance_state CHECK (state IN ('idle', 'migrating', 'restoring'))
) STRICT;

INSERT INTO maintenance (id, state, started_at, generation, updated_at)
VALUES (1, 'idle', NULL, 0, '2026-01-01T00:00:00.000Z');
