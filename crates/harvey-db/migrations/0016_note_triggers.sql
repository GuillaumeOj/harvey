-- The triggers of `note` (#77): the list of `type_id` (the referencing-column template of docs/schema.md), and the
-- client of a note that names a matter too. The client of a matter never changes (#70), so `matter` needs none.

CREATE TRIGGER trg_note_type_id_list_insert BEFORE INSERT ON note
WHEN NEW.type_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.type_id) IS NOT 'note_type'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_note_type_id_list_update BEFORE UPDATE OF type_id ON note
WHEN NEW.type_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.type_id) IS NOT 'note_type'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_note_matter_client_insert BEFORE INSERT ON note
WHEN
    NEW.client_id IS NOT NULL
    AND NEW.matter_id IS NOT NULL
    AND (SELECT client_id FROM matter WHERE id = NEW.matter_id) IS NOT NEW.client_id
BEGIN
    SELECT RAISE(ABORT, 'note.matter_client_mismatch');
END;

CREATE TRIGGER trg_note_matter_client_update BEFORE UPDATE OF client_id, matter_id ON note
WHEN
    NEW.client_id IS NOT NULL
    AND NEW.matter_id IS NOT NULL
    AND (SELECT client_id FROM matter WHERE id = NEW.matter_id) IS NOT NEW.client_id
BEGIN
    SELECT RAISE(ABORT, 'note.matter_client_mismatch');
END;
