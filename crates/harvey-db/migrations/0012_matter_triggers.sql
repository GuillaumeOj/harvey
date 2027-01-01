-- The reference-list triggers of the `matter` columns (#70): the referencing-column template of docs/schema.md.

CREATE TRIGGER trg_matter_practice_area_id_list_insert BEFORE INSERT ON matter
WHEN NEW.practice_area_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.practice_area_id) IS NOT 'practice_area'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_matter_practice_area_id_list_update BEFORE UPDATE OF practice_area_id ON matter
WHEN NEW.practice_area_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.practice_area_id) IS NOT 'practice_area'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_matter_status_id_list_insert BEFORE INSERT ON matter
WHEN NEW.status_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.status_id) IS NOT 'matter_status'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_matter_status_id_list_update BEFORE UPDATE OF status_id ON matter
WHEN NEW.status_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.status_id) IS NOT 'matter_status'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;
