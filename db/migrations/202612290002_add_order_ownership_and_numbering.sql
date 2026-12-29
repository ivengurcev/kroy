-- migrate:up
ALTER TABLE sites ADD COLUMN last_order_number bigint NOT NULL DEFAULT 100000;

ALTER TABLE orders
    ADD COLUMN user_id uuid REFERENCES users(id),
    ADD COLUMN candidate_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN checkout_email text,
    ADD COLUMN checkout_phone text,
    ADD COLUMN order_number bigint;

WITH numbered AS (
    SELECT id, 100000 + row_number() OVER (PARTITION BY site_id ORDER BY created_at, id) AS order_number
    FROM orders
)
UPDATE orders SET order_number = numbered.order_number FROM numbered WHERE orders.id = numbered.id;

UPDATE sites SET last_order_number = numbered.last_order_number
FROM (SELECT site_id, max(order_number) AS last_order_number FROM orders GROUP BY site_id) AS numbered
WHERE sites.id = numbered.site_id;

ALTER TABLE orders
    ALTER COLUMN order_number SET NOT NULL,
    ADD CONSTRAINT orders_site_id_order_number_key UNIQUE (site_id, order_number);

CREATE FUNCTION assign_order_number() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE sites SET last_order_number = last_order_number + 1 WHERE id = NEW.site_id
        RETURNING last_order_number INTO NEW.order_number;
    ELSIF NEW.order_number IS DISTINCT FROM OLD.order_number OR NEW.site_id IS DISTINCT FROM OLD.site_id THEN
        RAISE EXCEPTION 'Order number and site are immutable';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER orders_number
BEFORE INSERT OR UPDATE OF order_number, site_id ON orders
FOR EACH ROW EXECUTE FUNCTION assign_order_number();

-- migrate:down
LOCK TABLE orders IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM orders WHERE user_id IS NOT NULL OR candidate_user_id IS NOT NULL
        OR checkout_email IS NOT NULL OR checkout_phone IS NOT NULL) THEN
        RAISE EXCEPTION 'Cannot roll back while checkout contacts or order ownership are in use';
    END IF;
END;
$$;

DROP TRIGGER orders_number ON orders;
DROP FUNCTION assign_order_number();

ALTER TABLE orders
    DROP COLUMN order_number,
    DROP COLUMN checkout_phone,
    DROP COLUMN checkout_email,
    DROP COLUMN candidate_user_id,
    DROP COLUMN user_id;

ALTER TABLE sites DROP COLUMN last_order_number;
