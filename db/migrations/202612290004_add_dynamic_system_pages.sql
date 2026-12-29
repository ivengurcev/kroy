-- migrate:up
ALTER TABLE pages ADD COLUMN render_mode text NOT NULL DEFAULT 'static',
    ADD COLUMN system_key text,
    ADD CONSTRAINT pages_render_mode_check CHECK (render_mode IN ('static', 'dynamic')),
    ADD CONSTRAINT pages_system_key_check CHECK (system_key IS NULL OR (
        system_key = 'my-orders' AND path = '/my-orders' AND render_mode = 'dynamic'
        AND page_type = 'standard' AND deleted_at IS NULL AND NOT is_legal_document
    )),
    ADD CONSTRAINT pages_customer_orders_part_check CHECK (
        jsonb_array_length(jsonb_path_query_array(content, '$[*] ? (@.part == "@kroy/customer-orders")')) =
        CASE WHEN system_key = 'my-orders' THEN 1 ELSE 0 END
    );

CREATE UNIQUE INDEX pages_site_system_key_idx ON pages (site_id, system_key) WHERE system_key IS NOT NULL;
CREATE INDEX orders_customer_owned_idx ON orders (site_id, user_id, paid_at DESC, id DESC)
    WHERE payment_status = 'paid' AND user_id IS NOT NULL;

CREATE FUNCTION ensure_my_orders_page(target_site uuid) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE page_id uuid;
BEGIN
    PERFORM id FROM sites WHERE id = target_site FOR UPDATE;
    SELECT id INTO page_id FROM pages WHERE site_id = target_site AND system_key = 'my-orders';
    IF page_id IS NOT NULL THEN
        RETURN page_id;
    END IF;
    IF EXISTS (SELECT 1 FROM pages WHERE site_id = target_site
        AND (path = '/my-orders' OR (deleted_at IS NULL AND path ~ '^/:[A-Za-z][A-Za-z0-9_]*$')))
        OR EXISTS (SELECT 1 FROM redirects WHERE site_id = target_site AND from_path = '/my-orders') THEN
        RETURN NULL;
    END IF;
    INSERT INTO pages (site_id, path, title, render_mode, system_key, content)
    VALUES (target_site, '/my-orders', 'Мои заказы', 'dynamic', 'my-orders',
        '[{"part":"@kroy/customer-orders","props":{},"view":{"name":"@kroy/customer-orders","props":{}}}]'::jsonb)
    RETURNING id INTO page_id;
    RETURN page_id;
END;
$$;

SELECT ensure_my_orders_page(site_id) FROM site_payment_integrations WHERE provider = 'prodamus' AND is_active;

-- migrate:down
LOCK TABLE pages IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pages WHERE system_key IS NOT NULL OR render_mode = 'dynamic') THEN
        RAISE EXCEPTION 'Cannot roll back while dynamic or system pages are in use';
    END IF;
END;
$$;
DROP FUNCTION ensure_my_orders_page(uuid);
DROP INDEX orders_customer_owned_idx;
DROP INDEX pages_site_system_key_idx;
ALTER TABLE pages DROP CONSTRAINT pages_customer_orders_part_check, DROP CONSTRAINT pages_system_key_check,
    DROP CONSTRAINT pages_render_mode_check, DROP COLUMN system_key, DROP COLUMN render_mode;
