-- migrate:up
CREATE TABLE site_invitations (
    site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    email text NOT NULL,
    token_hash text PRIMARY KEY,
    expires_at timestamptz NOT NULL,
    accepted_at timestamptz,
    superseded_at timestamptz
);

CREATE UNIQUE INDEX site_invitations_pending_idx ON site_invitations (site_id, email)
    WHERE accepted_at IS NULL AND superseded_at IS NULL;

-- migrate:down
DROP TABLE site_invitations;
