
import { getDb } from "./database";
import { generateUuid } from "../utils/uuid";
import type {
    SyncEvent,
    SyncOperation,
    SyncTable,
} from "../types/sync";

interface CreateSyncEventInput {
    table_name: SyncTable;
    record_uuid: string;
    operation: SyncOperation;
    changed_fields: string[];
    payload: Record<string, unknown>;
    base_version?: number;
}

export async function enqueueSyncEvent(
    input: CreateSyncEventInput
): Promise<void> {
    const db = await getDb();

    const identityRows = await db.select<
        { value: string | null }[]
    >(
        `SELECT value
         FROM device_settings
         WHERE key = 'device_uuid'
         LIMIT 1`
    );

    const shopRows = await db.select<
        { uuid: string }[]
    >(
        `SELECT uuid
         FROM stores
         WHERE id = (
             SELECT CAST(value AS INTEGER)
             FROM device_settings
             WHERE key = 'active_store_id'
             LIMIT 1
         )
         LIMIT 1`
    );

    const counterRows = await db.select<
        { value: string | null }[]
    >(
        `SELECT value
         FROM device_settings
         WHERE key = 'counter_uuid'
         LIMIT 1`
    );

    const deviceId = identityRows[0]?.value;
    const storeUuid = shopRows[0]?.uuid;

    if (!deviceId) {
        throw new Error("Device identity is not initialized.");
    }

    if (!storeUuid) {
        throw new Error(
            "No active shop is configured. Select a shop before syncing."
        );
    }

    const event: SyncEvent = {
        event_id: generateUuid(),
        store_uuid: storeUuid,
        device_id: deviceId,
        counter_uuid: counterRows[0]?.value ?? null,
        table_name: input.table_name,
        record_uuid: input.record_uuid,
        operation: input.operation,
        changed_fields: input.changed_fields,
        payload: input.payload,
        base_version: input.base_version ?? 0,
        created_at: new Date().toISOString(),
    };

    await db.execute(
        `INSERT INTO sync_outbox (
            event_id,
            store_uuid,
            device_id,
            counter_uuid,
            table_name,
            record_uuid,
            operation,
            changed_fields,
            payload,
            base_version,
            created_at,
            status
        )
        VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11, 'pending'
        )`,
        [
            event.event_id,
            event.store_uuid,
            event.device_id,
            event.counter_uuid,
            event.table_name,
            event.record_uuid,
            event.operation,
            JSON.stringify(event.changed_fields),
            JSON.stringify(event.payload),
            event.base_version,
            event.created_at,
        ]
    );
}

export async function getPendingSyncEvents(
    limit = 50
): Promise<SyncEvent[]> {
    const db = await getDb();

    const rows = await db.select<
        {
            event_id: string;
            store_uuid: string;
            device_id: string;
            counter_uuid: string | null;
            table_name: SyncTable;
            record_uuid: string;
            operation: SyncOperation;
            changed_fields: string;
            payload: string;
            base_version: number;
            created_at: string;
        }[]
    >(
        `SELECT *
         FROM sync_outbox
         WHERE status = 'pending'
         ORDER BY created_at ASC
         LIMIT $1`,
        [limit]
    );

    return rows.map((row) => ({
        ...row,
        changed_fields: JSON.parse(row.changed_fields),
        payload: JSON.parse(row.payload),
    }));
}

export async function acknowledgeSyncEvent(
    eventId: string
): Promise<void> {
    const db = await getDb();

    await db.execute(
        `UPDATE sync_outbox
         SET status = 'synced',
             acknowledged_at = CURRENT_TIMESTAMP,
             last_error = NULL
         WHERE event_id = $1`,
        [eventId]
    );
}

export async function markSyncEventFailed(
    eventId: string,
    error: string
): Promise<void> {
    const db = await getDb();

    await db.execute(
        `UPDATE sync_outbox
         SET status = 'failed',
             attempts = attempts + 1,
             last_error = $2
         WHERE event_id = $1`,
        [eventId, error.slice(0, 1000)]
    );
}
