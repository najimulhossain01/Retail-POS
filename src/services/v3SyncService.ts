import { getDb, rawExecute } from "./database";
import { getSupabaseClient, isCloudSyncConfigured } from "./supabaseClient";
import { getCounterIdSync } from "./deviceSettingsService";
import { generateUuid } from "../utils/uuid";
import {
  getActiveLicense,
  getActiveLicenseSync,
  getOrCreateMachineFingerprint,
  isLicenseExpired,
  DEFAULT_DEMO_LICENSE,
} from "./licenseService";
import { notifyDbUpdated } from "./syncProcessor";

export const DEFAULT_SHOP_ID = DEFAULT_DEMO_LICENSE.shopId;

export function getActiveShopId(): string {
  return getActiveLicenseSync()?.shopId || DEFAULT_SHOP_ID;
}

export function isLegacySharedUuid(uuid?: string | null): boolean {
  return Boolean(uuid && /^00000000-0000-4000-800[1-4]-/i.test(uuid.trim()));
}

/**
 * Creates a deterministic, valid UUIDv4 scoped to (shopId, prefix, id) so
 * different stores never collide on cloud primary keys.
 * Prefix: 1 = Products, 2 = Customers, 3 = Sales, 4 = Sale Items
 */
export function toDeterministicUuid(
  prefix: number,
  id: number,
  shopId: string = getActiveShopId()
): string {
  const effectiveShopId = (shopId || DEFAULT_SHOP_ID).trim().toLowerCase();
  const cleanHex = effectiveShopId.replace(/[^0-9a-f]/g, "").padEnd(32, "0");

  // Bounded 16-bit/8-bit integer hashes match the Postgres SQL to_tenant_uuid() function identically
  let h1 = 0x811c;
  let h2 = 0x9dc5;
  let h3 = 0x5a;
  for (let i = 0; i < cleanHex.length; i++) {
    const c = cleanHex.charCodeAt(i);
    h1 = (h1 * 33 + c + i) & 0xffff;
    h2 = (h2 * 131 + c * (i + 1)) & 0xffff;
    h3 = (h3 * 17 + (c ^ i)) & 0xff;
  }

  const prefixHex = (prefix & 0xf).toString(16);
  const seg1 = cleanHex.slice(0, 8);
  const seg2 = h1.toString(16).padStart(4, "0");
  const seg3 = `4${h2.toString(16).padStart(4, "0").slice(1)}`;
  const seg4 = `8${prefixHex}${h3.toString(16).padStart(2, "0")}`;
  const safeId = Math.max(1, Math.trunc(id) || 1);
  const seg5 = safeId.toString(16).padStart(12, "0").slice(-12);

  return `${seg1}-${seg2}-${seg3}-${seg4}-${seg5}`;
}

async function resolveShopId(customShopId?: string): Promise<string> {
  if (customShopId && customShopId.trim()) {
    return customShopId.trim();
  }
  const lic = await getActiveLicense();
  return lic.shopId || DEFAULT_SHOP_ID;
}

/**
 * Extracts the true originating Counter ID from an invoice number
 * (e.g. 'INV-C1-20261111-123045-842' -> 'C1').
 * Preserves the historical counter for each sale even when terminals switch counter tags.
 */
export function extractCounterFromInvoice(invoiceNo?: string, fallback = "C1"): string {
  if (!invoiceNo) return fallback;
  const match = invoiceNo.match(/^INV-([A-Za-z0-9_-]+?)-\d{8}-\d{6}/i);
  return match && match[1] ? match[1].toUpperCase() : fallback;
}

export interface SyncSummary {
  success: boolean;
  shopId: string;
  counterId: string;
  localProductsFound: number;
  localSalesFound: number;
  productsSynced: number;
  salesSynced: number;
  saleItemsSynced: number;
  customersSynced: number;
  usersSynced: number;
  errors: string[];
}

/**
 * Verifies that the shop exists, is active, and is not expired in Supabase 'shops'.
 * Strictly read-only: Terminals cannot create or forge licenses.
 */
async function verifyShopLicense(
  supabase: any,
  shopId: string
): Promise<{ ok: boolean; maxCounters?: number; error?: string }> {
  try {
    const { data, error } = await supabase
      .from("shops")
      .select("id, is_active, shop_name, expires_at, max_counters")
      .eq("id", shopId)
      .limit(1);

    if (error) {
      return { ok: false, error: `License check: ${error.message}` };
    }

    if (!data || data.length === 0) {
      return {
        ok: false,
        error: "Store license not found in cloud. Please activate a valid license key first.",
      };
    }

    const shop = data[0];
    if (shop.is_active === false) {
      return {
        ok: false,
        error: `Store license for "${shop.shop_name}" is currently inactive. Contact your software provider.`,
      };
    }

    if (isLicenseExpired(shop.expires_at)) {
      return {
        ok: false,
        error: `Store license for "${shop.shop_name}" has expired. Please renew your license.`,
      };
    }

    return { ok: true, maxCounters: Math.max(1, Number(shop.max_counters) || 1) };
  } catch (err: any) {
    return { ok: false, error: `License verification error: ${err?.message || err}` };
  }
}

/**
 * Ensures the counter is registered in Supabase 'counters' with machine_fingerprint and respects max_counters.
 */
async function registerCounter(
  supabase: any,
  shopId: string,
  counterId: string,
  maxCounters = 1
): Promise<void> {
  try {
    const fingerprint = await getOrCreateMachineFingerprint();
    const { data: activeRows } = await supabase
      .from("counters")
      .select("counter_id, machine_fingerprint, is_active")
      .eq("shop_id", shopId)
      .eq("is_active", true);

    const rows = activeRows || [];
    const existing = rows.find((r: any) => r.counter_id === counterId);
    if (
      existing &&
      existing.machine_fingerprint &&
      existing.machine_fingerprint !== fingerprint &&
      rows.length >= maxCounters
    ) {
      console.warn(
        `[V3Sync] Counter ${counterId} is registered to another machine fingerprint; skipping heartbeat.`
      );
      return;
    }

    if (!existing && rows.length >= maxCounters) {
      console.warn(`[V3Sync] Shop counter limit (${maxCounters}) reached; skipping auto-registration.`);
      return;
    }

    await supabase.from("counters").upsert(
      {
        shop_id: shopId,
        counter_id: counterId,
        machine_fingerprint: fingerprint,
        last_seen_at: new Date().toISOString(),
        is_active: true,
      },
      { onConflict: "shop_id,counter_id" }
    );
  } catch (err: any) {
    console.warn("[V3Sync] Failed to register counter:", err?.message || err);
  }
}

/**
 * Pushes a single event into the Supabase 'sync_operations' queue table.
 */
export async function pushSyncOperation(
  tableName: "products" | "sales" | "customers" | "users",
  operation: "INSERT" | "UPDATE" | "DELETE",
  recordUuid: string,
  payload: Record<string, unknown>,
  customShopId?: string,
  customCounterId?: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase || !isCloudSyncConfigured) {
    return { ok: false, error: "Supabase client is not configured." };
  }

  const shopId = await resolveShopId(customShopId);
  if (shopId === DEFAULT_SHOP_ID) {
    return { ok: false, error: "Demo license does not sync to cloud." };
  }
  const counterId = customCounterId || getCounterIdSync() || "C1";

  const opRecord = {
    shop_id: shopId,
    uuid: generateUuid(),
    counter_id: counterId,
    operation,
    table_name: tableName,
    record_uuid: recordUuid,
    payload,
    created_at: new Date().toISOString(),
  };

  const { error } = await supabase.from("sync_operations").insert(opRecord);
  if (error) {
    console.error(`[V3Sync] Failed to insert sync operation for ${tableName}:`, error.message);
    return { ok: false, error: `${tableName}: ${error.message}` };
  }
  return { ok: true };
}

/**
 * Synchronously marks a product as soft-deleted (is_deleted = true) in Supabase products_cloud
 * and logs a DELETE operation in the sync_operations audit trail.
 */
export async function deleteProductCloud(
  recordUuid: string,
  payload: Record<string, unknown> = {},
  customShopId?: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase || !isCloudSyncConfigured) {
    return { ok: false, error: "Cloud sync is not configured." };
  }

  const shopId = await resolveShopId(customShopId);
  if (shopId === DEFAULT_SHOP_ID) {
    return { ok: false, error: "Demo license does not sync to cloud." };
  }

  try {
    // 1. Mark is_deleted = true in Supabase products_cloud
    const { error: cloudErr } = await supabase
      .from("products_cloud")
      .update({
        is_deleted: true,
        updated_at: new Date().toISOString(),
      })
      .eq("uuid", recordUuid)
      .eq("shop_id", shopId);

    if (cloudErr) {
      console.warn("[V3Sync] Failed to mark product deleted in products_cloud:", cloudErr.message);
    }

    // 2. Broadcast DELETE event to sync_operations
    await pushSyncOperation("products", "DELETE", recordUuid, payload, shopId);

    return { ok: !cloudErr, error: cloudErr?.message };
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/**
 * Synchronously marks a customer as soft-deleted (is_deleted = true) in Supabase customers_cloud
 * and logs a DELETE operation in the sync_operations audit trail.
 */
export async function deleteCustomerCloud(
  customerUuid: string,
  payload: Record<string, unknown> = {},
  customShopId?: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase || !isCloudSyncConfigured) {
    return { ok: false, error: "Cloud sync is not configured." };
  }

  const shopId = await resolveShopId(customShopId);
  if (shopId === DEFAULT_SHOP_ID) {
    return { ok: false, error: "Demo license does not sync to cloud." };
  }

  try {
    const { error: cloudErr } = await supabase
      .from("customers_cloud")
      .update({
        is_deleted: true,
        updated_at: new Date().toISOString(),
      })
      .eq("uuid", customerUuid)
      .eq("shop_id", shopId);

    if (cloudErr) {
      console.warn("[V3Sync] Failed to mark customer deleted in customers_cloud:", cloudErr.message);
    }

    await pushSyncOperation("customers", "DELETE", customerUuid, payload, shopId);
    return { ok: !cloudErr, error: cloudErr?.message };
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/**
 * Updates a customer's dues in Supabase customers_cloud.
 */
export async function syncCustomerDuesCloud(
  customerUuid: string,
  dues: number,
  customShopId?: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase || !isCloudSyncConfigured) {
    return { ok: false, error: "Cloud sync is not configured." };
  }

  const shopId = await resolveShopId(customShopId);
  if (shopId === DEFAULT_SHOP_ID) {
    return { ok: false, error: "Demo license does not sync to cloud." };
  }

  try {
    const { error: cloudErr } = await supabase
      .from("customers_cloud")
      .update({
        dues: dues,
        updated_at: new Date().toISOString(),
      })
      .eq("uuid", customerUuid)
      .eq("shop_id", shopId);

    return { ok: !cloudErr, error: cloudErr?.message };
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/**
 * Upserts a customer into Supabase customers_cloud.
 */
export async function syncCustomerUpsertCloud(
  customerUuid: string,
  customer: { name: string; phone?: string; address?: string; loyalty_points?: number; dues?: number },
  customShopId?: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase || !isCloudSyncConfigured) {
    return { ok: false, error: "Cloud sync is not configured." };
  }

  const shopId = await resolveShopId(customShopId);
  if (shopId === DEFAULT_SHOP_ID) {
    return { ok: false, error: "Demo license does not sync to cloud." };
  }

  try {
    const { error: cloudErr } = await supabase.from("customers_cloud").upsert(
      {
        uuid: customerUuid,
        shop_id: shopId,
        name: customer.name || "Customer",
        phone: customer.phone || "",
        address: customer.address || "",
        loyalty_points: customer.loyalty_points || 0,
        dues: customer.dues || 0,
        is_deleted: false,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "uuid" }
    );

    await pushSyncOperation("customers", "UPDATE", customerUuid, customer, shopId);
    return { ok: !cloudErr, error: cloudErr?.message };
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/**
 * Synchronously marks a sale as soft-deleted (is_deleted = true) in Supabase sales_cloud
 * and logs a DELETE operation in the sync_operations audit trail.
 */
export async function deleteSaleCloud(
  invoiceNo: string,
  saleId?: number,
  customShopId?: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase || !isCloudSyncConfigured) {
    return { ok: false, error: "Cloud sync is not configured." };
  }

  const shopId = await resolveShopId(customShopId);
  if (shopId === DEFAULT_SHOP_ID) {
    return { ok: false, error: "Demo license does not sync to cloud." };
  }
  const saleUuid = saleId ? toDeterministicUuid(3, saleId, shopId) : undefined;

  try {
    // 1. Mark is_deleted = true in Supabase sales_cloud
    const { error: cloudErr } = await supabase
      .from("sales_cloud")
      .update({
        is_deleted: true,
        updated_at: new Date().toISOString(),
      })
      .eq("invoice_no", invoiceNo)
      .eq("shop_id", shopId);

    if (cloudErr) {
      console.warn("[V3Sync] Failed to mark sale deleted in sales_cloud:", cloudErr.message);
    }

    // 2. Broadcast DELETE event to sync_operations
    if (saleUuid) {
      await pushSyncOperation("sales", "DELETE", saleUuid, { invoice_no: invoiceNo }, shopId);
    }

    return { ok: !cloudErr, error: cloudErr?.message };
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/**
 * Updates a sale's customer information in Supabase sales_cloud.
 */
export async function updateSaleCustomerCloud(
  invoiceNo: string,
  customerName: string,
  customerPhone: string,
  saleId?: number,
  customShopId?: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase || !isCloudSyncConfigured) {
    return { ok: false, error: "Cloud sync is not configured." };
  }

  const shopId = await resolveShopId(customShopId);
  if (shopId === DEFAULT_SHOP_ID) {
    return { ok: false, error: "Demo license does not sync to cloud." };
  }
  const saleUuid = saleId ? toDeterministicUuid(3, saleId, shopId) : undefined;

  try {
    const { error: cloudErr } = await supabase
      .from("sales_cloud")
      .update({
        customer_name: customerName,
        customer_phone: customerPhone,
        updated_at: new Date().toISOString(),
      })
      .eq("invoice_no", invoiceNo)
      .eq("shop_id", shopId);

    if (cloudErr) {
      console.warn("[V3Sync] Failed to update sale customer in sales_cloud:", cloudErr.message);
    }

    if (saleUuid) {
      await pushSyncOperation(
        "sales",
        "UPDATE",
        saleUuid,
        {
          invoice_no: invoiceNo,
          customer_name: customerName,
          customer_phone: customerPhone,
        },
        shopId
      );
    }

    return { ok: !cloudErr, error: cloudErr?.message };
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/**
 * Syncs local SQLite `users` rows into Supabase `public.users` scoped to `shopId`.
 */
async function syncUsersToCloud(
  supabase: any,
  shopId: string,
  db: Awaited<ReturnType<typeof getDb>>
): Promise<{ synced: number; error?: string }> {
  try {
    const users = await db.select<any[]>(
      "SELECT id, username, password, fullname, role, phone_number, store_id, is_active, created_at, updated_at FROM users WHERE LOWER(role) = 'admin' ORDER BY id ASC;"
    );

    let synced = 0;
    for (const u of users || []) {
      const userUuid = toDeterministicUuid(5, Number(u.id) || 1, shopId);
      const cleanUsername = String(u.username || "admin").trim().toLowerCase();
      const cloudRecord = {
        id: userUuid,
        username: cleanUsername,
        password: String(u.password || "admin"),
        fullname: String(u.fullname || cleanUsername || "Shop Owner").trim(),
        role: "admin",
        phone_number: String(u.phone_number || "").trim(),
        store_id: shopId,
        is_active: u.is_active === 1 || u.is_active === true,
        updated_at: new Date().toISOString(),
      };

      await pushSyncOperation("users", "UPDATE", userUuid, cloudRecord, shopId);

      const { error: userErr } = await supabase
        .from("users")
        .upsert(cloudRecord, { onConflict: "id" });

      if (userErr) {
        const msg = String(userErr.message || "");
        if (
          msg.includes("Could not find the table") ||
          msg.includes("does not exist") ||
          userErr.code === "42P01"
        ) {
          console.warn("[V3Sync] Supabase public.users table not migrated yet (run 03_users_table.sql):", msg);
          return { synced };
        }
        if (userErr.code === "23505") {
          const { error: updErr } = await supabase
            .from("users")
            .update({
              password: cloudRecord.password,
              fullname: cloudRecord.fullname,
              role: cloudRecord.role,
              phone_number: cloudRecord.phone_number,
              is_active: cloudRecord.is_active,
              updated_at: cloudRecord.updated_at,
            })
            .eq("store_id", shopId)
            .eq("username", cleanUsername);
          if (!updErr) {
            synced++;
            continue;
          }
          return { synced, error: `users: ${updErr.message}` };
        }
        return { synced, error: `users: ${msg}` };
      }
      synced++;
    }

    return { synced };
  } catch (err: any) {
    return { synced: 0, error: `Users sync error: ${err?.message || err}` };
  }
}

/**
 * Pushes all existing local SQLite products, customers, users, sales, and sale items to Supabase.
 */
export async function syncAllLocalDataToSupabase(): Promise<SyncSummary> {
  // Always hydrate license from SQLite device_settings first to prevent startup races
  const activeLicense = await getActiveLicense();
  const summary: SyncSummary = {
    success: false,
    shopId: activeLicense.shopId || DEFAULT_SHOP_ID,
    counterId: getCounterIdSync() || "C1",
    localProductsFound: 0,
    localSalesFound: 0,
    productsSynced: 0,
    salesSynced: 0,
    saleItemsSynced: 0,
    customersSynced: 0,
    usersSynced: 0,
    errors: [],
  };

  if (activeLicense.isDemo || summary.shopId === DEFAULT_SHOP_ID) {
    summary.errors.push(
      "Demo Mode is offline-only. Activate a Store License Key in Settings to sync with Supabase cloud."
    );
    return summary;
  }

  const supabase = getSupabaseClient();
  if (!supabase || !isCloudSyncConfigured) {
    summary.errors.push("Supabase is not configured. Check VITE_SUPABASE_URL and key in .env.local.");
    return summary;
  }

  const db = await getDb();
  const shopId = summary.shopId;
  const counterId = summary.counterId;

  // 1. Verify shop license exists, is active, and is not expired
  const shopRes = await verifyShopLicense(supabase, shopId);
  if (!shopRes.ok && shopRes.error) {
    summary.errors.push(shopRes.error);
    return summary;
  }

  // 2. Ensure counter is registered in 'counters' with machine_fingerprint
  await registerCounter(supabase, shopId, counterId, shopRes.maxCounters || activeLicense.maxCounters || 1);

  const productUuidMap = new Map<number, string>();

  // 3. Sync Products
  try {
    const products = await db.select<any[]>("SELECT * FROM products");
    summary.localProductsFound = products.length;
    console.log(`[V3Sync] Found ${products.length} products locally in SQLite.`);

    for (const p of products) {
      const hasValidScopedUuid = Boolean(p.cloud_uuid && !isLegacySharedUuid(p.cloud_uuid));
      const prodUuid = hasValidScopedUuid
        ? String(p.cloud_uuid)
        : toDeterministicUuid(1, p.id, shopId);
      productUuidMap.set(p.id, prodUuid);

      if (!hasValidScopedUuid) {
        try {
          await rawExecute("UPDATE products SET cloud_uuid = $1 WHERE id = $2", [prodUuid, p.id]);
        } catch {}
      }

      const payload = {
        id: p.id,
        barcode: p.barcode || "",
        name: p.name,
        batch_no: p.batch_no || "",
        mrp: p.mrp || 0,
        price: p.price,
        cost_price: p.cost_price || 0,
        stock: p.stock || 0,
        hsn_code: p.hsn_code || "",
        reorder_threshold: p.reorder_threshold || 0,
        gst_rate: p.gst_rate || 0,
        category: p.category || "General",
      };

      // Push to event stream (sync_operations)
      const opRes = await pushSyncOperation("products", "INSERT", prodUuid, payload, shopId);
      if (!opRes.ok && opRes.error) {
        summary.errors.push(opRes.error);
      }

      // Mirror directly to products_cloud
      const { error: cloudErr } = await supabase.from("products_cloud").upsert(
        {
          uuid: prodUuid,
          shop_id: shopId,
          barcode: p.barcode || "",
          name: p.name || "Product",
          batch_no: p.batch_no || "",
          mrp: p.mrp || 0,
          price: p.price || 0,
          cost_price: p.cost_price || 0,
          stock: p.stock || 0,
          hsn_code: p.hsn_code || "",
          reorder_threshold: p.reorder_threshold || 0,
          gst_rate: p.gst_rate || 0,
          category: p.category || "General",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "uuid" }
      );

      if (cloudErr) {
        summary.errors.push(`products_cloud: ${cloudErr.message}`);
      } else {
        summary.productsSynced++;
      }
    }

    // Process pending offline deletions for products, sales, customers
    try {
      const pendingDeletions = await db.select<{ id: number; entity_type: string; record_uuid: string; payload: string }[]>(
        "SELECT id, entity_type, record_uuid, payload FROM pending_deletions ORDER BY id ASC;"
      );
      for (const del of pendingDeletions) {
        if (del.entity_type === "products") {
          let parsed: any = {};
          try { parsed = JSON.parse(del.payload); } catch {}
          const resolvedUuid =
            !isLegacySharedUuid(del.record_uuid)
              ? del.record_uuid
              : parsed.id
              ? toDeterministicUuid(1, Number(parsed.id), shopId)
              : del.record_uuid;
          const delRes = await deleteProductCloud(resolvedUuid, parsed, shopId);
          if (delRes.ok) {
            await rawExecute("DELETE FROM pending_deletions WHERE id = $1;", [del.id]);
            console.log(`[V3Sync] Processed offline deletion for product ${resolvedUuid}`);
          }
        } else if (del.entity_type === "sales") {
          let parsed: any = {};
          try { parsed = JSON.parse(del.payload); } catch {}
          const invoiceNo = parsed.invoice_no || del.record_uuid;
          const saleId = parsed.sale_id;
          const delRes = await deleteSaleCloud(invoiceNo, saleId, shopId);
          if (delRes.ok) {
            await rawExecute("DELETE FROM pending_deletions WHERE id = $1;", [del.id]);
            console.log(`[V3Sync] Processed offline deletion for sale invoice ${invoiceNo}`);
          }
        } else if (del.entity_type === "customers") {
          let parsed: any = {};
          try { parsed = JSON.parse(del.payload); } catch {}
          const resolvedUuid =
            !isLegacySharedUuid(del.record_uuid)
              ? del.record_uuid
              : parsed.id
              ? toDeterministicUuid(2, Number(parsed.id), shopId)
              : del.record_uuid;
          const delRes = await deleteCustomerCloud(resolvedUuid, parsed, shopId);
          if (delRes.ok) {
            await rawExecute("DELETE FROM pending_deletions WHERE id = $1;", [del.id]);
            console.log(`[V3Sync] Processed offline deletion for customer ${resolvedUuid}`);
          }
        }
      }
    } catch (delSyncErr) {
      console.warn("[V3Sync] Offline pending deletions check skipped:", delSyncErr);
    }
  } catch (err: any) {
    summary.errors.push(`Products sync error: ${err?.message || err}`);
  }

  // 4. Sync Customers
  try {
    const customers = await db.select<any[]>("SELECT * FROM customers");
    for (const c of customers) {
      const custUuid = toDeterministicUuid(2, c.id, shopId);
      const payload = {
        id: c.id,
        name: c.name || "Customer",
        phone: c.phone || "",
        address: c.address || "",
        loyalty_points: c.loyalty_points || 0,
        dues: c.dues || 0,
      };

      await pushSyncOperation("customers", "INSERT", custUuid, payload, shopId);

      const { error: custErr } = await supabase.from("customers_cloud").upsert(
        {
          uuid: custUuid,
          shop_id: shopId,
          name: c.name || "Customer",
          phone: c.phone || "",
          address: c.address || "",
          loyalty_points: c.loyalty_points || 0,
          dues: c.dues || 0,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "uuid" }
      );

      if (custErr) {
        summary.errors.push(`customers_cloud: ${custErr.message}`);
      } else {
        summary.customersSynced++;
      }
    }
  } catch (err: any) {
    summary.errors.push(`Customers sync error: ${err?.message || err}`);
  }

  // 5. Sync Sales & Sale Items (Option 1: Immutable Invoices)
  try {
    const sales = await db.select<any[]>("SELECT * FROM sales");
    summary.localSalesFound = sales.length;
    console.log(`[V3Sync] Found ${sales.length} sales locally in SQLite.`);

    // 1-Query Check: Find which invoices are already permanently saved in Supabase
    const { data: existingSales, error: existingSalesErr } = await supabase
      .from("sales_cloud")
      .select("invoice_no")
      .eq("shop_id", shopId);

    if (existingSalesErr) {
      summary.errors.push(`sales_cloud check: ${existingSalesErr.message}`);
    }

    const existingInvoiceSet = new Set(
      (existingSales || []).map((row: any) => row.invoice_no)
    );

    for (const s of sales) {
      // Invoices are permanent accounting records: if already in cloud, leave untouched
      if (existingInvoiceSet.has(s.invoice_no)) {
        summary.salesSynced++;
        continue;
      }

      const saleUuid = toDeterministicUuid(3, s.id, shopId);
      const saleCounter = extractCounterFromInvoice(s.invoice_no, counterId);

      const payload = {
        id: s.id,
        invoice_no: s.invoice_no,
        counter_id: saleCounter,
        customer_name: s.customer_name || "Walk-in Customer",
        customer_phone: s.customer_phone || "",
        total_amount: s.total_amount || 0,
        discount: s.discount || 0,
        tax_amount: s.tax_amount || 0,
        grand_total: s.grand_total || 0,
        payment_mode: s.payment_mode || "Cash",
        created_at: s.created_at,
      };

      await pushSyncOperation("sales", "INSERT", saleUuid, payload, shopId, saleCounter);

      const { error: saleCloudErr } = await supabase.from("sales_cloud").upsert(
        {
          uuid: saleUuid,
          shop_id: shopId,
          counter_id: saleCounter,
          invoice_no: s.invoice_no,
          customer_name: s.customer_name || "Walk-in Customer",
          customer_phone: s.customer_phone || "",
          total_amount: s.total_amount || 0,
          discount: s.discount || 0,
          tax_amount: s.tax_amount || 0,
          grand_total: s.grand_total || 0,
          payment_mode: s.payment_mode || "Cash",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "uuid" }
      );

      if (!saleCloudErr) {
        summary.salesSynced++;

        try {
          const items = await db.select<any[]>(
            "SELECT * FROM sale_items WHERE sale_id = $1",
            [s.id]
          );

          for (const item of items) {
            const itemUuid = toDeterministicUuid(4, item.id, shopId);
            const productUuid = item.product_id
              ? productUuidMap.get(item.product_id) || toDeterministicUuid(1, item.product_id, shopId)
              : null;

            const { error: itemErr } = await supabase.from("sale_items_cloud").upsert(
              {
                uuid: itemUuid,
                sale_uuid: saleUuid,
                product_uuid: productUuid,
                product_name: item.product_name || "Item",
                barcode: item.barcode || "",
                price: item.price || 0,
                quantity: item.quantity || 1,
                total_price: item.total_price || 0,
              },
              { onConflict: "uuid" }
            );

            if (itemErr) {
              summary.errors.push(`sale_items_cloud: ${itemErr.message}`);
            } else {
              summary.saleItemsSynced++;
            }
          }
        } catch (itemErr: any) {
          console.warn(`[V3Sync] Failed syncing sale items for sale #${s.id}:`, itemErr?.message || itemErr);
        }
      } else {
        summary.errors.push(`sales_cloud: ${saleCloudErr.message}`);
      }
    }
  } catch (err: any) {
    summary.errors.push(`Sales sync error: ${err?.message || err}`);
  }

  const userSyncRes = await syncUsersToCloud(supabase, shopId, db);
  summary.usersSynced = userSyncRes.synced;
  if (userSyncRes.error) {
    summary.errors.push(userSyncRes.error);
  }

  summary.success = summary.errors.length === 0;
  return summary;
}

let backgroundSyncTimer: any = null;
let isSyncingBackground = false;

/**
 * Triggers a non-blocking debounced sync to Supabase in the background.
 * If offline or in demo mode, it finishes quietly without interrupting the POS UI.
 */
export function triggerV3Sync(delayMs = 1200): void {
  if (backgroundSyncTimer) {
    clearTimeout(backgroundSyncTimer);
  }
  backgroundSyncTimer = setTimeout(async () => {
    if (isSyncingBackground) return;
    isSyncingBackground = true;
    try {
      const lic = await getActiveLicense();
      if (lic.isDemo || lic.shopId === DEFAULT_SHOP_ID) {
        return;
      }
      await syncAllLocalDataToSupabase();
    } catch (err: any) {
      console.warn("[V3Sync] Background auto-sync skipped:", err?.message || err);
    } finally {
      isSyncingBackground = false;
    }
  }, delayMs);
}

export interface PullStoreResult {
  success: boolean;
  shopName: string;
  shopPhone?: string;
  productsCount: number;
  customersCount: number;
  salesCount: number;
  restoredOwner?: {
    id: number;
    username: string;
    fullname: string;
    phone_number: string;
  };
  error?: string;
}

function parsePaidDueAmounts(paymentMode: string | null | undefined, grandTotal: number): { paid: number; due: number } {
  const mode = (paymentMode || "").trim();
  const dueMatch = mode.match(/Due:\s*₹?\s*([\d.]+)/i);
  if (dueMatch && dueMatch[1]) {
    const due = Math.min(grandTotal, Math.max(0, parseFloat(dueMatch[1]) || 0));
    return { paid: Math.max(0, grandTotal - due), due };
  }
  if (/^(due|credit)$/i.test(mode)) {
    return { paid: 0, due: grandTotal };
  }
  return { paid: grandTotal, due: 0 };
}

/**
 * Downloads data for an activated store from Supabase cloud into local SQLite.
 * Clears old store's data first (including queues & purchases) so each store remains 100% isolated.
 */
export async function pullStoreDataFromCloud(shopId: string): Promise<PullStoreResult> {
  const result: PullStoreResult = {
    success: false,
    shopName: "Store",
    productsCount: 0,
    customersCount: 0,
    salesCount: 0,
  };

  const supabase = getSupabaseClient();
  if (!supabase || !isCloudSyncConfigured) {
    result.error = "Cloud sync is not configured.";
    return result;
  }

  try {
    // 1. Fetch shop identity from Supabase
    const { data: shopData, error: shopErr } = await supabase
      .from("shops")
      .select("shop_name, owner_phone")
      .eq("id", shopId)
      .limit(1);

    if (shopErr || !shopData || shopData.length === 0) {
      result.error = shopErr ? shopErr.message : "Shop not found in cloud.";
      return result;
    }

    result.shopName = shopData[0].shop_name;
    result.shopPhone = shopData[0].owner_phone || undefined;

    // 2. Clear old store's local SQLite tables & queues silently so no cross-store residue remains
    const clearTables = [
      "DELETE FROM sync_jobs;",
      "DELETE FROM pending_deletions;",
      "DELETE FROM sale_items;",
      "DELETE FROM sales;",
      "DELETE FROM purchase_items;",
      "DELETE FROM purchases;",
      "DELETE FROM suppliers;",
      "DELETE FROM products;",
      "DELETE FROM customers;",
    ];
    for (const stmt of clearTables) {
      try {
        await rawExecute(stmt);
      } catch {}
    }
    try {
      await rawExecute(
        "DELETE FROM sqlite_sequence WHERE name IN ('products', 'sales', 'sale_items', 'customers', 'purchases', 'purchase_items', 'suppliers', 'sync_jobs', 'pending_deletions');"
      );
    } catch {}

    // 3. Fetch products belonging strictly to this shop
    const { data: cloudProducts, error: prodErr } = await supabase
      .from("products_cloud")
      .select("*")
      .eq("shop_id", shopId)
      .eq("is_deleted", false)
      .order("created_at", { ascending: true });

    if (prodErr) {
      result.error = `Products pull error: ${prodErr.message}`;
      return result;
    }

    const restoredProductMap = new Map<string, { id: number; batch_no: string | null; mrp: number }>();

    if (cloudProducts && cloudProducts.length > 0) {
      const uniqueMap = new Map<string, any>();

      for (const p of cloudProducts) {
        const key =
          p.barcode && String(p.barcode).trim()
            ? `barcode:${String(p.barcode).trim().toLowerCase()}`
            : `name:${String(p.name || "").trim().toLowerCase()}`;
        uniqueMap.set(key, p);
      }

      const cleanProducts = Array.from(uniqueMap.values());

      for (const p of cleanProducts) {
        const insertProd = await rawExecute(
          `INSERT INTO products (cloud_uuid, barcode, name, batch_no, mrp, price, cost_price, stock, hsn_code, reorder_threshold, gst_rate, category, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            p.uuid,
            p.barcode || null,
            p.name,
            p.batch_no || null,
            Number(p.mrp) || 0,
            Number(p.price) || 0,
            Number(p.cost_price) || 0,
            Number(p.stock) || 0,
            p.hsn_code || null,
            Number(p.reorder_threshold) || 0,
            Number(p.gst_rate) || 0,
            p.category || "General",
            p.created_at || new Date().toISOString(),
          ]
        );
        if (insertProd.lastInsertId && p.uuid) {
          restoredProductMap.set(p.uuid, {
            id: Number(insertProd.lastInsertId),
            batch_no: p.batch_no || null,
            mrp: Number(p.mrp) || 0,
          });
        }
      }
      result.productsCount = cleanProducts.length;
    }

    // 4. Fetch customers belonging strictly to this shop
    const { data: cloudCustomers, error: custErr } = await supabase
      .from("customers_cloud")
      .select("*")
      .eq("shop_id", shopId)
      .eq("is_deleted", false);

    if (custErr) {
      result.error = `Customers pull error: ${custErr.message}`;
      return result;
    }

    const customerByPhone = new Map<string, number>();
    const customerByName = new Map<string, number>();

    if (cloudCustomers && cloudCustomers.length > 0) {
      const uniqueCustMap = new Map<string, any>();

      for (const c of cloudCustomers) {
        const cleanPhone = c.phone ? String(c.phone).trim() : "";
        const cleanName = c.name ? String(c.name).trim() : "Customer";
        const key = cleanPhone
          ? `phone:${cleanPhone}`
          : `name:${cleanName.toLowerCase()}`;

        const prev = uniqueCustMap.get(key);
        if (!prev) {
          uniqueCustMap.set(key, {
            ...c,
            name: cleanName,
            phone: cleanPhone || null,
            address: c.address ? String(c.address).trim() : null,
            loyalty_points: Number(c.loyalty_points) || 0,
            dues: Number(c.dues) || 0,
          });
        } else {
          const currAddr = c.address ? String(c.address).trim() : "";
          const prevAddr = prev.address ? String(prev.address).trim() : "";
          uniqueCustMap.set(key, {
            ...prev,
            name: prev.name || cleanName,
            address: currAddr || prevAddr || null,
            loyalty_points: Math.max(Number(prev.loyalty_points) || 0, Number(c.loyalty_points) || 0),
            dues: Math.max(Number(prev.dues) || 0, Number(c.dues) || 0),
            created_at:
              c.created_at && prev.created_at && String(c.created_at) < String(prev.created_at)
                ? c.created_at
                : prev.created_at || c.created_at,
          });
        }
      }

      const cleanCustomers = Array.from(uniqueCustMap.values());

      for (const c of cleanCustomers) {
        const insertCust = await rawExecute(
          `INSERT INTO customers (name, phone, address, loyalty_points, dues, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            c.name,
            c.phone || null,
            c.address || null,
            Number(c.loyalty_points) || 0,
            Number(c.dues) || 0,
            c.created_at || new Date().toISOString(),
          ]
        );
        const custId = Number(insertCust.lastInsertId) || 0;
        if (custId > 0) {
          if (c.phone && String(c.phone).trim()) {
            customerByPhone.set(String(c.phone).trim(), custId);
          }
          if (c.name && String(c.name).trim()) {
            customerByName.set(String(c.name).trim().toLowerCase(), custId);
          }
        }
      }
      result.customersCount = cleanCustomers.length;
    }

    // 5. Fetch sales belonging strictly to this shop
    const { data: cloudSales, error: salesErr } = await supabase
      .from("sales_cloud")
      .select("*")
      .eq("shop_id", shopId)
      .eq("is_deleted", false)
      .order("created_at", { ascending: true });

    if (salesErr) {
      result.error = `Sales pull error: ${salesErr.message}`;
      return result;
    }

    if (cloudSales && cloudSales.length > 0) {
      for (const s of cloudSales) {
        const phoneKey = (s.customer_phone || "").trim();
        const nameKey = (s.customer_name || "").trim().toLowerCase();
        const matchedCustomerId =
          (phoneKey ? customerByPhone.get(phoneKey) : undefined) ||
          (nameKey && nameKey !== "walk-in customer" ? customerByName.get(nameKey) : undefined) ||
          null;
        const saleCounter = s.counter_id || extractCounterFromInvoice(s.invoice_no, "C1");
        const grandTotal = Number(s.grand_total) || 0;
        const { paid, due } = parsePaidDueAmounts(s.payment_mode, grandTotal);

        const insertRes = await rawExecute(
          `INSERT INTO sales (invoice_no, customer_name, customer_phone, customer_id, counter_id, total_amount, discount, tax_amount, grand_total, paid_amount, due_amount, payment_mode, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            s.invoice_no,
            s.customer_name || "Walk-in Customer",
            s.customer_phone || "",
            matchedCustomerId,
            saleCounter,
            Number(s.total_amount) || 0,
            Number(s.discount) || 0,
            Number(s.tax_amount) || 0,
            grandTotal,
            paid,
            due,
            s.payment_mode || "Cash",
            s.created_at || new Date().toISOString(),
          ]
        );

        const newSaleId = insertRes.lastInsertId;

        if (newSaleId && s.uuid) {
          const { data: cloudItems, error: itemsErr } = await supabase
            .from("sale_items_cloud")
            .select("*")
            .eq("sale_uuid", s.uuid);

          if (itemsErr) {
            console.warn(`[V3Sync] Failed pulling sale items for ${s.invoice_no}:`, itemsErr.message);
          } else if (cloudItems && cloudItems.length > 0) {
            for (const item of cloudItems) {
              const matchedProduct = item.product_uuid
                ? restoredProductMap.get(item.product_uuid)
                : undefined;

              await rawExecute(
                `INSERT INTO sale_items (sale_id, product_id, invoice_no, product_name, barcode, batch_no, price, quantity, total_price, mrp)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
                [
                  newSaleId,
                  matchedProduct?.id ?? null,
                  s.invoice_no,
                  item.product_name,
                  item.barcode || "",
                  matchedProduct?.batch_no ?? null,
                  Number(item.price) || 0,
                  Number(item.quantity) || 1,
                  Number(item.total_price) || 0,
                  matchedProduct?.mrp ?? Number(item.price) ?? 0,
                ]
              );
            }
          }
        }
      }
      result.salesCount = cloudSales.length;
    }

    // Update active local store name so invoices & receipts reflect the activated store
    try {
      await rawExecute(
        "UPDATE stores SET name = $1, phone = COALESCE(NULLIF($2, ''), phone), updated_at = CURRENT_TIMESTAMP WHERE id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)",
        [result.shopName, result.shopPhone || ""]
      );
    } catch {}

    // 6. Sync store users table between Supabase (`public.users`) and local SQLite (`users`)
    try {
      const db = await getDb();
      const storeRows = await db.select<{ id: number }[]>(
        "SELECT id FROM stores ORDER BY id ASC LIMIT 1"
      );
      const localStoreId = storeRows?.[0]?.id ?? null;

      const { data: cloudUsers, error: cloudUsersErr } = await supabase
        .from("users")
        .select("id, username, password, fullname, role, phone_number, store_id, is_active, created_at, updated_at")
        .eq("store_id", shopId)
        .eq("role", "admin")
        .order("created_at", { ascending: true });

      if (!cloudUsersErr && cloudUsers && cloudUsers.length > 0) {
        await rawExecute("DELETE FROM users;");
        let firstInsertedId = 1;
        let primaryInsertedId: number | null = null;
        const primary = cloudUsers.find((cu: any) => cu.is_active !== false) || cloudUsers[0];
        for (const cu of cloudUsers) {
          const cleanUsername = String(cu.username || "admin").trim().toLowerCase();
          const cleanFullname = String(cu.fullname || cleanUsername || "Shop Owner").trim();
          const cleanPhone = String(cu.phone_number || "").trim();
          const ins = await rawExecute(
            `INSERT INTO users (username, password, fullname, role, phone_number, store_id, is_active, created_at, updated_at)
             VALUES ($1, $2, $3, 'admin', $4, $5, $6, $7, $8)`,
            [
              cleanUsername,
              String(cu.password || "admin"),
              cleanFullname,
              cleanPhone,
              localStoreId,
              cu.is_active === false ? 0 : 1,
              cu.created_at || new Date().toISOString(),
              cu.updated_at || new Date().toISOString(),
            ]
          );
          const insertedId = Number(ins.lastInsertId) || firstInsertedId;
          if (cu === cloudUsers[0]) firstInsertedId = insertedId;
          if (cu === primary) primaryInsertedId = insertedId;
        }

        const primaryUsername = String(primary.username || "admin").trim().toLowerCase();
        const primaryFullname = String(primary.fullname || primaryUsername || "Shop Owner").trim();
        const primaryPhone = String(primary.phone_number || "").trim();
        if (typeof localStorage !== "undefined") {
          localStorage.setItem("pos_last_username", primaryUsername);
        }
        result.restoredOwner = {
          id: primaryInsertedId ?? firstInsertedId,
          username: primaryUsername,
          fullname: primaryFullname,
          phone_number: primaryPhone,
        };
      } else if (!cloudUsersErr && (!cloudUsers || cloudUsers.length === 0)) {
        // First time this store activates: push local owner account up to Supabase `public.users`
        await syncUsersToCloud(supabase, shopId, db);
      }
    } catch (userSyncErr: any) {
      console.warn("[V3Sync] Cloud users restore skipped:", userSyncErr?.message || userSyncErr);
    }

    notifyDbUpdated("all");
    result.success = true;
    return result;
  } catch (err: any) {
    result.error = err?.message || String(err);
    return result;
  }
}

