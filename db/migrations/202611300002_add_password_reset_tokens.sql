-- migrate:up
ALTER TABLE users ADD COLUMN password_reset_token_hash text,
    ADD COLUMN password_reset_expires_at timestamptz;

CREATE UNIQUE INDEX users_password_reset_token_hash_idx
    ON users (password_reset_token_hash) WHERE password_reset_token_hash IS NOT NULL;

-- migrate:down
DROP INDEX users_password_reset_token_hash_idx;
ALTER TABLE users DROP COLUMN password_reset_token_hash, DROP COLUMN password_reset_expires_at;
