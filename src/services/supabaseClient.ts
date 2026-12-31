
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const anonKey = (
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    import.meta.env.VITE_SUPABASE_ANON_KEY
)?.trim();

export const isCloudSyncConfigured = Boolean(
    url &&
    anonKey &&
    url.startsWith("https://") &&
    !url.includes("your-project-ref")
);

let client: SupabaseClient | null = null;
let overrideLicenseHeaderKey: string | null = null;

/**
 * Sets or clears the in-memory license header used for tenant-scoped Supabase RLS requests.
 */
export function setActiveLicenseHeaderKey(licenseKey: string | null): void {
    const clean = licenseKey ? licenseKey.trim().toUpperCase() : "";
    overrideLicenseHeaderKey = clean || null;
}

function getEffectiveLicenseHeaderKey(): string | null {
    if (overrideLicenseHeaderKey) {
        return overrideLicenseHeaderKey;
    }
    if (typeof localStorage !== "undefined") {
        const stored = localStorage.getItem("active_store_license_key");
        if (stored && stored.trim()) {
            return stored.trim().toUpperCase();
        }
    }
    return null;
}

export function getSupabaseClient(): SupabaseClient | null {
    if (!isCloudSyncConfigured) {
        return null;
    }

    if (!client) {
        client = createClient(url!, anonKey!, {
            auth: {
                persistSession: true,
                autoRefreshToken: true,
                detectSessionInUrl: false,
            },
            global: {
                fetch: (input, init) => {
                    const headers = new Headers(init?.headers || {});
                    const licenseKey = getEffectiveLicenseHeaderKey();
                    if (licenseKey) {
                        headers.set("x-shop-license", licenseKey);
                    }
                    return fetch(input, { ...init, headers });
                },
            },
        });
    }

    return client;
}
