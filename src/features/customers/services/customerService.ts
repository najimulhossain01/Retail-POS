import { getDb } from "../../../services/database";
import { notifyDbUpdated } from "../../../services/syncProcessor";
import { Customer, CustomerInput } from "../types";
import { Sale, SaleItem } from "../../billing/types";
import {
  deleteCustomerCloud,
  syncCustomerDuesCloud,
  syncCustomerUpsertCloud,
  toDeterministicUuid,
  triggerV3Sync,
} from "../../../services/v3SyncService";

/**
 * Calculate loyalty points earned based on total spent amount.
 * Standard rate: 1 point per ₹100 spent.
 */
export function calculateLoyaltyPoints(totalSpent: number): number {
  if (!totalSpent || isNaN(totalSpent) || totalSpent <= 0) return 0;
  return Math.floor(totalSpent / 100);
}

/**
 * Fetch all registered customers ordered by name.
 */
export async function fetchCustomers(): Promise<Customer[]> {
  const db = await getDb();
  return await db.select<Customer[]>(
    "SELECT * FROM customers ORDER BY name ASC;"
  );
}

/**
 * Fetch a customer by their unique ID.
 */
export async function fetchCustomerById(id: number): Promise<Customer | null> {
  const db = await getDb();
  const rows = await db.select<Customer[]>(
    "SELECT * FROM customers WHERE id = $1 LIMIT 1;",
    [id]
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * Find customer by phone number.
 */
export async function findCustomerByPhone(phone: string): Promise<Customer | null> {
  const cleanPhone = (phone || "").trim();
  if (!cleanPhone) return null;
  const db = await getDb();
  const rows = await db.select<Customer[]>(
    "SELECT * FROM customers WHERE TRIM(phone) = $1 ORDER BY loyalty_points DESC, id ASC LIMIT 1;",
    [cleanPhone]
  );
  return rows.length > 0 ? rows[0] : null;
}

/**
 * Record a sale on customer profile (update loyalty points, dues & purchased item).
 * Called automatically by billingService when completing or updating a sale.
 * Returns the created or updated Customer record, or null for anonymous walk-ins.
 */
export async function recordCustomerSale(
  phone: string,
  name: string,
  grandTotal: number,
  _paymentMode: string,
  firstProductId?: number,
  dueAmount?: number,
  customerAddress?: string
): Promise<Customer | null> {
  const cleanPhone = (phone || "").trim();
  const cleanName = (name || "").trim();
  const cleanAddress = (customerAddress || "").trim();

  // If no identifiable customer info is provided, skip customer ledger update
  if (!cleanPhone && (!cleanName || cleanName.toLowerCase() === "walk-in customer")) {
    return null;
  }

  const db = await getDb();
  const pointsEarned = calculateLoyaltyPoints(grandTotal);
  const duesToAdd = Math.max(0, Number(dueAmount) || 0);

  // Look up existing customer by phone or exact name
  let existingCustomers: Customer[] = [];
  if (cleanPhone) {
    existingCustomers = await db.select<Customer[]>(
      "SELECT * FROM customers WHERE TRIM(phone) = $1 ORDER BY loyalty_points DESC, id ASC LIMIT 1;",
      [cleanPhone]
    );
  }
  if (existingCustomers.length === 0 && cleanName && cleanName.toLowerCase() !== "walk-in customer") {
    existingCustomers = await db.select<Customer[]>(
      "SELECT * FROM customers WHERE LOWER(TRIM(name)) = LOWER($1) ORDER BY loyalty_points DESC, id ASC LIMIT 1;",
      [cleanName]
    );
  }

  let resultCustomer: Customer | null = null;

  if (existingCustomers.length > 0) {
    const cust = existingCustomers[0];
    await db.execute(
      `UPDATE customers 
       SET loyalty_points = loyalty_points + $1,
           dues = dues + $2,
           purchase_item_id = COALESCE($3, purchase_item_id),
           address = COALESCE(NULLIF($4, ''), address)
       WHERE id = $5;`,
      [pointsEarned, duesToAdd, firstProductId || null, cleanAddress, cust.id]
    );
    notifyDbUpdated("all");

    resultCustomer = await fetchCustomerById(cust.id);

    // Propagate updated customer & dues to Supabase Cloud
    if (resultCustomer) {
      try {
        const custUuid = toDeterministicUuid(2, resultCustomer.id);
        await syncCustomerUpsertCloud(custUuid, {
          name: resultCustomer.name,
          phone: resultCustomer.phone,
          address: resultCustomer.address,
          loyalty_points: resultCustomer.loyalty_points,
          dues: resultCustomer.dues,
        });
        if (duesToAdd > 0) {
          await syncCustomerDuesCloud(custUuid, resultCustomer.dues);
        }
      } catch (cloudErr) {
        console.warn("[CustomerService] Cloud customer update error:", cloudErr);
      }
    }
  } else {
    const insertRes = await db.execute(
      `INSERT INTO customers (name, phone, address, purchase_item_id, loyalty_points, dues)
       VALUES ($1, $2, $3, $4, $5, $6);`,
      [
        cleanName || "Customer",
        cleanPhone || "",
        cleanAddress,
        firstProductId || null,
        pointsEarned,
        duesToAdd,
      ]
    );
    notifyDbUpdated("all");

    const newId = insertRes.lastInsertId || 0;
    if (newId > 0) {
      resultCustomer = await fetchCustomerById(newId);
    }
    if (!resultCustomer && cleanPhone) {
      resultCustomer = await findCustomerByPhone(cleanPhone);
    }
    if (!resultCustomer && cleanName) {
      const rows = await db.select<Customer[]>(
        "SELECT * FROM customers WHERE LOWER(name) = LOWER($1) ORDER BY id DESC LIMIT 1;",
        [cleanName]
      );
      if (rows.length > 0) resultCustomer = rows[0];
    }

    // Propagate newly registered customer to Supabase Cloud
    if (resultCustomer) {
      try {
        const custUuid = toDeterministicUuid(2, resultCustomer.id);
        await syncCustomerUpsertCloud(custUuid, {
          name: resultCustomer.name,
          phone: resultCustomer.phone,
          address: resultCustomer.address,
          loyalty_points: resultCustomer.loyalty_points,
          dues: resultCustomer.dues,
        });
      } catch (cloudErr) {
        console.warn("[CustomerService] Cloud customer insert error:", cloudErr);
      }
    }
  }

  return resultCustomer;
}

/**
 * Adjusts customer loyalty points and dues following an invoice edit or return/exchange.
 * Computes net differences so points and dues are never double-counted, and syncs to cloud.
 */
export async function adjustCustomerSaleAfterReturn(
  phone: string,
  name: string,
  oldGrandTotal: number,
  newGrandTotal: number,
  oldDueAmount: number = 0,
  newDueAmount: number = 0,
  firstProductId?: number,
  customerId?: number | null
): Promise<void> {
  const cleanPhone = (phone || "").trim();
  const cleanName = (name || "").trim();

  if (!customerId && !cleanPhone && (!cleanName || cleanName.toLowerCase() === "walk-in customer")) {
    return;
  }

  const db = await getDb();
  const oldPoints = calculateLoyaltyPoints(oldGrandTotal);
  const newPoints = calculateLoyaltyPoints(newGrandTotal);
  const deltaPoints = newPoints - oldPoints;
  const deltaDues = (Number(newDueAmount) || 0) - (Number(oldDueAmount) || 0);

  // Look up customer by linked ID first, then trimmed phone, then exact name
  let existingCustomers: Customer[] = [];
  if (customerId && customerId > 0) {
    existingCustomers = await db.select<Customer[]>(
      "SELECT * FROM customers WHERE id = $1 LIMIT 1;",
      [customerId]
    );
  }
  if (existingCustomers.length === 0 && cleanPhone) {
    existingCustomers = await db.select<Customer[]>(
      "SELECT * FROM customers WHERE TRIM(phone) = $1 ORDER BY loyalty_points DESC, id ASC LIMIT 1;",
      [cleanPhone]
    );
  }
  if (existingCustomers.length === 0 && cleanName && cleanName.toLowerCase() !== "walk-in customer") {
    existingCustomers = await db.select<Customer[]>(
      "SELECT * FROM customers WHERE LOWER(TRIM(name)) = LOWER($1) ORDER BY loyalty_points DESC, id ASC LIMIT 1;",
      [cleanName]
    );
  }

  if (existingCustomers.length > 0) {
    const cust = existingCustomers[0];
    await db.execute(
      `UPDATE customers 
       SET loyalty_points = MAX(0, loyalty_points + $1),
           dues = MAX(0, dues + $2),
           purchase_item_id = COALESCE($3, purchase_item_id)
       WHERE id = $4;`,
      [deltaPoints, deltaDues, firstProductId || null, cust.id]
    );
    notifyDbUpdated("all");

    const updated = await fetchCustomerById(cust.id);
    if (updated) {
      try {
        const custUuid = toDeterministicUuid(2, updated.id);
        await syncCustomerUpsertCloud(custUuid, {
          name: updated.name,
          phone: updated.phone,
          address: updated.address,
          loyalty_points: updated.loyalty_points,
          dues: updated.dues,
        });
        if (deltaDues !== 0) {
          await syncCustomerDuesCloud(custUuid, updated.dues);
        }
      } catch (cloudErr) {
        console.warn("[CustomerService] Cloud return customer sync error:", cloudErr);
      }
    }
  }
}

/**
 * Create a new customer in SQLite and propagate to Supabase Cloud.
 */
export async function createCustomer(input: CustomerInput): Promise<Customer> {
  const db = await getDb();
  const cleanName = (input.name || "").trim();
  const cleanPhone = (input.phone || "").trim();
  const cleanAddress = (input.address || "").trim();

  if (cleanPhone) {
    const dupPhone = await db.select<Customer[]>(
      "SELECT id, name FROM customers WHERE TRIM(phone) = $1 LIMIT 1;",
      [cleanPhone]
    );
    if (dupPhone.length > 0) {
      throw new Error(
        `A customer with phone "${cleanPhone}" already exists (${dupPhone[0].name}). Please edit the existing record instead.`
      );
    }
  } else if (cleanName) {
    const dupName = await db.select<Customer[]>(
      "SELECT id, name FROM customers WHERE LOWER(TRIM(name)) = LOWER($1) AND TRIM(COALESCE(phone, '')) = '' LIMIT 1;",
      [cleanName]
    );
    if (dupName.length > 0) {
      throw new Error(
        `Customer "${dupName[0].name}" already exists. Please edit the existing record or add a phone number.`
      );
    }
  }

  const res = await db.execute(
    `INSERT INTO customers (name, phone, address, purchase_item_id, loyalty_points, dues)
     VALUES ($1, $2, $3, $4, $5, $6);`,
    [
      cleanName,
      cleanPhone,
      cleanAddress,
      input.purchase_item_id || null,
      input.loyalty_points || 0,
      input.dues || 0,
    ]
  );
  notifyDbUpdated("all");
  const id = res.lastInsertId || 0;
  const created = await fetchCustomerById(id);

  // Propagate to Supabase Cloud
  try {
    const custUuid = toDeterministicUuid(2, id);
    await syncCustomerUpsertCloud(custUuid, input);
  } catch (cloudErr) {
    console.warn("[CustomerService] Cloud customer upsert error:", cloudErr);
  }

  if (!created) {
    return {
      id,
      name: input.name,
      phone: input.phone || "",
      address: input.address || "",
      loyalty_points: input.loyalty_points || 0,
      dues: input.dues || 0,
    };
  }
  return created;
}

/**
 * Update an existing customer.
 */
export async function updateCustomer(id: number, input: CustomerInput): Promise<Customer> {
  const db = await getDb();
  const cleanName = (input.name || "").trim();
  const cleanPhone = (input.phone || "").trim();
  const cleanAddress = (input.address || "").trim();

  if (cleanPhone) {
    const conflict = await db.select<Customer[]>(
      "SELECT id, name FROM customers WHERE TRIM(phone) = $1 AND id != $2 LIMIT 1;",
      [cleanPhone, id]
    );
    if (conflict.length > 0) {
      throw new Error(
        `Phone number "${cleanPhone}" is already assigned to another customer (${conflict[0].name}).`
      );
    }
  }

  await db.execute(
    `UPDATE customers 
     SET name = $1, 
         phone = $2, 
         address = $3, 
         loyalty_points = COALESCE($4, loyalty_points), 
         dues = COALESCE($5, dues)
     WHERE id = $6;`,
    [
      cleanName,
      cleanPhone,
      cleanAddress,
      input.loyalty_points !== undefined ? input.loyalty_points : null,
      input.dues !== undefined ? input.dues : null,
      id,
    ]
  );
  notifyDbUpdated("all");
  const updated = await fetchCustomerById(id);
  if (!updated) throw new Error(`Customer #${id} not found after update.`);

  // Propagate to Supabase Cloud
  try {
    const custUuid = toDeterministicUuid(2, id);
    await syncCustomerUpsertCloud(custUuid, {
      name: updated.name,
      phone: updated.phone,
      address: updated.address,
      loyalty_points: updated.loyalty_points,
      dues: updated.dues,
    });
  } catch (cloudErr) {
    console.warn("[CustomerService] Cloud customer update error:", cloudErr);
  }

  return updated;
}

/**
 * Delete a customer by ID with offline queueing and Supabase soft-deletion.
 */
export async function deleteCustomer(id: number): Promise<void> {
  const db = await getDb();
  const existing = await fetchCustomerById(id);
  const custUuid = toDeterministicUuid(2, id);

  // 1. Queue for offline sync in pending_deletions table
  try {
    await db.execute(
      "INSERT INTO pending_deletions (entity_type, record_uuid, payload) VALUES ($1, $2, $3);",
      ["customers", custUuid, JSON.stringify(existing || { id })]
    );
  } catch (queueErr) {
    console.warn("[CustomerService] Failed to record pending deletion:", queueErr);
  }

  // 2. Delete locally in SQLite
  await db.execute("DELETE FROM customers WHERE id = $1;", [id]);
  notifyDbUpdated("all");

  // 3. Propagate deletion to Supabase customers_cloud (is_deleted = true)
  try {
    const cloudRes = await deleteCustomerCloud(
      custUuid,
      (existing ? { id: existing.id, name: existing.name } : { id }) as Record<string, unknown>
    );
    if (cloudRes.ok) {
      await db.execute(
        "DELETE FROM pending_deletions WHERE record_uuid = $1 AND entity_type = 'customers';",
        [custUuid]
      );
    }
  } catch {
    triggerV3Sync();
  }
}

/**
 * Settle or reduce customer outstanding dues.
 */
export async function settleCustomerDues(customerId: number, amountToClear: number): Promise<void> {
  const db = await getDb();
  const existing = await fetchCustomerById(customerId);
  const currentDues = existing?.dues || 0;
  const newDues = Math.max(0, currentDues - amountToClear);

  await db.execute(
    "UPDATE customers SET dues = $1 WHERE id = $2;",
    [newDues, customerId]
  );
  notifyDbUpdated("all");

  // Propagate updated dues to Supabase
  try {
    const custUuid = toDeterministicUuid(2, customerId);
    await syncCustomerDuesCloud(custUuid, newDues);
  } catch (cloudErr) {
    console.warn("[CustomerService] Cloud dues sync error:", cloudErr);
  }
}

/**
 * Fetch sales history for a specific customer.
 */
export async function fetchCustomerSales(phone?: string, name?: string): Promise<Sale[]> {
  const db = await getDb();
  const cleanPhone = (phone || "").trim();
  const cleanName = (name || "").trim();
  if (!cleanPhone && (!cleanName || cleanName.toLowerCase() === "walk-in customer")) return [];

  return await db.select<Sale[]>(
    `SELECT * FROM sales 
     WHERE (customer_phone = $1 AND customer_phone IS NOT NULL AND customer_phone != '')
        OR (LOWER(customer_name) = LOWER($2) AND customer_name IS NOT NULL AND customer_name != '' AND LOWER(customer_name) != 'walk-in customer')
     ORDER BY created_at DESC;`,
    [cleanPhone, cleanName]
  );
}

/**
 * Fetch purchased items for a given sale / invoice.
 */
export async function fetchSaleItems(
  saleIdOrInvoice: number | string,
  invoiceNoParam?: string
): Promise<SaleItem[]> {
  const db = await getDb();
  const numericId = typeof saleIdOrInvoice === "number" ? saleIdOrInvoice : parseInt(String(saleIdOrInvoice), 10) || 0;
  const invoiceNo = invoiceNoParam || (typeof saleIdOrInvoice === "string" ? saleIdOrInvoice : "");

  return await db.select<SaleItem[]>(
    `SELECT * FROM sale_items 
     WHERE (sale_id IS NOT NULL AND sale_id = $1)
        OR (invoice_no IS NOT NULL AND invoice_no != '' AND invoice_no = $2)
     ORDER BY id ASC;`,
    [numericId, invoiceNo]
  );
}

/**
 * Compatibility class wrapper for customer operations.
 */
export class CustomerService {
  static calculateLoyaltyPoints = calculateLoyaltyPoints;
  static recordCustomerSale = recordCustomerSale;
  static adjustCustomerSaleAfterReturn = adjustCustomerSaleAfterReturn;
  static fetchCustomers = fetchCustomers;
  static fetchCustomerById = fetchCustomerById;
  static findCustomerByPhone = findCustomerByPhone;
  static createCustomer = createCustomer;
  static updateCustomer = updateCustomer;
  static deleteCustomer = deleteCustomer;
  static settleCustomerDues = settleCustomerDues;
  static fetchCustomerSales = fetchCustomerSales;
  static fetchSaleItems = fetchSaleItems;
}

export default CustomerService;
