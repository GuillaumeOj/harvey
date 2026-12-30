-- The reference-list triggers of the `client` columns (#57): the referencing-column template of docs/schema.md.

CREATE TRIGGER trg_client_prospect_status_id_list_insert BEFORE INSERT ON client
WHEN NEW.prospect_status_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.prospect_status_id) IS NOT 'prospect_status'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_client_prospect_status_id_list_update BEFORE UPDATE OF prospect_status_id ON client
WHEN NEW.prospect_status_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.prospect_status_id) IS NOT 'prospect_status'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_client_client_status_id_list_insert BEFORE INSERT ON client
WHEN NEW.client_status_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.client_status_id) IS NOT 'client_status'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_client_client_status_id_list_update BEFORE UPDATE OF client_status_id ON client
WHEN NEW.client_status_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.client_status_id) IS NOT 'client_status'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_client_source_id_list_insert BEFORE INSERT ON client
WHEN NEW.source_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.source_id) IS NOT 'prospect_source'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_client_source_id_list_update BEFORE UPDATE OF source_id ON client
WHEN NEW.source_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.source_id) IS NOT 'prospect_source'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_client_expected_area_id_list_insert BEFORE INSERT ON client
WHEN NEW.expected_area_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.expected_area_id) IS NOT 'practice_area'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_client_expected_area_id_list_update BEFORE UPDATE OF expected_area_id ON client
WHEN NEW.expected_area_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.expected_area_id) IS NOT 'practice_area'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;
