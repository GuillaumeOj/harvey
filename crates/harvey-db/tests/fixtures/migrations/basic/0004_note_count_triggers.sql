-- A trigger body is a BEGIN … END block: allowed by the content rules.
CREATE TRIGGER note_count_insert AFTER INSERT ON note
BEGIN
    UPDATE matter SET note_count = note_count + 1 WHERE id = new.matter_id;
END;

CREATE TRIGGER note_count_delete AFTER DELETE ON note
BEGIN
    UPDATE matter SET note_count = note_count - 1 WHERE id = old.matter_id;
END;
