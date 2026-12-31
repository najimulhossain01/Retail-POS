import { getSupabaseClient, isCloudSyncConfigured } from "./supabaseClient";
import { triggerV3Sync } from "./v3SyncService";

export { isCloudSyncConfigured };
export const supabase = getSupabaseClient();

export const DB_UPDATED_EVENT = "retail_sathi_db_updated";

/**
 * Dispatch an event to notify active React components that local SQLite data has been updated.
 */
export function notifyDbUpdated(table = "all"): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(DB_UPDATED_EVENT, { detail: { table, timestamp: Date.now() } })
    );
  }
}

/**
 * Legacy single-tenant sync stubs kept only for API compatibility.
 * Cloud synchronization now runs exclusively through multi-tenant v3SyncService.ts.
 */
export async function processSyncJobs(): Promise<boolean> {
  return false;
}

export async function pullDataFromCloud(): Promise<void> {
  // No-op: replaced by shop-isolated v3SyncService.pullStoreDataFromCloud()
}

export async function pullUsersFromCloud(): Promise<void> {
  // No-op
}

export function triggerSync(delayMs = 250): void {
  triggerV3Sync(delayMs);
}
