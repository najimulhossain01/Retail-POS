import { fetchProducts } from "../features/inventory/services/inventoryService";
import { fetchCustomers } from "../features/customers/services/customerService";

export interface AppNotification {
    id: string;
    type: "warning" | "info" | "danger";
    title: string;
    message: string;
    timestamp: string;
    category: "Stock Alert" | "Customer Due" | "System";
}

const CLEARED_NOTIFICATIONS_KEY = "cleared_notification_ids";

export function getClearedNotificationIds(): string[] {
    try {
        if (typeof localStorage !== "undefined") {
            const saved = localStorage.getItem(CLEARED_NOTIFICATIONS_KEY);
            if (saved) {
                const parsed = JSON.parse(saved);
                if (Array.isArray(parsed)) return parsed;
            }
        }
    } catch (err) {
        console.error("Failed to read cleared notification IDs from localStorage:", err);
    }
    return [];
}

export function saveClearedNotificationIds(ids: string[]): void {
    try {
        if (typeof localStorage !== "undefined") {
            localStorage.setItem(CLEARED_NOTIFICATIONS_KEY, JSON.stringify(ids));
        }
    } catch (err) {
        console.error("Failed to save cleared notification IDs to localStorage:", err);
    }
}

export function addClearedNotificationId(id: string): string[] {
    const current = new Set(getClearedNotificationIds());
    current.add(id);
    const updatedList = Array.from(current);
    saveClearedNotificationIds(updatedList);
    return updatedList;
}

export function addClearedNotificationIds(ids: string[]): string[] {
    const current = new Set(getClearedNotificationIds());
    ids.forEach((id) => current.add(id));
    const updatedList = Array.from(current);
    saveClearedNotificationIds(updatedList);
    return updatedList;
}

/**
 * Drops dismissed IDs that are no longer active so future recurrences (e.g. an item
 * restocked and later running low/out of stock again) will re-notify cleanly.
 */
export function pruneClearedNotificationIds(activeIds: Set<string>): string[] {
    const current = getClearedNotificationIds();
    const stillActive = current.filter((id) => activeIds.has(id));
    if (stillActive.length !== current.length) {
        saveClearedNotificationIds(stillActive);
    }
    return stillActive;
}

export async function fetchSystemNotifications(): Promise<AppNotification[]> {
    const notifications: AppNotification[] = [];
    let fetchSucceeded = false;

    try {
        const [products, customers] = await Promise.all([
            fetchProducts(),
            fetchCustomers(),
        ]);

        const nowTime = new Date().toLocaleTimeString("en-IN", {
            hour: "2-digit",
            minute: "2-digit",
        });

        // 1. Check Out-of-Stock & Low-Stock Products (null-safe threshold check)
        for (const p of products) {
            const stock = Number(p.stock) || 0;
            const threshold = Math.max(0, Number(p.reorder_threshold) || 0);
            const isOutOfStock = stock <= 0;
            const isLowStock = !isOutOfStock && threshold > 0 && stock <= threshold;

            if (!isOutOfStock && !isLowStock) continue;

            notifications.push({
                id: isOutOfStock ? `stock-${p.id}-out` : `stock-${p.id}-low`,
                type: isOutOfStock ? "danger" : "warning",
                title: isOutOfStock ? "Out of Stock Alert" : "Low Stock Alert",
                message: `${p.name} (Batch: ${p.batch_no || "N/A"}) has ${stock} units remaining (Reorder threshold: ${threshold}).`,
                timestamp: nowTime,
                category: "Stock Alert",
            });
        }

        // 2. Check Customer Pending Dues
        for (const c of customers) {
            const dues = Number(c.dues) || 0;
            if (dues <= 0) continue;

            const duesPaise = Math.round(dues * 100);
            notifications.push({
                id: `due-${c.id}-${duesPaise}`,
                type: "warning",
                title: "Outstanding Customer Due",
                message: `${c.name} (${c.phone || "No phone"}) has outstanding dues of ₹${dues.toFixed(2)}.`,
                timestamp: nowTime,
                category: "Customer Due",
            });
        }

        fetchSucceeded = true;
    } catch (err) {
        console.error("Error fetching system notifications:", err);
    }

    if (fetchSucceeded) {
        const activeIds = new Set(notifications.map((n) => n.id));
        pruneClearedNotificationIds(activeIds);
    }

    return notifications;
}
