-- `person_company.role_id` takes a value of the `affiliation_role` list (the referencing-column template of
-- docs/schema.md). Triggers have their own file: sqlfluff cannot parse them.

CREATE TRIGGER trg_person_company_role_id_list_insert BEFORE INSERT ON person_company
WHEN NEW.role_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.role_id) IS NOT 'affiliation_role'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;

CREATE TRIGGER trg_person_company_role_id_list_update BEFORE UPDATE OF role_id ON person_company
WHEN NEW.role_id IS NOT NULL AND (SELECT list FROM ref_value WHERE id = NEW.role_id) IS NOT 'affiliation_role'
BEGIN
    SELECT RAISE(ABORT, 'ref.wrong_list');
END;
