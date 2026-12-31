import { getDb } from "./database";
import {
  getSupabaseClient,
  isCloudSyncConfigured,
  setActiveLicenseHeaderKey,
} from "./supabaseClient";
import {
  getCounterIdSync,
  ensureDeviceSettingsTable,
  SINGLE_COUNTER_ID,
} from "./deviceSettingsService";
import { generateUuid } from "../utils/uuid";

export interface StoreLicenseInfo {
  shopId: string;
  licenseKey: string;
  shopName: string;
  ownerName?: string;
  ownerPhone?: string;
  plan: string;
  maxCounters: number;
  isActive: boolean;
  expiresAt?: string | null;
  activatedAt?: string | null;
  isDemo?: boolean;
}

export const DEFAULT_DEMO_LICENSE: StoreLicenseInfo = {
  shopId: "00000000-0000-0000-0000-000000000001",
  licenseKey: "RS-DEMO-LICENSE-2026",
  shopName: "Main Retail Store",
  ownerName: "Store Owner",
  plan: "starter",
  maxCounters: 1,
  isActive: true,
  expiresAt: null,
  isDemo: true,
};

const STORAGE_KEYS = {
  shopId: "active_store_shop_id",
  licenseKey: "active_store_license_key",
  shopName: "active_store_shop_name",
  plan: "active_store_plan",
  maxCounters: "active_store_max_counters",
  expiresAt: "active_store_expires_at",
  isActive: "active_store_is_active",
  machineFingerprint: "device_machine_fingerprint",
};

function syncExpiresAtStorage(expiresAt?: string | null): void {
  if (typeof localStorage === "undefined") return;
  if (expiresAt && expiresAt.trim()) {
    localStorage.setItem(STORAGE_KEYS.expiresAt, expiresAt.trim());
  } else {
    localStorage.removeItem(STORAGE_KEYS.expiresAt);
  }
}

/**
 * Returns or creates a stable device fingerprint persisted in SQLite device_settings and localStorage.
 */
export async function getOrCreateMachineFingerprint(): Promise<string> {
  const fromStorage =
    typeof localStorage !== "undefined"
      ? localStorage.getItem(STORAGE_KEYS.machineFingerprint)?.trim()
      : null;

  try {
    const db = await getDb();
    await ensureDeviceSettingsTable(db);
    const rows = await db.select<{ value: string | null }[]>(
      "SELECT value FROM device_settings WHERE key = 'device_machine_fingerprint' LIMIT 1"
    );
    const dbVal = rows[0]?.value?.trim();
    const resolved = dbVal || fromStorage || generateUuid();

    if (!dbVal) {
      await db.execute(
        `INSERT INTO device_settings (key, value, updated_at)
         VALUES ($1, $2, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP;`,
        ["device_machine_fingerprint", resolved]
      );
    }
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_KEYS.machineFingerprint, resolved);
    }
    return resolved;
  } catch {
    if (fromStorage) return fromStorage;
    const fallback = generateUuid();
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_KEYS.machineFingerprint, fallback);
    }
    return fallback;
  }
}

/**
 * Checks whether a timestamp string represents an expired license.
 */
export function isLicenseExpired(expiresAt?: string | null): boolean {
  if (!expiresAt) return false;
  const expiry = new Date(expiresAt);
  return !isNaN(expiry.getTime()) && expiry.getTime() < Date.now();
}

function syncLicenseToLocalStorage(license: StoreLicenseInfo): void {
  const effectiveActive = !license.isDemo && license.isActive !== false && !isLicenseExpired(license.expiresAt);
  setActiveLicenseHeaderKey(effectiveActive ? license.licenseKey : null);
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(STORAGE_KEYS.shopId, license.shopId);
  localStorage.setItem(STORAGE_KEYS.licenseKey, license.licenseKey);
  localStorage.setItem(STORAGE_KEYS.shopName, license.shopName);
  localStorage.setItem(STORAGE_KEYS.plan, license.plan);
  localStorage.setItem(STORAGE_KEYS.maxCounters, String(license.maxCounters));
  localStorage.setItem(STORAGE_KEYS.isActive, String(license.isActive !== false));
  syncExpiresAtStorage(license.expiresAt);
}

async function persistActiveLicense(license: StoreLicenseInfo): Promise<void> {
  try {
    const db = await getDb();
    await ensureDeviceSettingsTable(db);
    const settingsToSave = [
      ["active_store_shop_id", license.shopId],
      ["active_store_license_key", license.licenseKey],
      ["active_store_shop_name", license.shopName],
      ["active_store_plan", license.plan],
      ["active_store_max_counters", String(license.maxCounters)],
      ["active_store_expires_at", license.expiresAt || ""],
      ["active_store_is_active", String(license.isActive !== false)],
    ];

    for (const [k, v] of settingsToSave) {
      await db.execute(
        `INSERT INTO device_settings (key, value, updated_at)
         VALUES ($1, $2, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP;`,
        [k, v]
      );
    }
  } catch (err) {
    console.warn("[LicenseService] Failed to persist license to SQLite:", err);
  }
  syncLicenseToLocalStorage(license);
}

/**
 * Synchronous snapshot of the active store license from localStorage.
 * Falls back to demo license if not yet activated.
 */
export function getActiveLicenseSync(): StoreLicenseInfo {
  if (typeof localStorage === "undefined") {
    return DEFAULT_DEMO_LICENSE;
  }

  const storedId = localStorage.getItem(STORAGE_KEYS.shopId);
  const storedKey = localStorage.getItem(STORAGE_KEYS.licenseKey);
  const storedName = localStorage.getItem(STORAGE_KEYS.shopName);

  if (storedId && storedKey) {
    const isDemo = storedKey === DEFAULT_DEMO_LICENSE.licenseKey;
    const expiresAt = localStorage.getItem(STORAGE_KEYS.expiresAt) || null;
    const isActive = localStorage.getItem(STORAGE_KEYS.isActive) !== "false";
    setActiveLicenseHeaderKey(!isDemo && isActive && !isLicenseExpired(expiresAt) ? storedKey : null);
    return {
      shopId: storedId,
      licenseKey: storedKey,
      shopName: storedName || "Active Retail Store",
      plan: localStorage.getItem(STORAGE_KEYS.plan) || "starter",
      maxCounters: Number(localStorage.getItem(STORAGE_KEYS.maxCounters)) || 1,
      isActive,
      expiresAt,
      isDemo,
    };
  }

  setActiveLicenseHeaderKey(null);
  return DEFAULT_DEMO_LICENSE;
}

/**
 * Asynchronously loads the active store license from local SQLite (device_settings).
 * Syncs the in-memory/localStorage cache and the Supabase tenant header.
 */
export async function getActiveLicense(): Promise<StoreLicenseInfo> {
  try {
    const db = await getDb();
    const rows = await db.select<{ key: string; value: string | null }[]>(
      "SELECT key, value FROM device_settings WHERE key LIKE 'active_store_%'"
    );

    const map: Record<string, string> = {};
    for (const r of rows) {
      if (r.value) map[r.key] = r.value;
    }

    if (map["active_store_shop_id"] && map["active_store_license_key"]) {
      const isDemo = map["active_store_license_key"] === DEFAULT_DEMO_LICENSE.licenseKey;
      const isActive = map["active_store_is_active"] !== "false";
      const license: StoreLicenseInfo = {
        shopId: map["active_store_shop_id"],
        licenseKey: map["active_store_license_key"],
        shopName: map["active_store_shop_name"] || "Active Retail Store",
        plan: map["active_store_plan"] || "starter",
        maxCounters: Number(map["active_store_max_counters"]) || 1,
        isActive,
        expiresAt: map["active_store_expires_at"] || null,
        isDemo,
      };

      syncLicenseToLocalStorage(license);

      return license;
    }
  } catch (err) {
    console.warn("[LicenseService] Failed to load license from SQLite:", err);
  }

  return getActiveLicenseSync();
}

function isRpcUnavailable(error: any): boolean {
  const code = String(error?.code || "").toUpperCase();
  const msg = String(error?.message || "").toLowerCase();
  return (
    code === "PGRST202" ||
    code === "42883" ||
    msg.includes("could not find the function") ||
    msg.includes("schema cache")
  );
}

type CloudCheckReason =
  | "active"
  | "deactivated"
  | "expired"
  | "not_found"
  | "counter_limit"
  | "network_error"
  | "error";

interface CloudLicenseCheckResult {
  ok: boolean;
  reason: CloudCheckReason;
  message?: string;
  shop?: any;
}

export interface LicenseVerificationResult {
  license: StoreLicenseInfo;
  checkedOnline: boolean;
  valid: boolean;
  status: "demo" | "active" | "deactivated" | "expired" | "offline" | "error";
  message?: string;
}

function isNetworkLikeError(err: any): boolean {
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("err_internet_disconnected") ||
    msg.includes("timeout") ||
    msg.includes("econnrefused")
  );
}

function classifyRejectedMessage(msg: string): CloudCheckReason {
  const lower = msg.toLowerCase();
  if (lower.includes("deactivated")) return "deactivated";
  if (lower.includes("expired")) return "expired";
  if (lower.includes("not found")) return "not_found";
  if (lower.includes("already bound") || lower.includes("counter limit")) return "counter_limit";
  return "error";
}

function toStoreLicenseInfo(shop: any): StoreLicenseInfo {
  return {
    shopId: shop.id,
    licenseKey: shop.license_key,
    shopName: shop.shop_name,
    ownerName: shop.owner_name || "",
    ownerPhone: shop.owner_phone || "",
    plan: shop.plan || "starter",
    maxCounters: Math.max(1, Number(shop.max_counters) || 1),
    isActive: shop.is_active !== false,
    expiresAt: shop.expires_at || null,
    activatedAt: shop.activated_at || new Date().toISOString(),
    isDemo: false,
  };
}

async function queryCloudLicense(
  supabase: any,
  cleanKey: string,
  previousLicense: StoreLicenseInfo,
  options: { registerCounterOnFallback?: boolean } = {}
): Promise<CloudLicenseCheckResult> {
  const restoreHeader = () => syncLicenseToLocalStorage(previousLicense);
  const counterId = getCounterIdSync() || SINGLE_COUNTER_ID;
  const fingerprint = await getOrCreateMachineFingerprint();

  // 1. Prefer server-side RPC (SECURITY DEFINER; can distinguish deactivated/expired/not_found cleanly under RLS)
  const { data: rpcData, error: rpcError } = await supabase.rpc(
    "verify_and_activate_license",
    {
      p_license_key: cleanKey,
      p_counter_id: counterId,
      p_machine_fingerprint: fingerprint,
    }
  );

  if (!rpcError && rpcData) {
    if (rpcData.ok === false) {
      const errMsg = rpcData.error || "License verification failed.";
      return { ok: false, reason: classifyRejectedMessage(errMsg), message: errMsg };
    }
    if (rpcData.shop) {
      return { ok: true, reason: "active", shop: rpcData.shop };
    }
  } else if (rpcError && !isRpcUnavailable(rpcError)) {
    if (isNetworkLikeError(rpcError)) {
      return { ok: false, reason: "network_error", message: rpcError.message };
    }
    return {
      ok: false,
      reason: "error",
      message: `License verification failed: ${rpcError.message}`,
    };
  }

  // 2. Fallback to direct table lookup when RPC migration has not yet been applied
  setActiveLicenseHeaderKey(cleanKey);

  const { data, error } = await supabase
    .from("shops")
    .select("id, license_key, shop_name, owner_name, owner_phone, plan, max_counters, is_active, activated_at, expires_at")
    .eq("license_key", cleanKey)
    .limit(1);

  if (error) {
    restoreHeader();
    if (isNetworkLikeError(error)) {
      return { ok: false, reason: "network_error", message: error.message };
    }
    return { ok: false, reason: "error", message: `License verification failed: ${error.message}` };
  }

  if (!data || data.length === 0) {
    restoreHeader();
    return {
      ok: false,
      reason: "not_found",
      message: `License key "${cleanKey}" not found or deactivated. Please verify with your software provider.`,
    };
  }

  const shop = data[0];

  if (shop.is_active === false) {
    restoreHeader();
    return {
      ok: false,
      reason: "deactivated",
      shop,
      message: `Store "${shop.shop_name}" is currently deactivated. Please contact support.`,
    };
  }

  if (isLicenseExpired(shop.expires_at)) {
    const expiry = new Date(shop.expires_at);
    restoreHeader();
    return {
      ok: false,
      reason: "expired",
      shop,
      message: `License expired on ${expiry.toLocaleDateString()}. Please renew your license.`,
    };
  }

  const maxCounters = Math.max(1, Number(shop.max_counters) || 1);

  try {
    const { data: activeCounters } = await supabase
      .from("counters")
      .select("id, counter_id, machine_fingerprint, is_active")
      .eq("shop_id", shop.id)
      .eq("is_active", true);

    const rows = activeCounters || [];
    const ownCounterRow = rows.find(
      (r: any) =>
        r.counter_id === counterId &&
        (!r.machine_fingerprint || r.machine_fingerprint === fingerprint)
    );
    const otherBoundCounters = rows.filter(
      (r: any) => r.counter_id !== counterId && r.machine_fingerprint && r.machine_fingerprint !== fingerprint
    );
    const foreignSameCounter = rows.find(
      (r: any) =>
        r.counter_id === counterId &&
        r.machine_fingerprint &&
        r.machine_fingerprint !== fingerprint
    );

    if (foreignSameCounter && otherBoundCounters.length + 1 >= maxCounters && rows.length >= maxCounters) {
      restoreHeader();
      return {
        ok: false,
        reason: "counter_limit",
        message: `Counter "${counterId}" for "${shop.shop_name}" is already bound to another terminal (limit: ${maxCounters}).`,
      };
    }

    if (!ownCounterRow && rows.length >= maxCounters) {
      restoreHeader();
      return {
        ok: false,
        reason: "counter_limit",
        message: `Counter limit (${maxCounters}) reached for "${shop.shop_name}". Contact your software provider to add or reset a counter.`,
      };
    }

    if (options.registerCounterOnFallback) {
      await supabase.from("counters").upsert(
        {
          shop_id: shop.id,
          counter_id: counterId,
          machine_fingerprint: fingerprint,
          last_seen_at: new Date().toISOString(),
          is_active: true,
        },
        { onConflict: "shop_id,counter_id" }
      );

      await supabase
        .from("shops")
        .update({ activated_at: new Date().toISOString() })
        .eq("id", shop.id)
        .is("activated_at", null);
    }
  } catch (cErr: any) {
    console.warn("[LicenseService] Counter check warning:", cErr?.message || cErr);
  }

  return { ok: true, reason: "active", shop };
}

async function syncRevokedLicenseIfMatching(
  cleanKey: string,
  previousLicense: StoreLicenseInfo,
  check: CloudLicenseCheckResult
): Promise<StoreLicenseInfo | null> {
  if (previousLicense.isDemo || previousLicense.licenseKey.trim().toUpperCase() !== cleanKey) {
    return null;
  }

  if (check.reason === "deactivated" || check.reason === "not_found") {
    const updated: StoreLicenseInfo = {
      ...previousLicense,
      ...(check.shop ? toStoreLicenseInfo(check.shop) : {}),
      isActive: false,
    };
    await persistActiveLicense(updated);
    return updated;
  }

  if (check.reason === "expired") {
    const resolvedExpiry =
      check.shop?.expires_at ||
      (isLicenseExpired(previousLicense.expiresAt)
        ? previousLicense.expiresAt
        : new Date(Date.now() - 1000).toISOString());
    const updated: StoreLicenseInfo = {
      ...previousLicense,
      ...(check.shop ? toStoreLicenseInfo(check.shop) : {}),
      expiresAt: resolvedExpiry,
      isActive: false,
    };
    await persistActiveLicense(updated);
    return updated;
  }

  return null;
}

/**
 * Checks the live Supabase license status for the currently activated store without
 * wiping or overwriting local SQLite sales, inventory, or purchase data.
 */
export async function refreshActiveLicenseStatus(): Promise<LicenseVerificationResult> {
  const current = await getActiveLicense();
  if (current.isDemo) {
    return {
      license: current,
      checkedOnline: false,
      valid: false,
      status: "demo",
      message: "Running in Demo Mode. Enter a store license key to activate cloud binding.",
    };
  }

  const supabase = getSupabaseClient();
  const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;
  if (!supabase || !isCloudSyncConfigured || !isOnline) {
    const expired = isLicenseExpired(current.expiresAt);
    const localStatus = expired ? "expired" : !current.isActive ? "deactivated" : "offline";
    return {
      license: current,
      checkedOnline: false,
      valid: localStatus === "offline",
      status: localStatus,
      message:
        localStatus === "offline"
          ? "Offline — showing cached local license status."
          : localStatus === "expired"
          ? "License expired (cached status). Connect to the internet to verify renewal."
          : "License is marked deactivated locally. Connect to the internet to re-verify.",
    };
  }

  try {
    const cleanKey = current.licenseKey.trim().toUpperCase();
    const check = await queryCloudLicense(supabase, cleanKey, current, {
      registerCounterOnFallback: false,
    });

    if (check.ok && check.shop) {
      const refreshed = toStoreLicenseInfo(check.shop);
      await persistActiveLicense(refreshed);
      return {
        license: refreshed,
        checkedOnline: true,
        valid: true,
        status: "active",
        message: `✓ License verified for "${refreshed.shopName}" (${refreshed.plan} plan).`,
      };
    }

    if (check.reason === "network_error") {
      syncLicenseToLocalStorage(current);
      const expired = isLicenseExpired(current.expiresAt);
      return {
        license: current,
        checkedOnline: false,
        valid: !expired && current.isActive,
        status: expired ? "expired" : !current.isActive ? "deactivated" : "offline",
        message: "Could not reach Supabase right now — showing cached local license status.",
      };
    }

    const revoked = await syncRevokedLicenseIfMatching(cleanKey, current, check);
    const resultingLicense = revoked || current;
    const status =
      check.reason === "expired"
        ? "expired"
        : check.reason === "deactivated" || check.reason === "not_found"
        ? "deactivated"
        : "error";

    return {
      license: resultingLicense,
      checkedOnline: true,
      valid: false,
      status,
      message: check.message || "License verification failed.",
    };
  } catch (err: any) {
    syncLicenseToLocalStorage(current);
    return {
      license: current,
      checkedOnline: false,
      valid: false,
      status: "error",
      message: `Unexpected verification error: ${err?.message || err}`,
    };
  }
}

/**
 * Verifies a license key against Supabase cloud and binds this POS terminal to the store.
 */
export async function activateLicense(
  rawLicenseKey: string
): Promise<{ success: boolean; message: string; license?: StoreLicenseInfo }> {
  const cleanKey = (rawLicenseKey || "").trim().toUpperCase();
  if (!cleanKey) {
    return { success: false, message: "Please enter a valid license key." };
  }

  const supabase = getSupabaseClient();
  if (!supabase || !isCloudSyncConfigured) {
    return {
      success: false,
      message: "Supabase connection is not configured. Check VITE_SUPABASE_URL in .env.local.",
    };
  }

  const previousLicense = await getActiveLicense();

  try {
    const check = await queryCloudLicense(supabase, cleanKey, previousLicense, {
      registerCounterOnFallback: true,
    });

    if (!check.ok || !check.shop) {
      await syncRevokedLicenseIfMatching(cleanKey, previousLicense, check);
      return {
        success: false,
        message: check.message || "License verification failed.",
      };
    }

    const activatedLicense = toStoreLicenseInfo(check.shop);
    await persistActiveLicense(activatedLicense);

    return {
      success: true,
      message: `✓ License successfully activated for "${activatedLicense.shopName}"!`,
      license: activatedLicense,
    };
  } catch (err: any) {
    syncLicenseToLocalStorage(previousLicense);
    return { success: false, message: `Unexpected error: ${err?.message || err}` };
  }
}

