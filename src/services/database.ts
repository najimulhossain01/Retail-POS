import Database, { QueryResult } from "@tauri-apps/plugin-sql";
import { triggerV3Sync } from "./v3SyncService";
import { getActiveLicense } from "./licenseService";

let dbInstance: Database | null = null;
let dbInitPromise: Promise<Database> | null = null;
let rawExecuteFn: ((query: string, bindValues?: unknown[]) => Promise<QueryResult>) | null = null;

const SYNC_TABLES = new Set([
  "stores",
  "settings",
  "users",
  "products",
  "sales",
  "sale_items",
  "purchases",
  "purchase_items",
  "suppliers",
  "customers",
  "marketing",
]);

function getSyncTable(sql: string): string | null {
  const trimmed = sql.trim();
  const insertMatch = trimmed.match(/^INSERT\s+INTO\s+([a-zA-Z0-9_]+)/i);
  if (insertMatch && SYNC_TABLES.has(insertMatch[1].toLowerCase())) {
    return insertMatch[1].toLowerCase();
  }
  const updateMatch = trimmed.match(/^UPDATE\s+([a-zA-Z0-9_]+)/i);
  if (updateMatch && SYNC_TABLES.has(updateMatch[1].toLowerCase())) {
    return updateMatch[1].toLowerCase();
  }
  const deleteMatch = trimmed.match(/^DELETE\s+FROM\s+([a-zA-Z0-9_]+)/i);
  if (deleteMatch && SYNC_TABLES.has(deleteMatch[1].toLowerCase())) {
    return deleteMatch[1].toLowerCase();
  }
  return null;
}

export async function rawExecute(
  query: string,
  bindValues?: unknown[]
): Promise<QueryResult> {
  if (!rawExecuteFn) {
    const db = await getDb();
    return db.execute(query, bindValues);
  }
  return rawExecuteFn(query, bindValues);
}

function setupSyncInterceptor(db: Database) {
  const originalExecute = db.execute.bind(db);
  rawExecuteFn = originalExecute;

  db.execute = async (
    query: string,
    bindValues?: unknown[]
  ): Promise<QueryResult> => {
    // 1. Run query locally in SQLite first
    const result = await originalExecute(query, bindValues);

    // 2. Check if this query affects a syncable business table
    const table = getSyncTable(query);
    if (table) {
      try {
        triggerV3Sync();
      } catch (syncErr) {
        console.error("[SyncQueue] Failed to schedule V3 sync:", syncErr);
      }
    }

    return result;
  };
}


export async function getDb(): Promise<Database> {
  if (dbInstance) {
    return dbInstance;
  }

  if (dbInitPromise) {
    return dbInitPromise;
  }

  dbInitPromise = (async () => {
    const rawDb = await Database.load(
      "sqlite:retail_sathi.db"
    );

    await initTables(rawDb);

    setupSyncInterceptor(rawDb);

    dbInstance = rawDb;

    // Hydrate store license from SQLite before triggering cloud sync
    getActiveLicense()
      .catch(() => {})
      .finally(() => {
        triggerV3Sync(2000);
      });

    return rawDb;
  })();

  try {
    return await dbInitPromise;
  } catch (error) {
    dbInitPromise = null;
    throw error;
  }
}


async function initTables(db: Database) {
  // Sync jobs table
  await db.execute(`
    CREATE TABLE IF NOT EXISTS sync_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      query TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Pending offline entity deletions queue for cloud synchronization
  await db.execute(`
    CREATE TABLE IF NOT EXISTS pending_deletions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      record_uuid TEXT NOT NULL,
      payload TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Stores table
  await db.execute(`
    CREATE TABLE IF NOT EXISTS stores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      code TEXT UNIQUE,
      address TEXT,
      phone TEXT,
      email TEXT,
      setup_cost REAL DEFAULT 0,
      amc REAL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Settings table (per-store key/value; synced to cloud, source of truth for receipts)
  await db.execute(`
    CREATE TABLE IF NOT EXISTS settings (
      store_id INTEGER NOT NULL,
      key TEXT NOT NULL,
      value TEXT,
      updated_ms INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (store_id, key)
    );
  `);

  // Device-specific settings table (LOCAL to this device only, never synced to Supabase)
  await db.execute(`
    CREATE TABLE IF NOT EXISTS device_settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Users table (Shop Owner auth credentials in unified format)
  await db.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      fullname TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      phone_number TEXT DEFAULT '',
      store_id INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE SET NULL
    );
  `);

  // Migrate legacy users columns (password_hash / full_name / phone) -> (password / fullname / phone_number)
  try {
    const colRows = await db.select<{ name: string }[]>("PRAGMA table_info(users);");
    const colSet = new Set((colRows || []).map((c) => String(c.name || "").toLowerCase()));
    const needsUsersRebuild =
      colSet.size > 0 &&
      (colSet.has("password_hash") ||
        colSet.has("full_name") ||
        colSet.has("phone") ||
        !colSet.has("password") ||
        !colSet.has("fullname") ||
        !colSet.has("phone_number"));

    if (needsUsersRebuild) {
      const passExpr = colSet.has("password")
        ? colSet.has("password_hash")
          ? "COALESCE(NULLIF(password, ''), NULLIF(password_hash, ''), 'admin')"
          : "COALESCE(NULLIF(password, ''), 'admin')"
        : colSet.has("password_hash")
        ? "COALESCE(NULLIF(password_hash, ''), 'admin')"
        : "'admin'";
      const nameExpr = colSet.has("fullname")
        ? colSet.has("full_name")
          ? "COALESCE(NULLIF(fullname, ''), NULLIF(full_name, ''), username)"
          : "COALESCE(NULLIF(fullname, ''), username)"
        : colSet.has("full_name")
        ? "COALESCE(NULLIF(full_name, ''), username)"
        : "COALESCE(NULLIF(username, ''), 'Shop Owner')";
      const phoneExpr = colSet.has("phone_number")
        ? colSet.has("phone")
          ? "COALESCE(NULLIF(phone_number, ''), phone, '')"
          : "COALESCE(phone_number, '')"
        : colSet.has("phone")
        ? "COALESCE(phone, '')"
        : "''";

      await db.execute("PRAGMA foreign_keys = OFF;");
      await db.execute("DROP TABLE IF EXISTS users_new;");
      await db.execute(`
        CREATE TABLE users_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT UNIQUE NOT NULL,
          password TEXT NOT NULL,
          fullname TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'admin',
          phone_number TEXT DEFAULT '',
          store_id INTEGER,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE SET NULL
        );
      `);
      await db.execute(`
        INSERT INTO users_new (id, username, password, fullname, role, phone_number, store_id, is_active, created_at, updated_at)
        SELECT id,
               username,
               ${passExpr},
               ${nameExpr},
               COALESCE(NULLIF(LOWER(TRIM(role)), ''), 'admin'),
               ${phoneExpr},
               store_id,
               COALESCE(is_active, 1),
               COALESCE(created_at, CURRENT_TIMESTAMP),
               COALESCE(updated_at, CURRENT_TIMESTAMP)
        FROM users
        WHERE LOWER(role) = 'admin';
      `);
      await db.execute("DROP TABLE users;");
      await db.execute("ALTER TABLE users_new RENAME TO users;");
      await db.execute("PRAGMA foreign_keys = ON;");
    }
  } catch (userMigErr) {
    try {
      await db.execute("PRAGMA foreign_keys = ON;");
    } catch {}
    console.warn("Could not migrate legacy users schema:", userMigErr);
  }

  // Keep only Shop Owner (admin) accounts & seed default owner account on first launch
  try {
    await db.execute("DELETE FROM users WHERE LOWER(role) != 'admin';");
    const adminRows = await db.select<{ count: number }[]>(
      "SELECT COUNT(*) AS count FROM users WHERE LOWER(role) = 'admin';"
    );
    if ((adminRows?.[0]?.count ?? 0) === 0) {
      await db.execute(
        `INSERT INTO users (username, password, fullname, role, phone_number, store_id, is_active)
         VALUES ('admin', 'admin', 'Shop Owner', 'admin', '', (SELECT id FROM stores ORDER BY id ASC LIMIT 1), 1);`
      );
    } else {
      await db.execute(
        `UPDATE users
         SET store_id = COALESCE(store_id, (SELECT id FROM stores ORDER BY id ASC LIMIT 1))
         WHERE store_id IS NULL;`
      );
    }
  } catch (ownerSeedErr) {
    console.warn("Could not initialize default shop owner user:", ownerSeedErr);
  }

  // Staff directory table (shop employees: name, phone, address, salary; separate from login users)
  await db.execute(`
    CREATE TABLE IF NOT EXISTS staffs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      address TEXT DEFAULT '',
      salary REAL NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Products table
  await db.execute(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cloud_uuid TEXT,
      barcode TEXT,
      name TEXT NOT NULL,
      batch_no TEXT,
      mrp REAL DEFAULT 0,
      price REAL NOT NULL,
      cost_price REAL DEFAULT 0,
      stock INTEGER NOT NULL,
      hsn_code TEXT,
      reorder_threshold INTEGER DEFAULT 0,
      gst_rate REAL DEFAULT 0,
      category TEXT DEFAULT 'General',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  try {
    await db.execute("ALTER TABLE products ADD COLUMN cloud_uuid TEXT;");
  } catch {
    // Column already exists
  }

  // Sales table
  await db.execute(`
    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT UNIQUE NOT NULL,
      customer_name TEXT,
      customer_phone TEXT,
      customer_address TEXT,
      total_amount REAL NOT NULL,
      discount REAL DEFAULT 0,
      tax_amount REAL DEFAULT 0,
      grand_total REAL NOT NULL,
      payment_mode TEXT NOT NULL,
      marketing_person_id INTEGER,
      customer_id INTEGER,
      loyalty_points REAL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (marketing_person_id) REFERENCES marketing(id) ON DELETE SET NULL
    );
  `);

  // Sale items table
  await db.execute(`
    CREATE TABLE IF NOT EXISTS sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      barcode TEXT,
      batch_no TEXT,
      price REAL NOT NULL,
      quantity INTEGER NOT NULL,
      total_price REAL NOT NULL,
      mrp REAL DEFAULT 0,
      invoice_no TEXT,
      FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE
    );
  `);

  // Purchases table
  await db.execute(`
    CREATE TABLE IF NOT EXISTS purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      supplier_name TEXT NOT NULL,
      invoice_no TEXT NOT NULL,
      purchase_date TEXT NOT NULL,
      gst_no TEXT,
      contact_no TEXT,
      total_amount REAL NOT NULL DEFAULT 0,
      item_count INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Purchase items table
  await db.execute(`
    CREATE TABLE IF NOT EXISTS purchase_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_id INTEGER NOT NULL,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      barcode TEXT,
      batch_no TEXT,
      hsn_code TEXT,
      category TEXT DEFAULT 'General',
      purchase_price REAL NOT NULL,
      mrp REAL DEFAULT 0,
      selling_price REAL NOT NULL,
      gst_rate REAL DEFAULT 0,
      quantity INTEGER NOT NULL,
      subtotal REAL NOT NULL,
      FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE
    );
  `);

  // Suppliers table
  await db.execute(`
    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      company_name TEXT,
      gst_no TEXT,
      contact_no TEXT,
      email TEXT,
      address TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Customers table
  await db.execute(`
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      address TEXT,
      purchase_item_id INTEGER,
      loyalty_points REAL DEFAULT 0,
      lucky_draw_used INTEGER DEFAULT 0,
      dues REAL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (purchase_item_id) REFERENCES products(id) ON DELETE SET NULL
    );
  `);

  // Marketing table (store marketing & delivery personnel)
  await db.execute(`
    CREATE TABLE IF NOT EXISTS marketing (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      area TEXT,
      sales REAL DEFAULT 0,
      commission REAL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Schema migrations for existing tables
  const alterQueries = [
    "ALTER TABLE products ADD COLUMN barcode TEXT",
    "ALTER TABLE products ADD COLUMN batch_no TEXT",
    "ALTER TABLE products ADD COLUMN mrp REAL DEFAULT 0",
    "ALTER TABLE products ADD COLUMN hsn_code TEXT",
    "ALTER TABLE products ADD COLUMN reorder_threshold INTEGER DEFAULT 0",
    "ALTER TABLE products ADD COLUMN gst_rate REAL DEFAULT 0",
    "ALTER TABLE products ADD COLUMN cost_price REAL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN marketing_person_id INTEGER",
    "ALTER TABLE sales ADD COLUMN loyalty_points REAL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN customer_id INTEGER",
    "ALTER TABLE sales ADD COLUMN customer_address TEXT",
    "ALTER TABLE sales ADD COLUMN counter_id TEXT DEFAULT 'C1'",
    "ALTER TABLE sales ADD COLUMN paid_amount REAL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN due_amount REAL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN cash_paid REAL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN upi_paid REAL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN customer_points INTEGER DEFAULT 0",
    "ALTER TABLE sale_items ADD COLUMN mrp REAL DEFAULT 0",
    "ALTER TABLE sale_items ADD COLUMN invoice_no TEXT",
    "ALTER TABLE sale_items ADD COLUMN batch_no TEXT",
    "ALTER TABLE purchase_items ADD COLUMN batch_no TEXT",
    "ALTER TABLE purchase_items ADD COLUMN mrp REAL DEFAULT 0",
    "ALTER TABLE purchase_items ADD COLUMN gst_rate REAL DEFAULT 0",
    "ALTER TABLE purchase_items ADD COLUMN hsn_code TEXT",
    "ALTER TABLE customers ADD COLUMN purchase_item_id INTEGER",
    "ALTER TABLE customers ADD COLUMN loyalty_points REAL DEFAULT 0",
    "ALTER TABLE customers ADD COLUMN lucky_draw_used INTEGER DEFAULT 0",
    "ALTER TABLE customers ADD COLUMN dues REAL DEFAULT 0",
    "ALTER TABLE users ADD COLUMN store_id INTEGER",
    "ALTER TABLE stores ADD COLUMN setup_cost REAL DEFAULT 0",
    "ALTER TABLE stores ADD COLUMN amc REAL DEFAULT 0",
    "ALTER TABLE stores ADD COLUMN upi_id TEXT",
    "ALTER TABLE stores ADD COLUMN upi_name TEXT",
    "ALTER TABLE stores ADD COLUMN gstin TEXT",
    "ALTER TABLE stores ADD COLUMN receipt_footer TEXT",
    "ALTER TABLE stores ADD COLUMN paper_width INTEGER DEFAULT 80",
    "ALTER TABLE stores ADD COLUMN default_printer TEXT",
    "ALTER TABLE stores ADD COLUMN show_barcode INTEGER DEFAULT 1",
    "ALTER TABLE stores ADD COLUMN show_upi_qr INTEGER DEFAULT 1",
    "ALTER TABLE stores ADD COLUMN tagline TEXT",
    "ALTER TABLE stores ADD COLUMN promo_text TEXT",
    "ALTER TABLE stores ADD COLUMN fssai TEXT",
    "ALTER TABLE stores ADD COLUMN logo_url TEXT",
    "ALTER TABLE stores ADD COLUMN return_policy TEXT",
    "ALTER TABLE stores ADD COLUMN show_header INTEGER DEFAULT 1",
    "ALTER TABLE stores ADD COLUMN show_customer INTEGER DEFAULT 1",
    "ALTER TABLE stores ADD COLUMN show_savings INTEGER DEFAULT 1",
    "ALTER TABLE stores ADD COLUMN show_tax INTEGER DEFAULT 1",
    "ALTER TABLE stores ADD COLUMN show_return_policy INTEGER DEFAULT 1",
    "ALTER TABLE stores ADD COLUMN mandatory_bill_note INTEGER DEFAULT 1",
    "ALTER TABLE stores ADD COLUMN barcode_printer TEXT",
    "ALTER TABLE stores ADD COLUMN label_width_mm REAL DEFAULT 50",
    "ALTER TABLE stores ADD COLUMN label_height_mm REAL DEFAULT 30",
    "ALTER TABLE stores ADD COLUMN label_gap_mm REAL DEFAULT 3",
    "ALTER TABLE purchases ADD COLUMN status TEXT DEFAULT 'Received'",
    "ALTER TABLE purchases ADD COLUMN notes TEXT",
  ];

  for (const query of alterQueries) {
    try {
      await db.execute(query);
    } catch {
      // Column exists, ignore
    }
  }

  // Auto-backfill invoice_no for any legacy sale_items rows
  try {
    await db.execute(`
      UPDATE sale_items 
      SET invoice_no = (SELECT invoice_no FROM sales WHERE sales.id = sale_items.sale_id) 
      WHERE invoice_no IS NULL OR invoice_no = ''
    `);
  } catch {
    // Column or matching sales might not be available yet
  }

  // Ensure all existing customer names are uppercase
  try {
    await db.execute("UPDATE customers SET name = UPPER(name) WHERE name IS NOT NULL");
  } catch {
    // ignore
  }

  // Remove legacy auto-seeded placeholder Store Identity defaults so custom or blank fields stay as saved
  try {
    await db.execute(`
      UPDATE stores
      SET name = CASE
            WHEN TRIM(COALESCE(name, '')) IN ('Retail Sathi Supermarket', 'Retail POS Supermarket', 'My Retail Supermarket') THEN ''
            ELSE name
          END,
          tagline = CASE
            WHEN TRIM(COALESCE(tagline, '')) = 'Your Daily Grocery & Supermarket' THEN NULL
            ELSE tagline
          END,
          promo_text = CASE
            WHEN TRIM(COALESCE(promo_text, '')) = 'Fresh Items * Best Prices Every Day' THEN NULL
            ELSE promo_text
          END,
          gstin = CASE
            WHEN TRIM(COALESCE(gstin, '')) = '19ABCDE1234F1Z5' THEN NULL
            ELSE gstin
          END,
          address = CASE
            WHEN TRIM(COALESCE(address, '')) IN ('123 Market Road,City Centre,West Bengal', '123 Market Road, City Centre, West Bengal') THEN NULL
            ELSE address
          END,
          phone = CASE
            WHEN TRIM(COALESCE(phone, '')) = '+91 98765 43210' THEN NULL
            ELSE phone
          END
      WHERE TRIM(COALESCE(name, '')) IN ('Retail Sathi Supermarket', 'Retail POS Supermarket', 'My Retail Supermarket')
         OR TRIM(COALESCE(tagline, '')) = 'Your Daily Grocery & Supermarket'
         OR TRIM(COALESCE(promo_text, '')) = 'Fresh Items * Best Prices Every Day'
         OR TRIM(COALESCE(gstin, '')) = '19ABCDE1234F1Z5'
         OR TRIM(COALESCE(address, '')) IN ('123 Market Road,City Centre,West Bengal', '123 Market Road, City Centre, West Bengal')
         OR TRIM(COALESCE(phone, '')) = '+91 98765 43210'
    `);
    await db.execute(`
      DELETE FROM settings
      WHERE (key = 'gstin' AND TRIM(COALESCE(value, '')) = '19ABCDE1234F1Z5')
         OR (key = 'address' AND TRIM(COALESCE(value, '')) IN ('123 Market Road,City Centre,West Bengal', '123 Market Road, City Centre, West Bengal'))
         OR (key = 'phone' AND TRIM(COALESCE(value, '')) = '+91 98765 43210')
         OR (key = 'tagline' AND TRIM(COALESCE(value, '')) = 'Your Daily Grocery & Supermarket')
         OR (key = 'promo_text' AND TRIM(COALESCE(value, '')) = 'Fresh Items * Best Prices Every Day')
    `);
  } catch {
    // ignore
  }

  // Drop extra tables created previously
  const dropExtraTables = [
    "DROP TABLE IF EXISTS sessions",
    "DROP TABLE IF EXISTS sync_queue",
    "DROP TABLE IF EXISTS sync_cursor",
    "DROP TABLE IF EXISTS id_map",
  ];

  for (const dropQuery of dropExtraTables) {
    try {
      await db.execute(dropQuery);
    } catch {
      // ignore
    }
  }

  // Migrate legacy sale_items table if it still has the restrictive FOREIGN KEY (product_id) REFERENCES products(id)
  try {
    const tableInfo = await db.select<{ sql: string }[]>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'sale_items'"
    );
    if (
      tableInfo.length > 0 &&
      tableInfo[0]?.sql &&
      tableInfo[0].sql.includes("REFERENCES products")
    ) {
      await db.execute("PRAGMA foreign_keys = OFF");
      await db.execute(`
        CREATE TABLE IF NOT EXISTS sale_items_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sale_id INTEGER NOT NULL,
          product_id INTEGER,
          product_name TEXT NOT NULL,
          barcode TEXT,
          price REAL NOT NULL,
          quantity INTEGER NOT NULL,
          total_price REAL NOT NULL,
          FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE
        );
      `);
      await db.execute(
        "INSERT INTO sale_items_new (id, sale_id, product_id, product_name, barcode, price, quantity, total_price) SELECT id, sale_id, product_id, product_name, barcode, price, quantity, total_price FROM sale_items"
      );
      await db.execute("DROP TABLE sale_items");
      await db.execute("ALTER TABLE sale_items_new RENAME TO sale_items");
      await db.execute("PRAGMA foreign_keys = ON");
    }
  } catch (migErr) {
    console.warn("Could not migrate legacy sale_items foreign key constraint:", migErr);
  }

  // Deduplicate legacy duplicate sale_items if any exist from earlier sync anomalies
  try {
    await db.execute(`
      DELETE FROM sale_items
      WHERE id NOT IN (
        SELECT min(id)
        FROM sale_items
        WHERE id IS NOT NULL
        GROUP BY invoice_no, product_id, quantity, price
      )
    `);
  } catch (cleanErr) {
    console.warn("Could not clean up duplicate sale_items:", cleanErr);
  }

  // Deduplicate duplicate customer rows (same phone or same nameless phone) while keeping highest points/dues/address and re-linking sales
  try {
    const custRows = await db.select<{
      id: number;
      name: string;
      phone: string | null;
      address: string | null;
      purchase_item_id: number | null;
      loyalty_points: number | null;
      dues: number | null;
    }[]>(
      `SELECT id, name, phone, address, purchase_item_id, loyalty_points, dues
       FROM customers
       ORDER BY COALESCE(loyalty_points, 0) DESC,
                COALESCE(dues, 0) DESC,
                CASE WHEN TRIM(COALESCE(address, '')) != '' THEN 0 ELSE 1 END ASC,
                id ASC`
    );

    const groups = new Map<string, typeof custRows>();
    for (const c of custRows) {
      const cleanPhone = (c.phone || "").trim();
      const cleanName = (c.name || "").trim().toLowerCase();
      if (!cleanPhone && (!cleanName || cleanName === "walk-in customer")) continue;
      const key = cleanPhone ? `phone:${cleanPhone}` : `name:${cleanName}`;
      const list = groups.get(key) || [];
      list.push(c);
      groups.set(key, list);
    }

    for (const list of groups.values()) {
      if (list.length <= 1) continue;
      const winner = list[0];
      const maxPoints = Math.max(...list.map((r) => Number(r.loyalty_points) || 0));
      const maxDues = Math.max(...list.map((r) => Number(r.dues) || 0));
      const bestAddr =
        list.map((r) => (r.address || "").trim()).find((a) => a.length > 0) || "";
      const bestItemId =
        list.map((r) => r.purchase_item_id).find((pid) => pid !== null && pid !== undefined) || null;

      await db.execute(
        `UPDATE customers
         SET loyalty_points = $1,
             dues = $2,
             address = $3,
             purchase_item_id = $4
         WHERE id = $5`,
        [maxPoints, maxDues, bestAddr, bestItemId, winner.id]
      );

      for (const loser of list.slice(1)) {
        await db.execute(
          "UPDATE sales SET customer_id = $1 WHERE customer_id = $2",
          [winner.id, loser.id]
        );
        await db.execute("DELETE FROM customers WHERE id = $1", [loser.id]);
      }
    }
  } catch (custCleanErr) {
    console.warn("Could not deduplicate customer records:", custCleanErr);
  }
}