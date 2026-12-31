import { getDb } from '../../../services/database';
import { notifyDbUpdated } from '../../../services/syncProcessor';
import { PurchaseOrder, PurchaseItem, Supplier, CreatePurchaseInput } from '../../../types/purchase';

/**
 * Initializes default supplier and inward procurement records if the database is fresh.
 */
export async function initPurchases(): Promise<void> {
  const db = await getDb();
  try {
    // Ensure status and notes columns exist
    try {
      await db.execute("ALTER TABLE purchases ADD COLUMN status TEXT DEFAULT 'Received';");
    } catch { }
    try {
      await db.execute("ALTER TABLE purchases ADD COLUMN notes TEXT;");
    } catch { }

    const rows = await db.select<{ count: number }[]>(
      'SELECT count(*) as count FROM purchases;'
    );
    const count = rows && rows[0] ? Number(rows[0].count) : 0;

    if (count === 0) {
      // Seed default suppliers
      await db.execute(`
        INSERT OR IGNORE INTO suppliers (id, name, company_name, gst_no, contact_no, address)
        VALUES 
          (1, 'Metro Wholesale Distributors', 'Metro Cash & Carry India Pvt Ltd', '27AABCM1234F1Z1', '9820011223', 'Plot 4, APMC Market, Vashi, Navi Mumbai'),
          (2, 'Amul Dairy Supplies', 'Gujarat Cooperative Milk Marketing Federation', '24AAACG1234D1Z2', '9820044556', 'Amul Dairy Road, Anand, Gujarat'),
          (3, 'Fortune Agro Products', 'Adani Wilmar Limited', '24AABCA5678E1Z3', '9820077889', 'Fortune House, Navrangpura, Ahmedabad');
      `);

      // Seed 2 initial purchase orders
      await db.execute(`
        INSERT INTO purchases (id, supplier_name, invoice_no, purchase_date, gst_no, contact_no, total_amount, item_count, status, notes)
        VALUES 
          (1, 'Amul Dairy Supplies', 'INV-AMUL-4402', date('now', '-1 days'), '24AAACG1234D1Z2', '9820044556', 3200.00, 20, 'Received', 'Daily refrigerated dairy delivery.');
      `);

      notifyDbUpdated('all');
    }
  } catch (err) {
    console.warn('[PurchaseService] initPurchases error:', err);
  }
}

/**
 * Fetches all purchase orders from SQLite ordered by newest first.
 */
export async function fetchPurchases(): Promise<PurchaseOrder[]> {
  await initPurchases();
  const db = await getDb();
  const rows = await db.select<any[]>(
    `SELECT id, supplier_name, invoice_no, purchase_date, gst_no, contact_no, total_amount, item_count, status, notes, created_at
     FROM purchases
     ORDER BY id DESC;`
  );

  return rows.map((r) => ({
    id: r.id,
    supplier_name: r.supplier_name || 'General Supplier',
    invoice_no: r.invoice_no || `PO-${r.id}`,
    purchase_date: r.purchase_date || '',
    gst_no: r.gst_no || '',
    contact_no: r.contact_no || '',
    total_amount: Number(r.total_amount) || 0,
    item_count: Number(r.item_count) || 0,
    status: (r.status as 'Received' | 'Pending' | 'Cancelled') || 'Received',
    notes: r.notes || '',
    created_at: r.created_at,

    // Legacy compatibility aliases
    poNumber: r.invoice_no || `PO-${r.id}`,
    supplier: r.supplier_name || 'General Supplier',
    supplierPhone: r.contact_no || '',
    supplierGstin: r.gst_no || '',
    date: r.purchase_date || '',
    itemCount: Number(r.item_count) || 0,
    totalCost: Number(r.total_amount) || 0,
  }));
}

/**
 * Fetches line items for a specific purchase ID.
 */
export async function fetchPurchaseItems(purchaseId: number | string): Promise<PurchaseItem[]> {
  const db = await getDb();
  const rows = await db.select<any[]>(
    `SELECT id, purchase_id, product_id, product_name, barcode, batch_no, hsn_code, category, purchase_price, mrp, selling_price, gst_rate, quantity, subtotal
     FROM purchase_items
     WHERE purchase_id = $1
     ORDER BY id ASC;`,
    [Number(purchaseId)]
  );

  return rows.map((i) => ({
    id: i.id,
    purchase_id: i.purchase_id,
    product_id: i.product_id,
    product_name: i.product_name,
    barcode: i.barcode || '',
    batch_no: i.batch_no || '',
    hsn_code: i.hsn_code || '',
    category: i.category || 'General',
    purchase_price: Number(i.purchase_price) || 0,
    mrp: Number(i.mrp) || 0,
    selling_price: Number(i.selling_price) || 0,
    gst_rate: Number(i.gst_rate) || 0,
    quantity: Number(i.quantity) || 0,
    subtotal: Number(i.subtotal) || 0,

    // Legacy aliases
    name: i.product_name,
    sku: i.barcode || '',
    unitCost: Number(i.purchase_price) || 0,
    totalCost: Number(i.subtotal) || 0,
    batchNumber: i.batch_no || '',
  }));
}

/**
 * Fetches a single purchase order by its ID with all line items included.
 */
export async function fetchPurchaseById(id: number | string): Promise<PurchaseOrder | null> {
  const db = await getDb();
  const rows = await db.select<any[]>(
    `SELECT id, supplier_name, invoice_no, purchase_date, gst_no, contact_no, total_amount, item_count, status, notes, created_at
     FROM purchases
     WHERE id = $1
     LIMIT 1;`,
    [Number(id)]
  );

  if (!rows || rows.length === 0) return null;
  const r = rows[0];
  const items = await fetchPurchaseItems(r.id);

  return {
    id: r.id,
    supplier_name: r.supplier_name || 'General Supplier',
    invoice_no: r.invoice_no || `PO-${r.id}`,
    purchase_date: r.purchase_date || '',
    gst_no: r.gst_no || '',
    contact_no: r.contact_no || '',
    total_amount: Number(r.total_amount) || 0,
    item_count: Number(r.item_count) || 0,
    status: (r.status as 'Received' | 'Pending' | 'Cancelled') || 'Received',
    notes: r.notes || '',
    created_at: r.created_at,
    items,

    // Legacy compatibility aliases
    poNumber: r.invoice_no || `PO-${r.id}`,
    supplier: r.supplier_name || 'General Supplier',
    supplierPhone: r.contact_no || '',
    supplierGstin: r.gst_no || '',
    date: r.purchase_date || '',
    itemCount: Number(r.item_count) || 0,
    totalCost: Number(r.total_amount) || 0,
  };
}

/**
 * Creates a new inward purchase order:
 * 1. Inserts header into `purchases` table.
 * 2. Inserts line items into `purchase_items` table.
 * 3. Automatically replenishes inventory stock for received items.
 * 4. Upserts supplier into `suppliers` directory.
 */
export async function createPurchase(input: CreatePurchaseInput): Promise<PurchaseOrder> {
  const db = await getDb();

  const cleanSupplier = input.supplier_name.trim();
  const cleanInvoiceNo = (input.invoice_no || '').trim() || `PO-${Date.now().toString().slice(-6)}`;
  const cleanDate = input.purchase_date || new Date().toISOString().split('T')[0];
  const cleanGst = (input.gst_no || '').trim();
  const cleanContact = (input.contact_no || '').trim();
  const status = input.status || 'Received';
  const notes = (input.notes || '').trim();

  // Compute totals
  let totalUnits = 0;
  let totalCost = 0;

  for (const item of input.items) {
    totalUnits += Number(item.quantity) || 0;
    totalCost += Number(item.subtotal) || (Number(item.purchase_price) * Number(item.quantity));
  }

  // 1. Insert header into purchases
  const res = await db.execute(
    `INSERT INTO purchases (supplier_name, invoice_no, purchase_date, gst_no, contact_no, total_amount, item_count, status, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);`,
    [cleanSupplier, cleanInvoiceNo, cleanDate, cleanGst, cleanContact, totalCost, totalUnits, status, notes]
  );

  const purchaseId = Number(res.lastInsertId);

  // 2. Insert line items & update inventory stock
  for (const item of input.items) {
    const qty = Number(item.quantity) || 0;
    const cost = Number(item.purchase_price) || 0;
    const mrp = Number(item.mrp) || cost;
    const price = Number(item.selling_price) || mrp;
    const gstRate = Number(item.gst_rate) || 0;
    const subtotal = Number(item.subtotal) || (cost * qty);
    const barcode = (item.barcode || '').trim();
    const productName = item.product_name.trim();
    const batchNo = (item.batch_no || '').trim();
    const hsnCode = (item.hsn_code || '').trim();
    const category = (item.category || 'General').trim();

    // Insert purchase_item record
    await db.execute(
      `INSERT INTO purchase_items (purchase_id, product_id, product_name, barcode, batch_no, hsn_code, category, purchase_price, mrp, selling_price, gst_rate, quantity, subtotal)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13);`,
      [purchaseId, item.product_id || null, productName, barcode, batchNo, hsnCode, category, cost, mrp, price, gstRate, qty, subtotal]
    );

    // 3. Stock Replenishment: If purchase is 'Received', increment inventory stock
    if (status === 'Received') {
      try {
        let existingProduct: any = null;

        if (item.product_id) {
          const match = await db.select<any[]>('SELECT id, stock FROM products WHERE id = $1 LIMIT 1;', [item.product_id]);
          if (match && match.length > 0) existingProduct = match[0];
        }

        if (!existingProduct && barcode) {
          const match = await db.select<any[]>('SELECT id, stock FROM products WHERE barcode = $1 LIMIT 1;', [barcode]);
          if (match && match.length > 0) existingProduct = match[0];
        }

        if (!existingProduct) {
          const match = await db.select<any[]>('SELECT id, stock FROM products WHERE LOWER(name) = LOWER($1) LIMIT 1;', [productName]);
          if (match && match.length > 0) existingProduct = match[0];
        }

        if (existingProduct) {
          // Increment stock and update cost_price & selling price if provided
          await db.execute(
            `UPDATE products 
             SET stock = stock + $1,
                 cost_price = CASE WHEN $2 > 0 THEN $2 ELSE cost_price END,
                 price = CASE WHEN $3 > 0 THEN $3 ELSE price END,
                 mrp = CASE WHEN $4 > 0 THEN $4 ELSE mrp END,
                 batch_no = CASE WHEN $5 != '' THEN $5 ELSE batch_no END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $6;`,
            [qty, cost, price, mrp, batchNo, existingProduct.id]
          );
        } else {
          // Brand new product introduced via inward procurement
          await db.execute(
            `INSERT INTO products (name, barcode, category, price, cost_price, mrp, stock, reorder_threshold, batch_no, hsn_code, gst_rate)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11);`,
            [productName, barcode, category, price, cost, mrp, qty, 5, batchNo, hsnCode, gstRate]
          );
        }
      } catch (stockErr) {
        console.error('[PurchaseService] Stock replenishment error for item:', productName, stockErr);
      }
    }
  }

  // 4. Supplier Auto-Registration: Save or update supplier details in suppliers table
  if (cleanSupplier) {
    try {
      const existingSuppliers = await db.select<any[]>(
        'SELECT id FROM suppliers WHERE LOWER(name) = LOWER($1) LIMIT 1;',
        [cleanSupplier]
      );
      if (existingSuppliers && existingSuppliers.length > 0) {
        if (cleanGst || cleanContact) {
          await db.execute(
            `UPDATE suppliers 
             SET gst_no = COALESCE(NULLIF($1, ''), gst_no),
                 contact_no = COALESCE(NULLIF($2, ''), contact_no)
             WHERE id = $3;`,
            [cleanGst, cleanContact, existingSuppliers[0].id]
          );
        }
      } else {
        await db.execute(
          `INSERT INTO suppliers (name, gst_no, contact_no)
           VALUES ($1, $2, $3);`,
          [cleanSupplier, cleanGst, cleanContact]
        );
      }
    } catch (suppErr) {
      console.warn('[PurchaseService] Supplier upsert warning:', suppErr);
    }
  }

  notifyDbUpdated('purchases');
  notifyDbUpdated('products');

  const createdOrder = await fetchPurchaseById(purchaseId);
  return createdOrder!;
}

/**
 * Updates the status of a purchase order (e.g. marking a Pending PO as Received).
 * If transitioning from Pending to Received, stock is automatically incremented.
 */
export async function updatePurchaseStatus(
  id: number | string,
  newStatus: 'Received' | 'Pending' | 'Cancelled'
): Promise<boolean> {
  const db = await getDb();
  const current = await fetchPurchaseById(id);
  if (!current) return false;

  const previousStatus = current.status;

  // If changing from Pending to Received, replenish stock
  if (previousStatus === 'Pending' && newStatus === 'Received' && current.items) {
    for (const item of current.items) {
      const qty = Number(item.quantity) || 0;
      if (qty <= 0) continue;

      try {
        if (item.product_id) {
          await db.execute('UPDATE products SET stock = stock + $1 WHERE id = $2;', [qty, item.product_id]);
        } else if (item.barcode) {
          await db.execute('UPDATE products SET stock = stock + $1 WHERE barcode = $2;', [qty, item.barcode]);
        } else {
          await db.execute('UPDATE products SET stock = stock + $1 WHERE LOWER(name) = LOWER($2);', [qty, item.product_name]);
        }
      } catch (err) {
        console.error('[PurchaseService] Stock increment error on status change:', err);
      }
    }
    notifyDbUpdated('products');
  }

  await db.execute(
    'UPDATE purchases SET status = $1 WHERE id = $2;',
    [newStatus, Number(id)]
  );

  notifyDbUpdated('purchases');
  return true;
}

/**
 * Deletes a purchase order and its associated purchase_items.
 */
export async function deletePurchase(id: number | string): Promise<boolean> {
  const db = await getDb();
  await db.execute('DELETE FROM purchase_items WHERE purchase_id = $1;', [Number(id)]);
  await db.execute('DELETE FROM purchases WHERE id = $1;', [Number(id)]);
  notifyDbUpdated('purchases');
  return true;
}

/**
 * Fetches all registered suppliers for quick auto-fill.
 */
export async function fetchSuppliers(): Promise<Supplier[]> {
  const db = await getDb();
  const rows = await db.select<any[]>(
    `SELECT id, name, company_name, gst_no, contact_no, email, address, created_at
     FROM suppliers
     ORDER BY name ASC;`
  );
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    company_name: s.company_name || '',
    gst_no: s.gst_no || '',
    contact_no: s.contact_no || '',
    email: s.email || '',
    address: s.address || '',
    created_at: s.created_at,
  }));
}

/**
 * Legacy class compatibility wrapper
 */
export class PurchaseService {
  static async getPurchases(): Promise<PurchaseOrder[]> {
    return fetchPurchases();
  }

  static async addPurchase(order: CreatePurchaseInput): Promise<PurchaseOrder> {
    return createPurchase(order);
  }

  static async updateStatus(id: string | number, status: 'Received' | 'Pending' | 'Cancelled'): Promise<boolean> {
    return updatePurchaseStatus(id, status);
  }
}

export default PurchaseService;
