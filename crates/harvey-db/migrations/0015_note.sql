-- Notes (#77): the interaction log of a client, a matter or both. The rules live in `harvey_core`; the CHECKs below
-- mirror them and are a safety net. That a matter belongs to the client of its note takes a trigger (0016).

CREATE TABLE note (
    id TEXT NOT NULL PRIMARY KEY,
    client_id TEXT NULL REFERENCES client (id) ON DELETE RESTRICT,
    matter_id TEXT NULL REFERENCES matter (id) ON DELETE RESTRICT,
    type_id TEXT NOT NULL REFERENCES ref_value (id) ON DELETE RESTRICT,
    occurred_at TEXT NOT NULL,
    duration_s INTEGER NULL,
    title TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    -- Last: SQLite reads a row from its start, so a list does not go through the long bodies to reach a date.
    body_text TEXT NULL,
    body_json TEXT NULL,
    CONSTRAINT ck_note_owner CHECK (client_id IS NOT NULL OR matter_id IS NOT NULL),
    CONSTRAINT ck_note_duration_s CHECK (duration_s >= 0),
    CONSTRAINT ck_note_title CHECK (LENGTH(title) <= 200),
    CONSTRAINT ck_note_body_json CHECK (JSON_VALID(body_json))
) STRICT;

-- The order of the list, under each owner.
CREATE INDEX ix_note_matter_id_occurred_at_id ON note (matter_id, occurred_at DESC, id DESC);
CREATE INDEX ix_note_client_id_occurred_at_id ON note (client_id, occurred_at DESC, id DESC);
CREATE INDEX ix_note_type_id ON note (type_id);
