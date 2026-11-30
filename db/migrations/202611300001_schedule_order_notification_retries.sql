-- migrate:up
ALTER TABLE order_notifications ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX order_notifications_pending_idx
    ON order_notifications (next_attempt_at, created_at, id)
    WHERE sent_at IS NULL AND payload->>'to' IS NOT NULL;

-- migrate:down
DROP INDEX order_notifications_pending_idx;
ALTER TABLE order_notifications DROP COLUMN next_attempt_at;
