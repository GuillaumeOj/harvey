ALTER TABLE concurrency_item ADD COLUMN note TEXT NULL;

CREATE INDEX ix_concurrency_item_created_at ON concurrency_item (created_at);
