
export type SyncOperation = "INSERT" | "UPDATE" | "DELETE";

export type SyncStatus =
    | "pending"
    | "processing"
    | "synced"
    | "conflict"
    | "failed";

export type SyncTable =
    | "stores"
    | "settings"
    | "users"
    | "products"
    | "sales"
    | "sale_items"
    | "purchases"
    | "purchase_items"
    | "suppliers"
    | "customers"
    | "marketing";

export interface SyncEvent {
    event_id: string;
    store_uuid: string;
    device_id: string;
    counter_uuid: string | null;
    table_name: SyncTable;
    record_uuid: string;
    operation: SyncOperation;
    changed_fields: string[];
    payload: Record<string, unknown>;
    base_version: number;
    created_at: string;
}

export interface SyncOutboxRecord extends SyncEvent {
    status: SyncStatus;
    attempts: number;
    last_error: string | null;
    acknowledged_at: string | null;
}

export interface SyncIdentity {
    device_id: string;
    store_uuid: string;
    counter_uuid: string | null;
}

export interface SyncPushResult {
    event_id: string;
    status: "applied" | "duplicate" | "conflict" | "rejected";
    server_version?: number;
    message?: string;
}

export interface SyncPullResult {
    events: SyncEvent[];
    next_cursor: number;
    has_more: boolean;
}
