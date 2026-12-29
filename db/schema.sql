\restrict dbmate

-- Dumped from database version 17.12 (Ubuntu 17.12-1.pgdg24.04+1)
-- Dumped by pg_dump version 17.12 (Ubuntu 17.12-1.pgdg24.04+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: site_role; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.site_role AS ENUM (
    'admin',
    'customer'
);


--
-- Name: assign_order_number(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.assign_order_number() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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


--
-- Name: ensure_my_orders_page(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ensure_my_orders_page(target_site uuid) RETURNS uuid
    LANGUAGE plpgsql
    AS $_$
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
$_$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: document_media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.document_media (
    id uuid NOT NULL,
    site_id uuid NOT NULL,
    filename text NOT NULL,
    original_name text NOT NULL,
    mime_type text NOT NULL,
    size bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT document_media_mime_type_check CHECK ((mime_type = ANY (ARRAY['application/pdf'::text, 'application/msword'::text, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'::text]))),
    CONSTRAINT document_media_original_name_check CHECK (((octet_length(original_name) >= 1) AND (octet_length(original_name) <= 255))),
    CONSTRAINT document_media_size_check CHECK (((size > 0) AND (size <= 10485760)))
);


--
-- Name: domains; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.domains (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    hostname text NOT NULL,
    CONSTRAINT domains_hostname_check CHECK ((hostname = lower(hostname))),
    CONSTRAINT domains_hostname_check1 CHECK (((hostname = btrim(hostname)) AND (hostname <> ''::text))),
    CONSTRAINT domains_hostname_check2 CHECK ((hostname !~~ '%://%'::text)),
    CONSTRAINT domains_hostname_check3 CHECK ((hostname !~~ '%:%'::text)),
    CONSTRAINT domains_hostname_check4 CHECK (("right"(hostname, 1) <> '.'::text))
);


--
-- Name: material_sections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.material_sections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    CONSTRAINT material_sections_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 200))),
    CONSTRAINT material_sections_slug_check CHECK ((slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'::text))
);


--
-- Name: materials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.materials (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    section_id uuid NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    summary text DEFAULT ''::text NOT NULL,
    content jsonb,
    cover_media_id uuid,
    status text DEFAULT 'draft'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT materials_check CHECK (((status <> 'published'::text) OR (published_at IS NOT NULL))),
    CONSTRAINT materials_content_check CHECK (((content IS NULL) OR (jsonb_typeof(content) = 'object'::text))),
    CONSTRAINT materials_slug_check CHECK ((slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'::text)),
    CONSTRAINT materials_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text])))
);


--
-- Name: media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media (
    id uuid NOT NULL,
    site_id uuid NOT NULL,
    filename text NOT NULL,
    mime_type text NOT NULL,
    size bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT media_mime_type_check CHECK ((mime_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text, 'image/svg+xml'::text]))),
    CONSTRAINT media_size_check CHECK (((size > 0) AND (size <= 10485760)))
);


--
-- Name: order_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    product_id uuid,
    name text NOT NULL,
    type text NOT NULL,
    unit_price numeric(12,2) NOT NULL,
    quantity integer NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    CONSTRAINT order_items_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT order_items_type_check CHECK ((type = ANY (ARRAY['service'::text, 'goods'::text]))),
    CONSTRAINT order_items_unit_price_check CHECK ((unit_price > (0)::numeric))
);


--
-- Name: order_notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    event text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_notifications_event_check CHECK ((event = ANY (ARRAY['order.paid'::text, 'order.customer.paid'::text])))
);


--
-- Name: orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    public_token text NOT NULL,
    items_total numeric(12,2) NOT NULL,
    currency text DEFAULT 'RUB'::text NOT NULL,
    payment_status text DEFAULT 'pending'::text NOT NULL,
    fulfillment_status text DEFAULT 'pending'::text NOT NULL,
    customer_phone text,
    customer_email text,
    customer_extra text,
    is_test boolean DEFAULT false NOT NULL,
    site_origin text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    paid_at timestamp with time zone,
    completed_at timestamp with time zone,
    user_id uuid,
    candidate_user_id uuid,
    checkout_email text,
    checkout_phone text,
    order_number bigint NOT NULL,
    CONSTRAINT orders_check CHECK (((payment_status = 'paid'::text) = (paid_at IS NOT NULL))),
    CONSTRAINT orders_check1 CHECK (((fulfillment_status = 'completed'::text) = (completed_at IS NOT NULL))),
    CONSTRAINT orders_check2 CHECK (((fulfillment_status <> 'completed'::text) OR (payment_status = 'paid'::text))),
    CONSTRAINT orders_currency_check CHECK ((currency = 'RUB'::text)),
    CONSTRAINT orders_fulfillment_status_check CHECK ((fulfillment_status = ANY (ARRAY['pending'::text, 'completed'::text]))),
    CONSTRAINT orders_items_total_check CHECK ((items_total > (0)::numeric)),
    CONSTRAINT orders_payment_status_check CHECK ((payment_status = ANY (ARRAY['pending'::text, 'paid'::text])))
);


--
-- Name: page_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.page_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    name text NOT NULL,
    content jsonb DEFAULT '[]'::jsonb NOT NULL,
    slot_index integer NOT NULL,
    is_main boolean DEFAULT false NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT page_templates_check CHECK (((slot_index >= 0) AND (slot_index <= jsonb_array_length(content)))),
    CONSTRAINT page_templates_content_check CHECK ((jsonb_typeof(content) = 'array'::text)),
    CONSTRAINT page_templates_name_check CHECK (((name = btrim(name)) AND ((char_length(name) >= 1) AND (char_length(name) <= 100)))),
    CONSTRAINT page_templates_version_check CHECK ((version >= 1))
);


--
-- Name: pages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    path text NOT NULL,
    title text NOT NULL,
    content jsonb DEFAULT '[]'::jsonb NOT NULL,
    deleted_at timestamp with time zone,
    page_type text DEFAULT 'standard'::text NOT NULL,
    data_source text,
    detail_parent_id uuid,
    route_param text,
    material_section_id uuid,
    seo jsonb DEFAULT '{}'::jsonb NOT NULL,
    appearance jsonb DEFAULT '{}'::jsonb NOT NULL,
    template_mode text DEFAULT 'inherit'::text NOT NULL,
    template_id uuid,
    is_legal_document boolean DEFAULT false NOT NULL,
    render_mode text DEFAULT 'static'::text NOT NULL,
    system_key text,
    CONSTRAINT pages_appearance_check CHECK ((jsonb_typeof(appearance) = 'object'::text)),
    CONSTRAINT pages_content_check CHECK ((jsonb_typeof(content) = 'array'::text)),
    CONSTRAINT pages_customer_orders_part_check CHECK ((jsonb_array_length(jsonb_path_query_array(content, '$[*]?(@."part" == "@kroy/customer-orders")'::jsonpath)) =
CASE
    WHEN (system_key = 'my-orders'::text) THEN 1
    ELSE 0
END)),
    CONSTRAINT pages_legal_document_type_check CHECK (((NOT is_legal_document) OR (page_type = 'standard'::text))),
    CONSTRAINT pages_page_type_check CHECK ((page_type = ANY (ARRAY['standard'::text, 'list'::text, 'detail'::text]))),
    CONSTRAINT pages_render_mode_check CHECK ((render_mode = ANY (ARRAY['static'::text, 'dynamic'::text]))),
    CONSTRAINT pages_seo_check CHECK ((jsonb_typeof(seo) = 'object'::text)),
    CONSTRAINT pages_system_key_check CHECK (((system_key IS NULL) OR ((system_key = 'my-orders'::text) AND (path = '/my-orders'::text) AND (render_mode = 'dynamic'::text) AND (page_type = 'standard'::text) AND (deleted_at IS NULL) AND (NOT is_legal_document)))),
    CONSTRAINT pages_template_mode_check CHECK ((((template_mode = ANY (ARRAY['inherit'::text, 'none'::text])) AND (template_id IS NULL)) OR ((template_mode = 'template'::text) AND (template_id IS NOT NULL)))),
    CONSTRAINT pages_type_fields_check CHECK ((((page_type = 'standard'::text) AND (data_source IS NULL) AND (material_section_id IS NULL) AND (detail_parent_id IS NULL) AND (route_param IS NULL)) OR ((page_type = 'list'::text) AND (data_source = ANY (ARRAY['materials'::text, 'products'::text, 'reviews'::text])) AND (((data_source = 'materials'::text) AND (material_section_id IS NOT NULL)) OR ((data_source = ANY (ARRAY['products'::text, 'reviews'::text])) AND (material_section_id IS NULL))) AND (detail_parent_id IS NULL) AND (route_param IS NULL)) OR ((page_type = 'detail'::text) AND (data_source IS NULL) AND (material_section_id IS NULL) AND (detail_parent_id IS NOT NULL) AND (route_param ~ '^[A-Za-z][A-Za-z0-9_]*$'::text))))
);


--
-- Name: payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    order_id uuid NOT NULL,
    provider text NOT NULL,
    merchant_domain text NOT NULL,
    external_id text,
    status text DEFAULT 'pending'::text NOT NULL,
    provider_status text,
    amount numeric(12,2) NOT NULL,
    currency text NOT NULL,
    is_test boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    confirmed_at timestamp with time zone,
    CONSTRAINT payments_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT payments_check CHECK (((status = 'succeeded'::text) = (confirmed_at IS NOT NULL))),
    CONSTRAINT payments_currency_check CHECK ((currency = 'RUB'::text)),
    CONSTRAINT payments_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'succeeded'::text, 'failed'::text])))
);


--
-- Name: product_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    name text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);


--
-- Name: products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    category_id uuid,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    media_id uuid,
    price numeric(12,2) DEFAULT 0 NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'published'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    type text DEFAULT 'service'::text NOT NULL,
    CONSTRAINT products_status_check CHECK ((status = ANY (ARRAY['published'::text, 'hidden'::text]))),
    CONSTRAINT products_type_check CHECK ((type = ANY (ARRAY['service'::text, 'goods'::text])))
);


--
-- Name: redirects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.redirects (
    site_id uuid NOT NULL,
    from_path text NOT NULL,
    page_id uuid NOT NULL
);


--
-- Name: reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    author_name text NOT NULL,
    author_subtitle text,
    text text NOT NULL,
    media_id uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    moderated_at timestamp with time zone,
    review_date date DEFAULT CURRENT_DATE NOT NULL,
    CONSTRAINT reviews_author_name_check CHECK (((char_length(author_name) >= 1) AND (char_length(author_name) <= 200))),
    CONSTRAINT reviews_author_subtitle_check CHECK (((author_subtitle IS NULL) OR ((char_length(author_subtitle) >= 1) AND (char_length(author_subtitle) <= 300)))),
    CONSTRAINT reviews_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'published'::text, 'rejected'::text]))),
    CONSTRAINT reviews_text_check CHECK (((char_length(text) >= 1) AND (char_length(text) <= 5000)))
);


--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    version character varying NOT NULL
);


--
-- Name: site_invitations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_invitations (
    site_id uuid NOT NULL,
    email text NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    accepted_at timestamp with time zone,
    superseded_at timestamp with time zone
);


--
-- Name: site_memberships; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_memberships (
    site_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role public.site_role NOT NULL,
    customer_link_id uuid,
    customer_link_hostname text,
    customer_link_email text,
    customer_link_hash text,
    customer_link_encrypted text,
    customer_link_revoked_at timestamp with time zone,
    CONSTRAINT site_memberships_customer_link_check CHECK ((((num_nonnulls(customer_link_id, customer_link_hostname, customer_link_email) = 0) AND (num_nonnulls(customer_link_hash, customer_link_encrypted, customer_link_revoked_at) = 0)) OR ((num_nonnulls(customer_link_id, customer_link_hostname, customer_link_email) = 3) AND (((customer_link_revoked_at IS NULL) AND (num_nonnulls(customer_link_hash, customer_link_encrypted) = 2)) OR ((customer_link_revoked_at IS NOT NULL) AND (num_nonnulls(customer_link_hash, customer_link_encrypted) = 0))))))
);


--
-- Name: site_payment_integrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_payment_integrations (
    site_id uuid NOT NULL,
    provider text NOT NULL,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_active boolean DEFAULT false NOT NULL
);


--
-- Name: sites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    theme_id text DEFAULT 'calm'::text NOT NULL,
    theme_mode text DEFAULT 'light'::text NOT NULL,
    theme_overrides jsonb DEFAULT '{}'::jsonb NOT NULL,
    contact_settings jsonb DEFAULT '{"hours": "", "phone": "", "address": "", "socials": [], "latitude": null, "longitude": null}'::jsonb NOT NULL,
    order_notification_email text,
    seo jsonb DEFAULT '{}'::jsonb NOT NULL,
    separator_media_id uuid,
    footer_settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    footer_version integer DEFAULT 1 NOT NULL,
    default_template_id uuid,
    last_order_number bigint DEFAULT 100000 NOT NULL,
    CONSTRAINT sites_contact_settings_check CHECK ((jsonb_typeof(contact_settings) = 'object'::text)),
    CONSTRAINT sites_footer_settings_check CHECK ((jsonb_typeof(footer_settings) = 'object'::text)),
    CONSTRAINT sites_footer_version_check CHECK ((footer_version >= 1)),
    CONSTRAINT sites_seo_check CHECK ((jsonb_typeof(seo) = 'object'::text)),
    CONSTRAINT sites_theme_mode_check CHECK ((theme_mode = ANY (ARRAY['light'::text, 'dark'::text, 'system'::text]))),
    CONSTRAINT sites_theme_overrides_check CHECK ((jsonb_typeof(theme_overrides) = 'object'::text))
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    password_hash text,
    is_superadmin boolean DEFAULT false NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    password_reset_token_hash text,
    password_reset_expires_at timestamp with time zone,
    session_version integer DEFAULT 0 NOT NULL,
    phone text,
    CONSTRAINT users_status_check CHECK ((status = ANY (ARRAY['active'::text, 'blocked'::text])))
);


--
-- Name: document_media document_media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_media
    ADD CONSTRAINT document_media_pkey PRIMARY KEY (id);


--
-- Name: document_media document_media_site_id_filename_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_media
    ADD CONSTRAINT document_media_site_id_filename_key UNIQUE (site_id, filename);


--
-- Name: domains domains_hostname_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.domains
    ADD CONSTRAINT domains_hostname_key UNIQUE (hostname);


--
-- Name: domains domains_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.domains
    ADD CONSTRAINT domains_pkey PRIMARY KEY (id);


--
-- Name: material_sections material_sections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.material_sections
    ADD CONSTRAINT material_sections_pkey PRIMARY KEY (id);


--
-- Name: material_sections material_sections_site_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.material_sections
    ADD CONSTRAINT material_sections_site_id_id_key UNIQUE (site_id, id);


--
-- Name: material_sections material_sections_site_id_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.material_sections
    ADD CONSTRAINT material_sections_site_id_slug_key UNIQUE (site_id, slug);


--
-- Name: materials materials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.materials
    ADD CONSTRAINT materials_pkey PRIMARY KEY (id);


--
-- Name: materials materials_site_id_section_id_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.materials
    ADD CONSTRAINT materials_site_id_section_id_slug_key UNIQUE (site_id, section_id, slug);


--
-- Name: media media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_pkey PRIMARY KEY (id);


--
-- Name: media media_site_id_filename_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_site_id_filename_key UNIQUE (site_id, filename);


--
-- Name: order_items order_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_pkey PRIMARY KEY (id);


--
-- Name: order_notifications order_notifications_order_id_event_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_notifications
    ADD CONSTRAINT order_notifications_order_id_event_key UNIQUE (order_id, event);


--
-- Name: order_notifications order_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_notifications
    ADD CONSTRAINT order_notifications_pkey PRIMARY KEY (id);


--
-- Name: orders orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);


--
-- Name: orders orders_public_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_public_token_key UNIQUE (public_token);


--
-- Name: orders orders_site_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_site_id_id_key UNIQUE (site_id, id);


--
-- Name: orders orders_site_id_order_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_site_id_order_number_key UNIQUE (site_id, order_number);


--
-- Name: page_templates page_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.page_templates
    ADD CONSTRAINT page_templates_pkey PRIMARY KEY (id);


--
-- Name: page_templates page_templates_site_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.page_templates
    ADD CONSTRAINT page_templates_site_id_id_key UNIQUE (site_id, id);


--
-- Name: pages pages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pages
    ADD CONSTRAINT pages_pkey PRIMARY KEY (id);


--
-- Name: pages pages_site_id_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pages
    ADD CONSTRAINT pages_site_id_id_unique UNIQUE (site_id, id);


--
-- Name: pages pages_site_id_path_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pages
    ADD CONSTRAINT pages_site_id_path_key UNIQUE (site_id, path);


--
-- Name: payments payments_order_id_provider_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_order_id_provider_key UNIQUE (order_id, provider);


--
-- Name: payments payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);


--
-- Name: payments payments_provider_merchant_domain_external_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_provider_merchant_domain_external_id_key UNIQUE (provider, merchant_domain, external_id);


--
-- Name: product_categories product_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_categories
    ADD CONSTRAINT product_categories_pkey PRIMARY KEY (id);


--
-- Name: product_categories product_categories_site_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_categories
    ADD CONSTRAINT product_categories_site_id_id_key UNIQUE (site_id, id);


--
-- Name: products products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (id);


--
-- Name: redirects redirects_site_id_from_path_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.redirects
    ADD CONSTRAINT redirects_site_id_from_path_key UNIQUE (site_id, from_path);


--
-- Name: reviews reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_pkey PRIMARY KEY (id);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);


--
-- Name: site_invitations site_invitations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_invitations
    ADD CONSTRAINT site_invitations_pkey PRIMARY KEY (token_hash);


--
-- Name: site_memberships site_memberships_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_memberships
    ADD CONSTRAINT site_memberships_pkey PRIMARY KEY (site_id, user_id);


--
-- Name: site_payment_integrations site_payment_integrations_site_id_provider_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_payment_integrations
    ADD CONSTRAINT site_payment_integrations_site_id_provider_key UNIQUE (site_id, provider);


--
-- Name: sites sites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sites
    ADD CONSTRAINT sites_pkey PRIMARY KEY (id);


--
-- Name: sites sites_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sites
    ADD CONSTRAINT sites_slug_key UNIQUE (slug);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: material_sections_site_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX material_sections_site_order_idx ON public.material_sections USING btree (site_id, sort_order, id);


--
-- Name: materials_section_published_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX materials_section_published_idx ON public.materials USING btree (site_id, section_id, published_at DESC, slug) WHERE (status = 'published'::text);


--
-- Name: order_items_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_items_order_idx ON public.order_items USING btree (order_id, sort_order, id);


--
-- Name: order_notifications_pending_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_notifications_pending_idx ON public.order_notifications USING btree (next_attempt_at, created_at, id) WHERE ((sent_at IS NULL) AND ((payload ->> 'to'::text) IS NOT NULL));


--
-- Name: orders_customer_candidates_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_customer_candidates_idx ON public.orders USING btree (site_id, candidate_user_id) WHERE ((payment_status = 'paid'::text) AND (user_id IS NULL) AND (candidate_user_id IS NOT NULL));


--
-- Name: orders_customer_owned_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_customer_owned_idx ON public.orders USING btree (site_id, user_id, paid_at DESC, id DESC) WHERE ((payment_status = 'paid'::text) AND (user_id IS NOT NULL));


--
-- Name: orders_site_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX orders_site_created_idx ON public.orders USING btree (site_id, created_at DESC, id);


--
-- Name: page_templates_one_main_per_site; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX page_templates_one_main_per_site ON public.page_templates USING btree (site_id) WHERE is_main;


--
-- Name: page_templates_site_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX page_templates_site_name_key ON public.page_templates USING btree (site_id, lower(name));


--
-- Name: pages_one_active_material_list_per_section; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pages_one_active_material_list_per_section ON public.pages USING btree (site_id, material_section_id) WHERE ((page_type = 'list'::text) AND (data_source = 'materials'::text) AND (material_section_id IS NOT NULL) AND (deleted_at IS NULL));


--
-- Name: pages_one_detail_template_per_list; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pages_one_detail_template_per_list ON public.pages USING btree (site_id, detail_parent_id) WHERE (page_type = 'detail'::text);


--
-- Name: pages_site_system_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX pages_site_system_key_idx ON public.pages USING btree (site_id, system_key) WHERE (system_key IS NOT NULL);


--
-- Name: pages_template_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pages_template_lookup ON public.pages USING btree (site_id, template_id) WHERE (template_id IS NOT NULL);


--
-- Name: product_categories_site_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_categories_site_order_idx ON public.product_categories USING btree (site_id, sort_order, id);


--
-- Name: products_site_category_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_site_category_order_idx ON public.products USING btree (site_id, category_id, sort_order, id);


--
-- Name: reviews_site_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX reviews_site_status_created_idx ON public.reviews USING btree (site_id, status, created_at DESC, id);


--
-- Name: site_invitations_pending_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX site_invitations_pending_idx ON public.site_invitations USING btree (site_id, email) WHERE ((accepted_at IS NULL) AND (superseded_at IS NULL));


--
-- Name: site_memberships_customer_link_hash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX site_memberships_customer_link_hash_idx ON public.site_memberships USING btree (customer_link_hash) WHERE (customer_link_hash IS NOT NULL);


--
-- Name: site_memberships_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX site_memberships_user_id_idx ON public.site_memberships USING btree (user_id);


--
-- Name: site_payment_integrations_one_active_per_site; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX site_payment_integrations_one_active_per_site ON public.site_payment_integrations USING btree (site_id) WHERE is_active;


--
-- Name: users_email_lower_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_email_lower_idx ON public.users USING btree (lower(email));


--
-- Name: users_password_reset_token_hash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_password_reset_token_hash_idx ON public.users USING btree (password_reset_token_hash) WHERE (password_reset_token_hash IS NOT NULL);


--
-- Name: orders orders_number; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER orders_number BEFORE INSERT OR UPDATE OF order_number, site_id ON public.orders FOR EACH ROW EXECUTE FUNCTION public.assign_order_number();


--
-- Name: document_media document_media_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.document_media
    ADD CONSTRAINT document_media_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id);


--
-- Name: domains domains_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.domains
    ADD CONSTRAINT domains_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id);


--
-- Name: material_sections material_sections_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.material_sections
    ADD CONSTRAINT material_sections_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: materials materials_cover_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.materials
    ADD CONSTRAINT materials_cover_media_id_fkey FOREIGN KEY (cover_media_id) REFERENCES public.media(id) ON DELETE SET NULL;


--
-- Name: materials materials_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.materials
    ADD CONSTRAINT materials_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: materials materials_site_id_section_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.materials
    ADD CONSTRAINT materials_site_id_section_id_fkey FOREIGN KEY (site_id, section_id) REFERENCES public.material_sections(site_id, id) ON DELETE RESTRICT;


--
-- Name: media media_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id);


--
-- Name: order_items order_items_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_notifications order_notifications_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_notifications
    ADD CONSTRAINT order_notifications_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: orders orders_candidate_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_candidate_user_id_fkey FOREIGN KEY (candidate_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: orders orders_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: orders orders_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: page_templates page_templates_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.page_templates
    ADD CONSTRAINT page_templates_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: pages pages_detail_parent_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pages
    ADD CONSTRAINT pages_detail_parent_fk FOREIGN KEY (site_id, detail_parent_id) REFERENCES public.pages(site_id, id);


--
-- Name: pages pages_material_section_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pages
    ADD CONSTRAINT pages_material_section_fkey FOREIGN KEY (site_id, material_section_id) REFERENCES public.material_sections(site_id, id) ON DELETE RESTRICT;


--
-- Name: pages pages_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pages
    ADD CONSTRAINT pages_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id);


--
-- Name: pages pages_template_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pages
    ADD CONSTRAINT pages_template_fkey FOREIGN KEY (site_id, template_id) REFERENCES public.page_templates(site_id, id) ON DELETE RESTRICT;


--
-- Name: payments payments_site_id_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_site_id_order_id_fkey FOREIGN KEY (site_id, order_id) REFERENCES public.orders(site_id, id) ON DELETE CASCADE;


--
-- Name: product_categories product_categories_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_categories
    ADD CONSTRAINT product_categories_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: products products_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.product_categories(id) ON DELETE SET NULL;


--
-- Name: products products_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_media_id_fkey FOREIGN KEY (media_id) REFERENCES public.media(id) ON DELETE SET NULL;


--
-- Name: products products_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: redirects redirects_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.redirects
    ADD CONSTRAINT redirects_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id);


--
-- Name: redirects redirects_site_id_page_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.redirects
    ADD CONSTRAINT redirects_site_id_page_id_fkey FOREIGN KEY (site_id, page_id) REFERENCES public.pages(site_id, id);


--
-- Name: reviews reviews_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_media_id_fkey FOREIGN KEY (media_id) REFERENCES public.media(id) ON DELETE SET NULL;


--
-- Name: reviews reviews_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: site_invitations site_invitations_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_invitations
    ADD CONSTRAINT site_invitations_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: site_memberships site_memberships_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_memberships
    ADD CONSTRAINT site_memberships_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id);


--
-- Name: site_memberships site_memberships_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_memberships
    ADD CONSTRAINT site_memberships_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: site_payment_integrations site_payment_integrations_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_payment_integrations
    ADD CONSTRAINT site_payment_integrations_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: sites sites_default_template_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sites
    ADD CONSTRAINT sites_default_template_fkey FOREIGN KEY (id, default_template_id) REFERENCES public.page_templates(site_id, id);


--
-- Name: sites sites_separator_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sites
    ADD CONSTRAINT sites_separator_media_id_fkey FOREIGN KEY (separator_media_id) REFERENCES public.media(id) ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--

\unrestrict dbmate


--
-- Dbmate schema migrations
--

INSERT INTO public.schema_migrations (version) VALUES
    ('202610130001'),
    ('202610150001'),
    ('202610150002'),
    ('202610160001'),
    ('202610210001'),
    ('202610250001'),
    ('202610270001'),
    ('202610270002'),
    ('202610280001'),
    ('202610290001'),
    ('202610290002'),
    ('202610300001'),
    ('202610310001'),
    ('202611010001'),
    ('202611010002'),
    ('202611010003'),
    ('202611020000'),
    ('202611020001'),
    ('202611050001'),
    ('202611130001'),
    ('202611130002'),
    ('202611130003'),
    ('202611220001'),
    ('202611220002'),
    ('202611240001'),
    ('202611260001'),
    ('202611270001'),
    ('202611270002'),
    ('202611290001'),
    ('202611300001'),
    ('202611300002'),
    ('202611300003'),
    ('202612010001'),
    ('202612290001'),
    ('202612290002'),
    ('202612290003'),
    ('202612290004'),
    ('202612290005');
