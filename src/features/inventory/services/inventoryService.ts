import { getDb } from "../../../services/database";
import { notifyDbUpdated } from "../../../services/syncProcessor";
import { getShelfLifeAlerts } from "../../../services/tauriService";
import {
    toDeterministicUuid,
    isLegacySharedUuid,
    deleteProductCloud,
    triggerV3Sync,
} from "../../../services/v3SyncService";
import { Product, ProductInput } from "../types";

export const DEFAULT_INITIAL_PRODUCTS: ProductInput[] = [
    {
        barcode: "8901234567890",
        name: "Organic Wheat Flour (5kg)",
        category: "Grains & Flours",
        price: 245.0,
        cost_price: 190.0,
        mrp: 260.0,
        stock: 35,
        reorder_threshold: 10,
        batch_no: "BATCH-01",
        hsn_code: "1101",
        gst_rate: 5,
    },
    {
        barcode: "8909876543210",
        name: "Refined Sunflower Oil (1L)",
        category: "Edible Oils",
        price: 135.0,
        cost_price: 110.0,
        mrp: 150.0,
        stock: 8,
        reorder_threshold: 15,
        batch_no: "BATCH-02",
        hsn_code: "1512",
        gst_rate: 5,
    },
    {
        barcode: "8901122334455",
        name: "Basmati Rice Premium (1kg)",
        category: "Grains & Flours",
        price: 110.0,
        cost_price: 85.0,
        mrp: 125.0,
        stock: 50,
        reorder_threshold: 20,
        batch_no: "BATCH-03",
        hsn_code: "1006",
        gst_rate: 5,
    },
    {
        barcode: "8905566778899",
        name: "Fresh Dairy Milk (500ml)",
        category: "Dairy",
        price: 32.0,
        cost_price: 26.0,
        mrp: 34.0,
        stock: 4,
        reorder_threshold: 10,
        batch_no: "BATCH-04",
        hsn_code: "0401",
        gst_rate: 0,
    },
    {
        barcode: "8901296056448",
        name: "Prohance Active (400mg)",
        category: "Protein Powder",
        price: 877.0,
        cost_price: 719.0,
        mrp: 920.0,
        stock: 10,
        reorder_threshold: 5,
        batch_no: "BATCH-05",
        hsn_code: "2106",
        gst_rate: 18,
    },
];



/**
 * Fetch all products from local SQLite database ordered by name.
 */
export async function fetchProducts(): Promise<Product[]> {
    const db = await getDb();

    return await db.select<Product[]>(
        `SELECT *
         FROM products
         ORDER BY name COLLATE NOCASE ASC`
    );
}

/**
 * Fetch a single product by barcode (case-insensitive, trimmed).
 */
export async function fetchProductByBarcode(barcode: string): Promise<Product | null> {
    const clean = barcode ? barcode.trim() : "";
    if (!clean) return null;

    const db = await getDb();
    const rows = await db.select<Product[]>(
        "SELECT * FROM products WHERE LOWER(TRIM(barcode)) = LOWER($1) OR barcode = $1 LIMIT 1;",
        [clean]
    );
    return rows.length > 0 ? rows[0] : null;
}

/**
 * Fetch all low stock products where stock is at or below reorder threshold.
 * Uses COALESCE to safely treat NULL threshold as 0.
 */
export async function fetchLowStockProducts(): Promise<Product[]> {
    const db = await getDb();
    return await db.select<Product[]>(
        "SELECT * FROM products WHERE stock <= COALESCE(reorder_threshold, 0) ORDER BY stock ASC;"
    );
}

/**
 * Create a new product in the SQLite database and notify the sync processor.
 */
export async function createProduct(input: ProductInput, silent: boolean = false): Promise<Product> {
    const db = await getDb();
    const res = await db.execute(
        `INSERT INTO products (barcode, name, batch_no, mrp, price, cost_price, stock, hsn_code, reorder_threshold, gst_rate, category)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11);`,
        [
            input.barcode || null,
            input.name,
            input.batch_no || null,
            input.mrp || 0,
            input.price || 0,
            input.cost_price || 0,
            input.stock || 0,
            input.hsn_code || null,
            input.reorder_threshold || 0,
            input.gst_rate || 0,
            input.category || "General",
        ]
    );

    let newId = Number(res.lastInsertId);
    if (!newId || isNaN(newId)) {
        try {
            const rowidRes = await db.select<{ id: number }[]>("SELECT last_insert_rowid() AS id;");
            if (rowidRes.length > 0 && rowidRes[0].id) {
                newId = Number(rowidRes[0].id);
            }
        } catch (e) {
            console.warn("Failed to fetch last_insert_rowid:", e);
        }
    }
    if (!newId || isNaN(newId)) {
        newId = Date.now();
    }
    if (!silent) {
        notifyDbUpdated("products");
    }

    return {
        id: newId,
        barcode: input.barcode ? input.barcode.trim() : undefined,
        name: input.name.trim(),
        batch_no: input.batch_no ? input.batch_no.trim() : undefined,
        mrp: input.mrp ?? 0,
        price: input.price ?? 0,
        cost_price: input.cost_price ?? 0,
        stock: input.stock ?? 0,
        hsn_code: input.hsn_code ? input.hsn_code.trim() : undefined,
        reorder_threshold: input.reorder_threshold ?? 0,
        gst_rate: input.gst_rate ?? 0,
        category: input.category ? input.category.trim() : "General",
    };
}

/**
 * Update an existing product by ID in SQLite database and notify sync.
 */
export async function updateProduct(
    id: number,
    input: Partial<ProductInput>
): Promise<void> {
    const db = await getDb();

    const existing = await db.select<Product[]>("SELECT * FROM products WHERE id = $1 LIMIT 1;", [id]);
    if (existing.length === 0) {
        throw new Error(`Product with ID ${id} not found.`);
    }
    const current = existing[0];

    const barcode = input.barcode !== undefined ? (input.barcode ? input.barcode.trim() : null) : current.barcode;
    const name = input.name !== undefined ? input.name.trim() : current.name;
    const batch_no = input.batch_no !== undefined ? (input.batch_no ? input.batch_no.trim() : null) : current.batch_no;
    const mrp = input.mrp !== undefined ? input.mrp : current.mrp;
    const price = input.price !== undefined ? input.price : current.price;
    const cost_price = input.cost_price !== undefined ? input.cost_price : current.cost_price;
    const stock = input.stock !== undefined ? input.stock : current.stock;
    const hsn_code = input.hsn_code !== undefined ? (input.hsn_code ? input.hsn_code.trim() : null) : current.hsn_code;
    const reorder_threshold = input.reorder_threshold !== undefined ? input.reorder_threshold : current.reorder_threshold;
    const gst_rate = input.gst_rate !== undefined ? input.gst_rate : current.gst_rate;
    const category = input.category !== undefined ? (input.category ? input.category.trim() : "General") : current.category;

    await db.execute(
        `UPDATE products SET 
            barcode = $1,
            name = $2,
            batch_no = $3,
            mrp = $4,
            price = $5,
            cost_price = $6,
            stock = $7,
            hsn_code = $8,
            reorder_threshold = $9,
            gst_rate = $10,
            category = $11
         WHERE id = $12;`,
        [
            barcode,
            name,
            batch_no,
            mrp ?? 0,
            price ?? 0,
            cost_price ?? 0,
            stock ?? 0,
            hsn_code,
            reorder_threshold ?? 0,
            gst_rate ?? 0,
            category,
            id,
        ]
    );
    notifyDbUpdated("products");
}

/**
 * Delete a product by ID from SQLite database and propagate soft-delete to Supabase cloud.
 */
export async function deleteProduct(id: number): Promise<void> {
    const db = await getDb();

    // 1. Fetch product identity and cloud UUID before local deletion
    const existing = await db.select<{ id: number; cloud_uuid?: string; name: string; barcode?: string }[]>(
        "SELECT id, cloud_uuid, name, barcode FROM products WHERE id = $1 LIMIT 1;",
        [id]
    );
    const target = existing[0];
    const prodUuid = target
        ? (target.cloud_uuid && !isLegacySharedUuid(target.cloud_uuid) ? target.cloud_uuid : toDeterministicUuid(1, id))
        : toDeterministicUuid(1, id);

    // 2. Queue for offline sync in pending_deletions table
    try {
        await db.execute(
            "INSERT INTO pending_deletions (entity_type, record_uuid, payload) VALUES ($1, $2, $3);",
            ["products", prodUuid, JSON.stringify(target || { id })]
        );
    } catch (queueErr) {
        console.warn("[InventoryService] Failed to record pending deletion:", queueErr);
    }

    // 3. Delete from local SQLite
    await db.execute("DELETE FROM products WHERE id = $1;", [id]);
    notifyDbUpdated("products");

    // 4. Propagate deletion to Supabase products_cloud (is_deleted = true)
    try {
        const cloudRes = await deleteProductCloud(prodUuid, target || { id });
        if (cloudRes.ok) {
            // Remove from offline queue if cloud update succeeded immediately
            await db.execute("DELETE FROM pending_deletions WHERE record_uuid = $1;", [prodUuid]);
        }
    } catch {
        // Offline or network error: background sync will retry automatically from pending_deletions
        triggerV3Sync();
    }
}

/**
 * Class wrapper for backward compatibility.
 */
export class InventoryService {
    static fetchProducts = fetchProducts;
    static createProduct = createProduct;
    static updateProduct = updateProduct;
    static deleteProduct = deleteProduct;
    static fetchProductByBarcode = fetchProductByBarcode;
    static getLowStockItems = fetchLowStockProducts;
    static async getShelfLifeAlerts(daysThreshold: number = 7) {
        return await getShelfLifeAlerts(daysThreshold);
    }
}

export default InventoryService;
