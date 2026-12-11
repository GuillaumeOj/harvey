-- The table rebuild of https://sqlite.org/lang_altertable.html#otheralter: DROP TABLE parent fails while
-- foreign_keys is ON (its implicit DELETE violates child's constraint).
CREATE TABLE parent_new (
    id INTEGER PRIMARY KEY,
    label TEXT NOT NULL DEFAULT ''
);
INSERT INTO parent_new (id) SELECT id FROM parent;
DROP TABLE parent;
ALTER TABLE parent_new RENAME TO parent;
