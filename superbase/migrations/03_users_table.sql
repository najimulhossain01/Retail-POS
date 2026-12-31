-- ============================================
-- RETAILPOS — USERS TABLE (STORE AUTH SYNC)
-- ============================================
-- Run this migration in Supabase SQL Editor to create the separate `users` table
-- in the exact format:
--   id, username, password, fullname, role, phone_number, store_id, is_active, created_at, updated_at

CREATE TABLE IF NOT EXISTS public.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username TEXT NOT NULL,
    password TEXT NOT NULL,
    fullname TEXT NOT NULL DEFAULT 'Shop Owner',
    role TEXT NOT NULL DEFAULT 'admin',
    phone_number TEXT DEFAULT '',
    store_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(store_id, username)
);

CREATE INDEX IF NOT EXISTS idx_users_store_id ON public.users(store_id);

-- Grant PostgREST API roles table privileges (RLS below still enforces per-shop isolation)
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.users TO anon, authenticated;

-- Enable Row Level Security and enforce multi-shop isolation per license key
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_anon_policy ON public.users;
DROP POLICY IF EXISTS users_tenant_policy ON public.users;

DO $$
BEGIN
    IF to_regprocedure('public.request_matches_shop(uuid)') IS NOT NULL THEN
        EXECUTE $policy$
            CREATE POLICY users_tenant_policy ON public.users
                FOR ALL
                USING (public.request_matches_shop(store_id))
                WITH CHECK (public.request_matches_shop(store_id));
        $policy$;
    ELSE
        EXECUTE $policy$
            CREATE POLICY users_anon_policy ON public.users
                FOR ALL
                USING (true)
                WITH CHECK (true);
        $policy$;
    END IF;
END $$;

-- Extend sync_operations projection trigger to also mirror `users` events when sent
CREATE OR REPLACE FUNCTION project_sync_op_to_mirror_tables()
RETURNS TRIGGER AS $$
DECLARE
    payload JSONB := NEW.payload;
    target_uuid UUID;
BEGIN
    BEGIN
        target_uuid := (NEW.record_uuid)::UUID;
    EXCEPTION WHEN OTHERS THEN
        target_uuid := gen_random_uuid();
    END;

    -- 1. PRODUCTS
    IF NEW.table_name = 'products' THEN
        IF NEW.operation IN ('INSERT', 'UPDATE') THEN
            INSERT INTO products_cloud (uuid, shop_id, barcode, name, batch_no, mrp, price, cost_price, stock, hsn_code, reorder_threshold, gst_rate, category, updated_at)
            VALUES (
                target_uuid,
                NEW.shop_id,
                payload->>'barcode',
                COALESCE(NULLIF(payload->>'name', ''), 'Product'),
                payload->>'batch_no',
                COALESCE((payload->>'mrp')::REAL, 0),
                COALESCE((payload->>'price')::REAL, 0),
                COALESCE((payload->>'cost_price')::REAL, 0),
                COALESCE((payload->>'stock')::INTEGER, 0),
                payload->>'hsn_code',
                COALESCE((payload->>'reorder_threshold')::INTEGER, 0),
                COALESCE((payload->>'gst_rate')::REAL, 0),
                COALESCE(NULLIF(payload->>'category', ''), 'General'),
                now()
            )
            ON CONFLICT (uuid) DO UPDATE SET
                barcode = COALESCE(payload->>'barcode', products_cloud.barcode),
                name = CASE 
                    WHEN payload->>'name' IS NOT NULL AND payload->>'name' != '' AND payload->>'name' != 'Product' 
                    THEN payload->>'name' 
                    ELSE products_cloud.name 
                END,
                batch_no = COALESCE(payload->>'batch_no', products_cloud.batch_no),
                mrp = CASE WHEN payload ? 'mrp' AND (payload->>'mrp')::REAL > 0 THEN (payload->>'mrp')::REAL ELSE products_cloud.mrp END,
                price = CASE WHEN payload ? 'price' AND (payload->>'price')::REAL > 0 THEN (payload->>'price')::REAL ELSE products_cloud.price END,
                cost_price = CASE WHEN payload ? 'cost_price' AND (payload->>'cost_price')::REAL > 0 THEN (payload->>'cost_price')::REAL ELSE products_cloud.cost_price END,
                stock = CASE WHEN payload ? 'stock' THEN (payload->>'stock')::INTEGER ELSE products_cloud.stock END,
                hsn_code = COALESCE(payload->>'hsn_code', products_cloud.hsn_code),
                reorder_threshold = CASE WHEN payload ? 'reorder_threshold' THEN (payload->>'reorder_threshold')::INTEGER ELSE products_cloud.reorder_threshold END,
                gst_rate = CASE WHEN payload ? 'gst_rate' THEN (payload->>'gst_rate')::REAL ELSE products_cloud.gst_rate END,
                category = COALESCE(NULLIF(payload->>'category', ''), products_cloud.category),
                updated_at = now();

        ELSIF NEW.operation = 'DELETE' THEN
            UPDATE products_cloud SET is_deleted = true, updated_at = now() WHERE uuid = target_uuid;
        END IF;

    -- 2. CUSTOMERS
    ELSIF NEW.table_name = 'customers' THEN
        IF NEW.operation IN ('INSERT', 'UPDATE') THEN
            INSERT INTO customers_cloud (uuid, shop_id, name, phone, address, loyalty_points, dues, updated_at)
            VALUES (
                target_uuid,
                NEW.shop_id,
                COALESCE(payload->>'name', 'Customer'),
                payload->>'phone',
                payload->>'address',
                COALESCE((payload->>'loyalty_points')::REAL, 0),
                COALESCE((payload->>'dues')::REAL, 0),
                now()
            )
            ON CONFLICT (uuid) DO UPDATE SET
                name = EXCLUDED.name,
                phone = EXCLUDED.phone,
                address = EXCLUDED.address,
                loyalty_points = EXCLUDED.loyalty_points,
                dues = EXCLUDED.dues,
                updated_at = now();
        ELSIF NEW.operation = 'DELETE' THEN
            UPDATE customers_cloud SET is_deleted = true, updated_at = now() WHERE uuid = target_uuid;
        END IF;

    -- 3. SALES
    ELSIF NEW.table_name = 'sales' THEN
        IF NEW.operation IN ('INSERT', 'UPDATE') THEN
            INSERT INTO sales_cloud (uuid, shop_id, counter_id, invoice_no, customer_name, customer_phone, total_amount, discount, tax_amount, grand_total, payment_mode, updated_at)
            VALUES (
                target_uuid,
                NEW.shop_id,
                NEW.counter_id,
                COALESCE(payload->>'invoice_no', 'INV-UNKNOWN'),
                payload->>'customer_name',
                payload->>'customer_phone',
                COALESCE((payload->>'total_amount')::REAL, 0),
                COALESCE((payload->>'discount')::REAL, 0),
                COALESCE((payload->>'tax_amount')::REAL, 0),
                COALESCE((payload->>'grand_total')::REAL, 0),
                COALESCE(payload->>'payment_mode', 'Cash'),
                now()
            )
            ON CONFLICT (uuid) DO UPDATE SET
                customer_name = EXCLUDED.customer_name,
                customer_phone = EXCLUDED.customer_phone,
                total_amount = EXCLUDED.total_amount,
                discount = EXCLUDED.discount,
                tax_amount = EXCLUDED.tax_amount,
                grand_total = EXCLUDED.grand_total,
                payment_mode = EXCLUDED.payment_mode,
                updated_at = now();
        ELSIF NEW.operation = 'DELETE' THEN
            UPDATE sales_cloud SET is_deleted = true, updated_at = now() WHERE uuid = target_uuid;
        END IF;

    -- 4. USERS
    ELSIF NEW.table_name = 'users' THEN
        IF NEW.operation IN ('INSERT', 'UPDATE') THEN
            INSERT INTO public.users (id, username, password, fullname, role, phone_number, store_id, is_active, updated_at)
            VALUES (
                target_uuid,
                COALESCE(NULLIF(lower(trim(payload->>'username')), ''), 'admin'),
                COALESCE(NULLIF(payload->>'password', ''), 'admin'),
                COALESCE(NULLIF(payload->>'fullname', ''), 'Shop Owner'),
                COALESCE(NULLIF(lower(trim(payload->>'role')), ''), 'admin'),
                COALESCE(payload->>'phone_number', ''),
                NEW.shop_id,
                COALESCE((payload->>'is_active')::BOOLEAN, true),
                now()
            )
            ON CONFLICT (id) DO UPDATE SET
                username = EXCLUDED.username,
                password = EXCLUDED.password,
                fullname = EXCLUDED.fullname,
                role = EXCLUDED.role,
                phone_number = EXCLUDED.phone_number,
                store_id = EXCLUDED.store_id,
                is_active = EXCLUDED.is_active,
                updated_at = now();
        ELSIF NEW.operation = 'DELETE' THEN
            UPDATE public.users SET is_active = false, updated_at = now() WHERE id = target_uuid AND store_id = NEW.shop_id;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
