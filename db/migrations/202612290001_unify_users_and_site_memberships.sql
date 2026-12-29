-- migrate:up
ALTER TABLE users
    ADD COLUMN phone text,
    ALTER COLUMN password_hash DROP NOT NULL;

ALTER TYPE site_role ADD VALUE 'customer';

-- migrate:down
LOCK TABLE users, site_memberships IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM users WHERE phone IS NOT NULL OR password_hash IS NULL)
        OR EXISTS (SELECT 1 FROM site_memberships WHERE role = 'customer') THEN
        RAISE EXCEPTION 'Cannot roll back while phone, passwordless users, or customer memberships are in use';
    END IF;
END;
$$;

ALTER TABLE users
    DROP COLUMN phone,
    ALTER COLUMN password_hash SET NOT NULL;

ALTER TYPE site_role RENAME TO site_role_with_customer;
CREATE TYPE site_role AS ENUM ('admin');
ALTER TABLE site_memberships ALTER COLUMN role TYPE site_role USING role::text::site_role;
DROP TYPE site_role_with_customer;
