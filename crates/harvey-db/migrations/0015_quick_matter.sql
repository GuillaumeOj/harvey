-- The pinned and the recent matters (#74). Neither table holds an archived matter: the service refuses one and the
-- archive of a matter deletes both rows, in `harvey_core`. No unique index on `position`: it would refuse a renumbering
-- halfway.

CREATE TABLE pinned_matter (
    matter_id TEXT NOT NULL PRIMARY KEY REFERENCES matter (id) ON DELETE RESTRICT,
    position INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id),
    CONSTRAINT ck_pinned_matter_position CHECK (position >= 0)
) STRICT;

CREATE TABLE recent_matter (
    matter_id TEXT NOT NULL PRIMARY KEY REFERENCES matter (id) ON DELETE RESTRICT,
    last_used_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES user (id),
    updated_by TEXT NOT NULL REFERENCES user (id)
) STRICT;

CREATE INDEX ix_recent_matter_last_used_at ON recent_matter (last_used_at DESC);
