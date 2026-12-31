-- ============================================
-- RETAILPOS — MULTI-SHOP HARDENING & VENDOR TOOLS
-- ============================================
-- NOTE FOR SOFTWARE VENDOR / OWNER:
-- 1. Running this in Supabase SQL Editor restricts the public POS desktop app key
--    (anon) so Shop A CANNOT read or overwrite Shop B's license keys or records.
-- 2. YOU (logged into Supabase Dashboard as project owner / postgres / service_role)
--    STILL SEE 100% of all shops, license keys, counters, products, customers,
--    and sales across every store without any restrictions.
-- 3. Section 5 creates `vendor_shop_overview` & `vendor_create_shop_license(...)`
--    exclusively for your Supabase SQL Editor / Table Editor workflow.

-- 1. TENANT-SCOPED DETERMINISTIC UUID FUNCTION (Matches TypeScript toDeterministicUuid)
CREATE OR REPLACE FUNCTION public.to_tenant_uuid(
    p_shop_id UUID,
    p_prefix INTEGER,
    p_id BIGINT
) RETURNS UUID AS $$
DECLARE
    clean_hex TEXT;
    h1 INTEGER := 33052; -- 0x811c
    h2 INTEGER := 40389; -- 0x9dc5
    h3 INTEGER := 90;    -- 0x5a
    i INTEGER;
    c INTEGER;
    idx0 INTEGER;
    seg1 TEXT;
    seg2 TEXT;
    seg3 TEXT;
    seg4 TEXT;
    seg5 TEXT;
    safe_id BIGINT;
BEGIN
    clean_hex := rpad(regexp_replace(lower(COALESCE(p_shop_id::text, '00000000000000000000000000000001')), '[^0-9a-f]', '', 'g'), 32, '0');

    FOR i IN 1..char_length(clean_hex) LOOP
        c := ascii(substr(clean_hex, i, 1));
        idx0 := i - 1;
        h1 := (h1 * 33 + c + idx0) & 65535;
        h2 := (h2 * 131 + c * i) & 65535;
        h3 := (h3 * 17 + (c # idx0)) & 255;
    END LOOP;

    seg1 := substr(clean_hex, 1, 8);
    seg2 := lpad(to_hex(h1), 4, '0');
    seg3 := '4' || substr(lpad(to_hex(h2), 4, '0'), 2, 3);
    seg4 := '8' || to_hex(p_prefix & 15) || lpad(to_hex(h3), 2, '0');
    safe_id := GREATEST(1::BIGINT, COALESCE(p_id, 1::BIGINT));
    seg5 := right(lpad(to_hex(safe_id), 12, '0'), 12);

    RETURN (seg1 || '-' || seg2 || '-' || seg3 || '-' || seg4 || '-' || seg5)::UUID;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- 2. MIGRATE LEGACY SHARED 00000000-0000-4000-800X-* UUIDs TO SHOP-SCOPED UUIDs
DO $$
DECLARE
    fk_rec RECORD;
    r RECORD;
    new_uuid UUID;
    suffix_hex TEXT;
    parsed_id BIGINT;
BEGIN
    -- Temporarily ensure sale_items_cloud foreign keys cascade on UUID updates
    FOR fk_rec IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.sale_items_cloud'::regclass
          AND contype = 'f'
    LOOP
        EXECUTE format('ALTER TABLE public.sale_items_cloud DROP CONSTRAINT %I', fk_rec.conname);
    END LOOP;

    ALTER TABLE public.sale_items_cloud
        ADD CONSTRAINT sale_items_cloud_sale_uuid_fkey
            FOREIGN KEY (sale_uuid) REFERENCES public.sales_cloud(uuid)
            ON DELETE CASCADE ON UPDATE CASCADE,
        ADD CONSTRAINT sale_items_cloud_product_uuid_fkey
            FOREIGN KEY (product_uuid) REFERENCES public.products_cloud(uuid)
            ON DELETE SET NULL ON UPDATE CASCADE;

    -- 2a. Migrate products_cloud legacy UUIDs (prefix 1)
    FOR r IN
        SELECT uuid, shop_id
        FROM public.products_cloud
        WHERE uuid::text LIKE '00000000-0000-4000-8001-%'
    LOOP
        suffix_hex := right(r.uuid::text, 12);
        parsed_id := ('x' || suffix_hex)::bit(48)::bigint;
        new_uuid := public.to_tenant_uuid(r.shop_id, 1, parsed_id);
        IF NOT EXISTS (SELECT 1 FROM public.products_cloud WHERE uuid = new_uuid) THEN
            UPDATE public.products_cloud SET uuid = new_uuid WHERE uuid = r.uuid;
        END IF;
    END LOOP;

    -- 2b. Migrate customers_cloud legacy UUIDs (prefix 2)
    FOR r IN
        SELECT uuid, shop_id
        FROM public.customers_cloud
        WHERE uuid::text LIKE '00000000-0000-4000-8002-%'
    LOOP
        suffix_hex := right(r.uuid::text, 12);
        parsed_id := ('x' || suffix_hex)::bit(48)::bigint;
        new_uuid := public.to_tenant_uuid(r.shop_id, 2, parsed_id);
        IF NOT EXISTS (SELECT 1 FROM public.customers_cloud WHERE uuid = new_uuid) THEN
            UPDATE public.customers_cloud SET uuid = new_uuid WHERE uuid = r.uuid;
        END IF;
    END LOOP;

    -- 2c. Migrate sales_cloud legacy UUIDs (prefix 3; cascades to sale_items_cloud.sale_uuid)
    FOR r IN
        SELECT uuid, shop_id
        FROM public.sales_cloud
        WHERE uuid::text LIKE '00000000-0000-4000-8003-%'
    LOOP
        suffix_hex := right(r.uuid::text, 12);
        parsed_id := ('x' || suffix_hex)::bit(48)::bigint;
        new_uuid := public.to_tenant_uuid(r.shop_id, 3, parsed_id);
        IF NOT EXISTS (SELECT 1 FROM public.sales_cloud WHERE uuid = new_uuid) THEN
            UPDATE public.sales_cloud SET uuid = new_uuid WHERE uuid = r.uuid;
        END IF;
    END LOOP;

    -- 2d. Migrate sale_items_cloud legacy UUIDs (prefix 4)
    FOR r IN
        SELECT si.uuid, sc.shop_id
        FROM public.sale_items_cloud si
        JOIN public.sales_cloud sc ON sc.uuid = si.sale_uuid
        WHERE si.uuid::text LIKE '00000000-0000-4000-8004-%'
    LOOP
        suffix_hex := right(r.uuid::text, 12);
        parsed_id := ('x' || suffix_hex)::bit(48)::bigint;
        new_uuid := public.to_tenant_uuid(r.shop_id, 4, parsed_id);
        IF NOT EXISTS (SELECT 1 FROM public.sale_items_cloud WHERE uuid = new_uuid) THEN
            UPDATE public.sale_items_cloud SET uuid = new_uuid WHERE uuid = r.uuid;
        END IF;
    END LOOP;

    -- 2e. Deduplicate redundant products_cloud rows per (shop_id, barcode/name)
    FOR r IN
        WITH ranked_products AS (
            SELECT
                uuid,
                shop_id,
                COALESCE(NULLIF(lower(trim(barcode)), ''), 'name:' || lower(trim(name))) AS dedupe_key,
                FIRST_VALUE(uuid) OVER (
                    PARTITION BY shop_id, COALESCE(NULLIF(lower(trim(barcode)), ''), 'name:' || lower(trim(name)))
                    ORDER BY (uuid::text NOT LIKE '00000000-%') DESC, updated_at DESC NULLS LAST, created_at ASC
                ) AS winner_uuid,
                ROW_NUMBER() OVER (
                    PARTITION BY shop_id, COALESCE(NULLIF(lower(trim(barcode)), ''), 'name:' || lower(trim(name)))
                    ORDER BY (uuid::text NOT LIKE '00000000-%') DESC, updated_at DESC NULLS LAST, created_at ASC
                ) AS rn
            FROM public.products_cloud
            WHERE is_deleted = false
        )
        SELECT uuid AS loser_uuid, winner_uuid
        FROM ranked_products
        WHERE rn > 1
    LOOP
        UPDATE public.sale_items_cloud SET product_uuid = r.winner_uuid WHERE product_uuid = r.loser_uuid;
        DELETE FROM public.products_cloud WHERE uuid = r.loser_uuid;
    END LOOP;

    -- 2f. Deduplicate redundant customers_cloud rows per (shop_id, phone/name) while keeping max points/dues/address
    FOR r IN
        WITH grouped_customers AS (
            SELECT
                uuid,
                shop_id,
                COALESCE(NULLIF(trim(phone), ''), 'name:' || lower(trim(name))) AS dedupe_key,
                MAX(COALESCE(loyalty_points, 0)) OVER (
                    PARTITION BY shop_id, COALESCE(NULLIF(trim(phone), ''), 'name:' || lower(trim(name)))
                ) AS max_points,
                MAX(COALESCE(dues, 0)) OVER (
                    PARTITION BY shop_id, COALESCE(NULLIF(trim(phone), ''), 'name:' || lower(trim(name)))
                ) AS max_dues,
                MAX(NULLIF(trim(address), '')) OVER (
                    PARTITION BY shop_id, COALESCE(NULLIF(trim(phone), ''), 'name:' || lower(trim(name)))
                ) AS best_address,
                FIRST_VALUE(uuid) OVER (
                    PARTITION BY shop_id, COALESCE(NULLIF(trim(phone), ''), 'name:' || lower(trim(name)))
                    ORDER BY (uuid::text NOT LIKE '00000000-%') DESC,
                             COALESCE(loyalty_points, 0) DESC,
                             COALESCE(dues, 0) DESC,
                             (COALESCE(trim(address), '') != '') DESC,
                             updated_at DESC NULLS LAST,
                             created_at ASC
                ) AS winner_uuid,
                ROW_NUMBER() OVER (
                    PARTITION BY shop_id, COALESCE(NULLIF(trim(phone), ''), 'name:' || lower(trim(name)))
                    ORDER BY (uuid::text NOT LIKE '00000000-%') DESC,
                             COALESCE(loyalty_points, 0) DESC,
                             COALESCE(dues, 0) DESC,
                             (COALESCE(trim(address), '') != '') DESC,
                             updated_at DESC NULLS LAST,
                             created_at ASC
                ) AS rn
            FROM public.customers_cloud
            WHERE is_deleted = false
        )
        SELECT uuid, winner_uuid, max_points, max_dues, best_address, rn
        FROM grouped_customers
    LOOP
        IF r.rn = 1 THEN
            UPDATE public.customers_cloud
            SET loyalty_points = r.max_points,
                dues = r.max_dues,
                address = COALESCE(r.best_address, address)
            WHERE uuid = r.winner_uuid;
        ELSE
            DELETE FROM public.customers_cloud WHERE uuid = r.uuid;
        END IF;
    END LOOP;
END $$;

-- 3. CLEAN UP EXTRA COUNTERS ABOVE EACH SHOP'S max_counters (KEEPS MOST RECENTLY ACTIVE)
WITH ranked_counters AS (
    SELECT
        c.id,
        s.max_counters,
        ROW_NUMBER() OVER (
            PARTITION BY c.shop_id
            ORDER BY (c.counter_id = 'C1') DESC, c.last_seen_at DESC NULLS LAST, c.created_at DESC
        ) AS rn
    FROM public.counters c
    JOIN public.shops s ON s.id = c.shop_id
    WHERE c.is_active = true
)
UPDATE public.counters c
SET is_active = false
FROM ranked_counters rc
WHERE c.id = rc.id
  AND rc.rn > GREATEST(1, COALESCE(rc.max_counters, 1));

-- 4. SERVER-SIDE LICENSE VERIFICATION & COUNTER BINDING RPC + TENANT RLS
CREATE OR REPLACE FUNCTION public.request_license_key()
RETURNS TEXT AS $$
DECLARE
    hdrs JSONB;
BEGIN
    hdrs := COALESCE(NULLIF(current_setting('request.headers', true), '')::JSONB, '{}'::JSONB);
    RETURN upper(trim(COALESCE(hdrs->>'x-shop-license', '')));
EXCEPTION WHEN OTHERS THEN
    RETURN '';
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION public.request_matches_shop(p_shop_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
    lic TEXT := public.request_license_key();
BEGIN
    IF lic = '' THEN
        RETURN FALSE;
    END IF;

    RETURN EXISTS (
        SELECT 1
        FROM public.shops s
        WHERE s.id = p_shop_id
          AND upper(trim(s.license_key)) = lic
          AND s.is_active = true
          AND (s.expires_at IS NULL OR s.expires_at >= now())
    );
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.verify_and_activate_license(
    p_license_key TEXT,
    p_counter_id TEXT DEFAULT 'C1',
    p_machine_fingerprint TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
    v_clean_key TEXT := upper(trim(COALESCE(p_license_key, '')));
    v_counter TEXT := upper(trim(COALESCE(NULLIF(p_counter_id, ''), 'C1')));
    v_shop public.shops%ROWTYPE;
    v_active_count INTEGER;
    v_existing public.counters%ROWTYPE;
    v_found_counter BOOLEAN := false;
BEGIN
    IF v_clean_key = '' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Please enter a valid license key.');
    END IF;

    SELECT * INTO v_shop
    FROM public.shops
    WHERE upper(trim(license_key)) = v_clean_key
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'ok', false,
            'error', format('License key "%s" not found. Please verify with your software provider.', v_clean_key)
        );
    END IF;

    IF v_shop.is_active = false THEN
        RETURN jsonb_build_object(
            'ok', false,
            'error', format('Store "%s" is currently deactivated. Please contact support.', v_shop.shop_name)
        );
    END IF;

    IF v_shop.expires_at IS NOT NULL AND v_shop.expires_at < now() THEN
        RETURN jsonb_build_object(
            'ok', false,
            'error', format('License expired on %s. Please renew your license.', to_char(v_shop.expires_at, 'DD Mon YYYY'))
        );
    END IF;

    -- Check counter slot & machine fingerprint binding
    SELECT * INTO v_existing
    FROM public.counters
    WHERE shop_id = v_shop.id AND counter_id = v_counter
    LIMIT 1;
    v_found_counter := FOUND;

    SELECT count(*) INTO v_active_count
    FROM public.counters
    WHERE shop_id = v_shop.id AND is_active = true;

    IF v_found_counter
       AND v_existing.is_active = true
       AND v_existing.machine_fingerprint IS NOT NULL
       AND p_machine_fingerprint IS NOT NULL
       AND v_existing.machine_fingerprint <> p_machine_fingerprint
       AND v_active_count >= GREATEST(1, COALESCE(v_shop.max_counters, 1))
    THEN
        RETURN jsonb_build_object(
            'ok', false,
            'error', format('Counter "%s" for "%s" is already bound to another terminal (limit: %s).', v_counter, v_shop.shop_name, GREATEST(1, COALESCE(v_shop.max_counters, 1)))
        );
    END IF;

    IF (NOT v_found_counter OR v_existing.is_active = false)
       AND v_active_count >= GREATEST(1, COALESCE(v_shop.max_counters, 1))
    THEN
        RETURN jsonb_build_object(
            'ok', false,
            'error', format('Counter limit (%s) reached for "%s". Contact your software provider.', GREATEST(1, COALESCE(v_shop.max_counters, 1)), v_shop.shop_name)
        );
    END IF;

    INSERT INTO public.counters (shop_id, counter_id, machine_fingerprint, last_seen_at, is_active)
    VALUES (v_shop.id, v_counter, NULLIF(p_machine_fingerprint, ''), now(), true)
    ON CONFLICT (shop_id, counter_id) DO UPDATE SET
        machine_fingerprint = COALESCE(NULLIF(p_machine_fingerprint, ''), public.counters.machine_fingerprint),
        last_seen_at = now(),
        is_active = true;

    UPDATE public.shops
    SET activated_at = COALESCE(activated_at, now())
    WHERE id = v_shop.id
    RETURNING * INTO v_shop;

    RETURN jsonb_build_object(
        'ok', true,
        'shop', jsonb_build_object(
            'id', v_shop.id,
            'license_key', v_shop.license_key,
            'shop_name', v_shop.shop_name,
            'owner_name', v_shop.owner_name,
            'owner_phone', v_shop.owner_phone,
            'plan', v_shop.plan,
            'max_counters', v_shop.max_counters,
            'is_active', v_shop.is_active,
            'activated_at', v_shop.activated_at,
            'expires_at', v_shop.expires_at
        )
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.verify_and_activate_license(TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_license_key() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_matches_shop(UUID) TO anon, authenticated;

-- Remove auto-shop creation trigger on sync_operations so terminals cannot self-provision fake shops
DROP TRIGGER IF EXISTS trigger_auto_create_shop ON public.sync_operations;

-- Replace wide-open USING (true) policies with x-shop-license tenant-isolated policies
DROP POLICY IF EXISTS shops_anon_policy ON public.shops;
CREATE POLICY shops_tenant_read_policy ON public.shops
    FOR SELECT
    USING (public.request_matches_shop(id));

DROP POLICY IF EXISTS counters_anon_policy ON public.counters;
CREATE POLICY counters_tenant_policy ON public.counters
    FOR ALL
    USING (public.request_matches_shop(shop_id))
    WITH CHECK (public.request_matches_shop(shop_id));

DROP POLICY IF EXISTS sync_operations_anon_policy ON public.sync_operations;
CREATE POLICY sync_operations_tenant_policy ON public.sync_operations
    FOR ALL
    USING (public.request_matches_shop(shop_id))
    WITH CHECK (public.request_matches_shop(shop_id));

DROP POLICY IF EXISTS products_cloud_anon_policy ON public.products_cloud;
CREATE POLICY products_cloud_tenant_policy ON public.products_cloud
    FOR ALL
    USING (public.request_matches_shop(shop_id))
    WITH CHECK (public.request_matches_shop(shop_id));

DROP POLICY IF EXISTS customers_cloud_anon_policy ON public.customers_cloud;
CREATE POLICY customers_cloud_tenant_policy ON public.customers_cloud
    FOR ALL
    USING (public.request_matches_shop(shop_id))
    WITH CHECK (public.request_matches_shop(shop_id));

DROP POLICY IF EXISTS sales_cloud_anon_policy ON public.sales_cloud;
CREATE POLICY sales_cloud_tenant_policy ON public.sales_cloud
    FOR ALL
    USING (public.request_matches_shop(shop_id))
    WITH CHECK (public.request_matches_shop(shop_id));

DROP POLICY IF EXISTS sale_items_cloud_anon_policy ON public.sale_items_cloud;
CREATE POLICY sale_items_cloud_tenant_policy ON public.sale_items_cloud
    FOR ALL
    USING (
        EXISTS (
            SELECT 1 FROM public.sales_cloud s
            WHERE s.uuid = sale_uuid AND public.request_matches_shop(s.shop_id)
        )
    )
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.sales_cloud s
            WHERE s.uuid = sale_uuid AND public.request_matches_shop(s.shop_id)
        )
    );

DROP POLICY IF EXISTS stock_deltas_anon_policy ON public.stock_deltas;
CREATE POLICY stock_deltas_tenant_policy ON public.stock_deltas
    FOR ALL
    USING (public.request_matches_shop(shop_id))
    WITH CHECK (public.request_matches_shop(shop_id));

DO $$
BEGIN
    IF to_regclass('public.users') IS NOT NULL THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.users TO anon, authenticated;
        DROP POLICY IF EXISTS users_anon_policy ON public.users;
        DROP POLICY IF EXISTS users_tenant_policy ON public.users;
        CREATE POLICY users_tenant_policy ON public.users
            FOR ALL
            USING (public.request_matches_shop(store_id))
            WITH CHECK (public.request_matches_shop(store_id));
    END IF;
END $$;

-- 5. VENDOR / DEVELOPER OVERVIEW & LICENSE GENERATOR (SUPABASE DASHBOARD ONLY)
-- These objects remain 100% visible to you in Supabase Dashboard & SQL Editor,
-- and are completely inaccessible to customer POS apps (`anon`/`authenticated`).

CREATE OR REPLACE VIEW public.vendor_shop_overview AS
SELECT
    s.id AS shop_id,
    s.shop_name,
    s.license_key,
    s.owner_name,
    s.owner_phone,
    s.plan,
    s.max_counters,
    s.is_active,
    s.activated_at,
    s.expires_at,
    s.created_at,
    COALESCE(c_agg.active_counters, 0) AS active_counters,
    c_agg.last_seen_at,
    COALESCE(p_agg.product_count, 0) AS product_count,
    COALESCE(cu_agg.customer_count, 0) AS customer_count,
    COALESCE(sa_agg.sales_count, 0) AS sales_count,
    COALESCE(sa_agg.total_sales_amount, 0) AS total_sales_amount
FROM public.shops s
LEFT JOIN (
    SELECT shop_id, count(*) FILTER (WHERE is_active) AS active_counters, max(last_seen_at) AS last_seen_at
    FROM public.counters
    GROUP BY shop_id
) c_agg ON c_agg.shop_id = s.id
LEFT JOIN (
    SELECT shop_id, count(*) FILTER (WHERE NOT is_deleted) AS product_count
    FROM public.products_cloud
    GROUP BY shop_id
) p_agg ON p_agg.shop_id = s.id
LEFT JOIN (
    SELECT shop_id, count(*) FILTER (WHERE NOT is_deleted) AS customer_count
    FROM public.customers_cloud
    GROUP BY shop_id
) cu_agg ON cu_agg.shop_id = s.id
LEFT JOIN (
    SELECT shop_id, count(*) FILTER (WHERE NOT is_deleted) AS sales_count, COALESCE(sum(grand_total) FILTER (WHERE NOT is_deleted), 0) AS total_sales_amount
    FROM public.sales_cloud
    GROUP BY shop_id
) sa_agg ON sa_agg.shop_id = s.id
ORDER BY s.created_at DESC;

REVOKE ALL ON public.vendor_shop_overview FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.vendor_create_shop_license(
    p_shop_name TEXT,
    p_owner_name TEXT DEFAULT NULL,
    p_owner_phone TEXT DEFAULT NULL,
    p_plan TEXT DEFAULT 'starter',
    p_max_counters INTEGER DEFAULT 1,
    p_valid_days INTEGER DEFAULT NULL,
    p_custom_license_key TEXT DEFAULT NULL
)
RETURNS TABLE (
    shop_id UUID,
    shop_name TEXT,
    license_key TEXT,
    plan TEXT,
    max_counters INTEGER,
    expires_at TIMESTAMPTZ
) AS $$
DECLARE
    v_key TEXT;
    v_expires TIMESTAMPTZ;
    v_id UUID;
BEGIN
    v_key := upper(trim(COALESCE(
        NULLIF(p_custom_license_key, ''),
        'RS-' || to_char(now(), 'YYYY') || '-' || upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 8))
    )));

    IF p_valid_days IS NOT NULL AND p_valid_days > 0 THEN
        v_expires := now() + make_interval(days => p_valid_days);
    ELSE
        v_expires := NULL;
    END IF;

    INSERT INTO public.shops (license_key, shop_name, owner_name, owner_phone, plan, max_counters, is_active, expires_at)
    VALUES (
        v_key,
        trim(p_shop_name),
        NULLIF(trim(COALESCE(p_owner_name, '')), ''),
        NULLIF(trim(COALESCE(p_owner_phone, '')), ''),
        COALESCE(NULLIF(trim(p_plan), ''), 'starter'),
        GREATEST(1, COALESCE(p_max_counters, 1)),
        true,
        v_expires
    )
    RETURNING id INTO v_id;

    RETURN QUERY
    SELECT v_id, trim(p_shop_name), v_key, COALESCE(NULLIF(trim(p_plan), ''), 'starter'), GREATEST(1, COALESCE(p_max_counters, 1)), v_expires;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.vendor_create_shop_license(TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;

-- Example usage for YOU inside Supabase SQL Editor:
-- 1) See all shops, licenses, counters, and synced revenue:
--    SELECT * FROM public.vendor_shop_overview;
-- 2) Generate a new license key to give a shop owner:
--    SELECT * FROM public.vendor_create_shop_license('New Shop Name', 'Owner Name', '9876543210', 'starter', 1, 365);
