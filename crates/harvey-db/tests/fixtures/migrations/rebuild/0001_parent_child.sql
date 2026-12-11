CREATE TABLE parent (id INTEGER PRIMARY KEY);

CREATE TABLE child (
    id INTEGER PRIMARY KEY,
    parent_id INTEGER NOT NULL REFERENCES parent (id)
);

INSERT INTO parent (id) VALUES (1), (2);
INSERT INTO child (id, parent_id) VALUES (10, 1), (11, 2);
