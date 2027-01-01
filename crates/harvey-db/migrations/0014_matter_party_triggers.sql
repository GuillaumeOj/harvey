-- `matter_party.role_id` takes a value of the `party_role` list (the referencing-column template of docs/schema.md).
-- Triggers have their own file: sqlfluff cannot parse them.

CREATE TRIGGER trg_matter_party_role_id_list_insert BEFORE INSERT ON matter_party
WHEN NEW.role_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.role_id) IS NOT 'party_role'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_matter_party_role_id_list_update BEFORE UPDATE OF role_id ON matter_party
WHEN NEW.role_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.role_id) IS NOT 'party_role'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;
