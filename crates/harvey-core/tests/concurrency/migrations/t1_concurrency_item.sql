CREATE TABLE concurrency_item (
    id TEXT NOT NULL PRIMARY KEY,
    writer TEXT NOT NULL,
    seq INTEGER NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    CONSTRAINT uq_concurrency_item_writer_seq UNIQUE (writer, seq)
) STRICT;
