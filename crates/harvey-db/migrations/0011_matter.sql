-- Matters (#70). The rules live in `harvey_core`; the CHECKs below mirror them and are a safety net. `search_title` is
-- the folded title, a line feed and the folded reference, written by the service. No CHECK ties `closed_at` to the
-- status: a CHECK cannot read a semantic.

CREATE TABLE matter (
    id TEXT NOT NULL PRIMARY KEY,
    reference TEXT NOT NULL,
    client_id TEXT NOT NULL REFERENCES client (id) ON DELETE RESTRICT,
    title TEXT NOT NULL,
    search_title TEXT NOT NULL,
    practice_area_id TEXT NULL REFERENCES ref_value (id) ON DELETE RESTRICT,
    status_id TEXT NOT NULL REFERENCES ref_value (id) ON DELETE RESTRICT,
    opened_date TEXT NOT NULL,
    closed_at TEXT NULL,
    summary_json TEXT NULL,
    summary_text TEXT NULL,
    mcp_excluded INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_matter_reference CHECK (LENGTH(reference) BETWEEN 1 AND 200),
    CONSTRAINT ck_matter_title CHECK (LENGTH(title) BETWEEN 1 AND 200),
    CONSTRAINT ck_matter_opened_date CHECK (opened_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    CONSTRAINT ck_matter_summary_json CHECK (JSON_VALID(summary_json)),
    CONSTRAINT ck_matter_mcp_excluded CHECK (mcp_excluded IN (0, 1))
) STRICT;

-- One matter per reference, archived ones included; also what the number generator looks up.
CREATE UNIQUE INDEX ux_matter_reference ON matter (reference);
CREATE INDEX ix_matter_client_id ON matter (client_id);
CREATE INDEX ix_matter_status_id ON matter (status_id);
CREATE INDEX ix_matter_archived_at ON matter (archived_at)
WHERE archived_at IS NOT NULL;
