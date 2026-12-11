ALTER TABLE matter ADD COLUMN note_count INTEGER NOT NULL DEFAULT 0;

UPDATE matter SET note_count = (
    SELECT count(*) FROM note WHERE note.matter_id = matter.id
);
