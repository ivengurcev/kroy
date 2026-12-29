-- migrate:up
ALTER TABLE site_memberships
    ADD COLUMN customer_link_id uuid,
    ADD COLUMN customer_link_hostname text,
    ADD COLUMN customer_link_email text,
    ADD COLUMN customer_link_hash text,
    ADD COLUMN customer_link_encrypted text,
    ADD COLUMN customer_link_revoked_at timestamptz,
    ADD CONSTRAINT site_memberships_customer_link_check CHECK (
        (num_nonnulls(customer_link_id, customer_link_hostname, customer_link_email) = 0
            AND num_nonnulls(customer_link_hash, customer_link_encrypted, customer_link_revoked_at) = 0)
        OR
        (num_nonnulls(customer_link_id, customer_link_hostname, customer_link_email) = 3
            AND ((customer_link_revoked_at IS NULL AND num_nonnulls(customer_link_hash, customer_link_encrypted) = 2)
                OR (customer_link_revoked_at IS NOT NULL AND num_nonnulls(customer_link_hash, customer_link_encrypted) = 0)))
    );

CREATE UNIQUE INDEX site_memberships_customer_link_hash_idx
    ON site_memberships (customer_link_hash) WHERE customer_link_hash IS NOT NULL;

CREATE INDEX orders_customer_candidates_idx ON orders (site_id, candidate_user_id)
    WHERE payment_status = 'paid' AND user_id IS NULL AND candidate_user_id IS NOT NULL;

-- migrate:down
LOCK TABLE site_memberships IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM site_memberships WHERE customer_link_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Cannot roll back while customer links have been issued';
    END IF;
END;
$$;

DROP INDEX orders_customer_candidates_idx;
DROP INDEX site_memberships_customer_link_hash_idx;
ALTER TABLE site_memberships
    DROP CONSTRAINT site_memberships_customer_link_check,
    DROP COLUMN customer_link_revoked_at,
    DROP COLUMN customer_link_encrypted,
    DROP COLUMN customer_link_hash,
    DROP COLUMN customer_link_email,
    DROP COLUMN customer_link_hostname,
    DROP COLUMN customer_link_id;
