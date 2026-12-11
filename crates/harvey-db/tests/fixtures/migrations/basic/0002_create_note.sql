CREATE TABLE note (
    id INTEGER PRIMARY KEY,
    matter_id INTEGER NOT NULL REFERENCES matter (id),
    body TEXT NOT NULL
);

CREATE INDEX note_matter ON note (matter_id);
