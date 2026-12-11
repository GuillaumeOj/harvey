-- Accepted while foreign_keys is OFF; PRAGMA foreign_key_check must catch it.
INSERT INTO child (id, parent_id) VALUES (1, 42);
