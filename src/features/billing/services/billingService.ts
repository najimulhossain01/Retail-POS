import { getDb } from "../../../services/database";
import { notifyDbUpdated } from "../../../services/syncProcessor";
import { Sale, SaleItem, CreateSaleInput, UpdateSaleInput } from "../types";
import {
  recordCustomerSale,
  calculateLoyaltyPoints,
  adjustCustomerSaleAfterReturn,
  fetchCustomerById,
} from "../../customers/services/customerService";
import { generateInvoiceInfo, getRealTime } from "../../../services/realtimeService";
import { invoiceToEan13 } from "../../../utils/ean13";
import {
  deleteSaleCloud,
  syncCustomerDuesCloud,
  syncCustomerUpsertCloud,
  toDeterministicUuid,
  triggerV3Sync,
} from "../../../services/v3SyncService";

async function resolveProductIdForItem(
  db: Awaited<ReturnType<typeof getDb>>,
  item: { product_id?: number | null; barcode?: string | null; product_name?: string | null }
): Promise<number | null> {
  if (item.product_id && item.product_id > 0) {
    const byId = await db.select<{ id: number }[]>(
      "SELECT id FROM products WHERE id = $1 LIMIT 1",
      [item.product_id]
    );
    if (byId.length > 0) return byId[0].id;
  }

  const cleanBarcode = (item.barcode || "").trim();
  if (cleanBarcode) {
    const byBarcode = await db.select<{ id: number }[]>(
      "SELECT id FROM products WHERE LOWER(TRIM(barcode)) = LOWER($1) LIMIT 1",
      [cleanBarcode]
    );
    if (byBarcode.length > 0) return byBarcode[0].id;
  }

  const cleanName = (item.product_name || "").trim();
  if (cleanName) {
    const byName = await db.select<{ id: number }[]>(
      "SELECT id FROM products WHERE LOWER(TRIM(name)) = LOWER($1) LIMIT 1",
      [cleanName]
    );
    if (byName.length > 0) return byName[0].id;
  }

  return null;
}

export async function createSale(input: CreateSaleInput): Promise<Sale> {
  const db = await getDb();

  if (input.items.length === 0) {
    throw new Error("Cart is empty.");
  }

  // 1. Verify stock availability for all items
  for (const item of input.items) {
    const rows = await db.select<{ stock: number }[]>(
      "SELECT stock FROM products WHERE id = $1",
      [item.product_id]
    );
    if (rows.length === 0) {
      throw new Error(`Product ID #${item.product_id} not found.`);
    }
    if (rows[0].stock < item.quantity) {
      throw new Error(
        `Insufficient stock for "${item.product_name}". Available: ${rows[0].stock}, Requested: ${item.quantity}`
      );
    }
  }

  // Calibrated real-world invoice number and timestamp (in Asia/Kolkata timezone)
  const { invoiceNo, counterId, localCreatedAt } = generateInvoiceInfo();

  // Subtotal (Total MRP), Discount, Inclusive GST, and Grand Total
  let sellingTotal = 0;
  let totalMrp = input.total_mrp || 0;
  let calculatedGst = 0;

  for (const item of input.items) {
    const itemSellingTotal = item.price * item.quantity;
    sellingTotal += itemSellingTotal;
    const itemMrp = item.mrp !== undefined ? item.mrp : item.price;
    if (!input.total_mrp) {
      totalMrp += itemMrp * item.quantity;
    }

    const gstRate = item.gst_rate || 0;
    if (gstRate > 0) {
      const itemTaxable = itemSellingTotal / (1 + gstRate / 100);
      calculatedGst += itemSellingTotal - itemTaxable;
    }
  }

  const discountVal =
    input.discount !== undefined
      ? input.discount
      : Math.max(0, totalMrp - sellingTotal);
  const taxAmountVal =
    input.tax_amount !== undefined ? input.tax_amount : calculatedGst;

  const dbTotalAmount = totalMrp > 0 ? totalMrp : sellingTotal;
  const grandTotal = Math.max(0, dbTotalAmount - discountVal);

  let formattedPaymentMode = input.payment_mode || "Cash";
  const dueAmt = input.due_amount !== undefined ? input.due_amount : 0;
  const cashPaidAmt = input.cash_paid !== undefined ? input.cash_paid : 0;
  const upiPaidAmt = input.upi_paid !== undefined ? input.upi_paid : 0;

  if (input.payment_mode.toLowerCase().includes("split")) {
    if (dueAmt > 0) {
      formattedPaymentMode = `Split (Cash: ₹${cashPaidAmt.toFixed(2)}, UPI: ₹${upiPaidAmt.toFixed(2)}, Due: ₹${dueAmt.toFixed(2)})`;
    } else {
      formattedPaymentMode = `Split (Cash: ₹${cashPaidAmt.toFixed(2)}, UPI: ₹${upiPaidAmt.toFixed(2)})`;
    }
  } else if (dueAmt > 0 && !formattedPaymentMode.toLowerCase().includes("due")) {
    formattedPaymentMode = `${formattedPaymentMode} (Due: ₹${dueAmt.toFixed(2)})`;
  }

  // 1.5 Resolve customer_id (and name/address fallback) if customer is registered
  let resolvedCustomerId: number | null = null;
  let matchedCustomerName = "";
  let matchedCustomerAddress = "";
  const cleanPhone = (input.customer_phone || "").trim();
  const cleanName = (input.customer_name || "").trim();
  if (cleanPhone) {
    const custs = await db.select<{ id: number; name: string; address: string | null }[]>(
      "SELECT id, name, address FROM customers WHERE TRIM(phone) = $1 ORDER BY loyalty_points DESC, id ASC LIMIT 1",
      [cleanPhone]
    );
    if (custs && custs.length > 0) {
      resolvedCustomerId = custs[0].id;
      matchedCustomerName = custs[0].name || "";
      matchedCustomerAddress = custs[0].address || "";
    }
  }
  if (!resolvedCustomerId && cleanName && cleanName.toLowerCase() !== "walk-in customer") {
    const custs = await db.select<{ id: number; name: string; address: string | null }[]>(
      "SELECT id, name, address FROM customers WHERE LOWER(TRIM(name)) = LOWER($1) ORDER BY loyalty_points DESC, id ASC LIMIT 1",
      [cleanName]
    );
    if (custs && custs.length > 0) {
      resolvedCustomerId = custs[0].id;
      matchedCustomerName = custs[0].name || "";
      matchedCustomerAddress = custs[0].address || "";
    }
  }

  // 2. Insert master sale record & retrieve lastInsertId
  const cleanAddress = (input.customer_address || "").trim() || matchedCustomerAddress;
  const insertSaleRes = await db.execute(
    `INSERT INTO sales (
       invoice_no, counter_id, customer_name, customer_phone, customer_address, customer_id,
       total_amount, discount, tax_amount, grand_total, payment_mode,
       paid_amount, due_amount, cash_paid, upi_paid,
       marketing_person_id, created_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [
      invoiceNo,
      counterId,
      cleanName || matchedCustomerName || "Walk-in Customer",
      cleanPhone,
      cleanAddress,
      resolvedCustomerId,
      dbTotalAmount,
      discountVal,
      taxAmountVal,
      grandTotal,
      formattedPaymentMode,
      input.paid_amount !== undefined ? input.paid_amount : grandTotal,
      dueAmt,
      cashPaidAmt,
      upiPaidAmt,
      input.marketing_person_id || null,
      localCreatedAt,
    ]
  );

  let saleId = insertSaleRes.lastInsertId;
  if (!saleId) {
    const rows = await db.select<{ id: number }[]>(
      "SELECT id FROM sales WHERE invoice_no = $1",
      [invoiceNo]
    );
    if (!rows || rows.length === 0) {
      throw new Error("Failed to retrieve invoice record ID.");
    }
    saleId = rows[0].id;
  }

  // If marketing person selected, record sales amount to their account
  if (input.marketing_person_id) {
    try {
      await db.execute(
        "UPDATE marketing SET sales = sales + $1 WHERE id = $2",
        [grandTotal, input.marketing_person_id]
      );
    } catch (mktErr) {
      console.error("Failed to update marketing personnel sales:", mktErr);
    }
  }

  // 3. Insert sale items & deduct stock
  const saleItems: SaleItem[] = [];
  for (const item of input.items) {
    const itemTotal = item.price * item.quantity;
    const itemMrp = item.mrp !== undefined && item.mrp > 0 ? item.mrp : item.price;
    await db.execute(
      `INSERT INTO sale_items (sale_id, invoice_no, product_id, product_name, barcode, price, quantity, total_price, mrp)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        saleId,
        invoiceNo,
        item.product_id,
        item.product_name,
        item.barcode || "",
        item.price,
        item.quantity,
        itemTotal,
        itemMrp,
      ]
    );

    // Deduct stock and update mrp & price in products table if modified
    if (item.mrp !== undefined && item.mrp > 0) {
      await db.execute(
        "UPDATE products SET stock = stock - $1, price = $2, mrp = $3 WHERE id = $4",
        [item.quantity, item.price, item.mrp, item.product_id]
      );
    } else {
      await db.execute(
        "UPDATE products SET stock = stock - $1, price = $2 WHERE id = $3",
        [item.quantity, item.price, item.product_id]
      );
    }

    saleItems.push({
      sale_id: saleId,
      invoice_no: invoiceNo,
      product_id: item.product_id,
      product_name: item.product_name,
      barcode: item.barcode || "",
      price: item.price,
      quantity: item.quantity,
      total_price: itemTotal,
      mrp: item.mrp !== undefined ? item.mrp : item.price,
    });
  }

  // 4. Record sale on customer profile (update loyalty points, dues & purchased item)
  let totalCustomerPoints: number | undefined = undefined;
  try {
    const firstProductId = input.items[0]?.product_id;
    const custRecord = await recordCustomerSale(
      input.customer_phone || "",
      input.customer_name || "",
      grandTotal,
      input.payment_mode || "Cash",
      firstProductId,
      input.due_amount,
      cleanAddress
    );

    if (custRecord) {
      // If customer was newly auto-created or resolved ID was missing, back-link sales.customer_id
      if (!resolvedCustomerId || resolvedCustomerId !== custRecord.id) {
        resolvedCustomerId = custRecord.id;
        await db.execute(
          "UPDATE sales SET customer_id = $1 WHERE id = $2",
          [resolvedCustomerId, saleId]
        );
      }
      totalCustomerPoints = custRecord.loyalty_points;
    } else {
      // Fetch the updated total loyalty points for this customer if already registered
      if (cleanPhone) {
        const custRows = await db.select<{ loyalty_points: number }[]>(
          "SELECT loyalty_points FROM customers WHERE phone = $1 LIMIT 1",
          [cleanPhone]
        );
        if (custRows.length > 0) totalCustomerPoints = custRows[0].loyalty_points;
      } else if (cleanName && cleanName.toLowerCase() !== "walk-in customer") {
        const custRows = await db.select<{ loyalty_points: number }[]>(
          "SELECT loyalty_points FROM customers WHERE LOWER(name) = LOWER($1) LIMIT 1",
          [cleanName]
        );
        if (custRows.length > 0) totalCustomerPoints = custRows[0].loyalty_points;
      }
    }

    if (totalCustomerPoints !== undefined) {
      await db.execute(
        "UPDATE sales SET customer_points = $1, loyalty_points = $1 WHERE id = $2",
        [totalCustomerPoints, saleId]
      );
    }
  } catch (custErr) {
    console.error("Failed to sync customer sale record:", custErr);
  }

  return {
    id: saleId,
    invoice_no: invoiceNo,
    counter_id: counterId,
    customer_id: resolvedCustomerId,
    customer_name: input.customer_name || "Walk-in Customer",
    customer_phone: input.customer_phone || "",
    customer_address: cleanAddress,
    total_amount: dbTotalAmount,
    discount: discountVal,
    tax_amount: taxAmountVal,
    grand_total: grandTotal,
    payment_mode: formattedPaymentMode,
    paid_amount: input.paid_amount !== undefined ? input.paid_amount : grandTotal,
    due_amount: dueAmt,
    cash_paid: cashPaidAmt,
    upi_paid: upiPaidAmt,
    customer_points: totalCustomerPoints,
    created_at: localCreatedAt,
    items: saleItems,
  };
}

export async function fetchSales(): Promise<Sale[]> {
  const db = await getDb();
  const sales = await db.select<Sale[]>(
    "SELECT * FROM sales ORDER BY id DESC"
  );
  return sales;
}

export async function fetchTodayBillsCount(): Promise<number> {
  try {
    const db = await getDb();
    const now = getRealTime();
    const parts = new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const dateStr = `${map.year}${map.month}${map.day}`;
    const invPatternWithCounter = `INV-%-${dateStr}-%`;
    const invPatternLegacy = `INV-${dateStr}-%`;
    const todayStr = now.toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

    const res = await db.select<{ count: number }[]>(
      `SELECT COUNT(*) as count FROM sales 
       WHERE invoice_no LIKE $1 OR invoice_no LIKE $2 OR created_at LIKE '%' || $3 || '%'`,
      [invPatternWithCounter, invPatternLegacy, todayStr]
    );
    return res && res.length > 0 ? Number(res[0].count) || 0 : 0;
  } catch (err) {
    console.warn("Failed to fetch today bills count:", err);
    return 0;
  }
}

export async function fetchSaleDetails(saleId: number): Promise<Sale | null> {
  const db = await getDb();
  const sales = await db.select<Sale[]>(
    "SELECT * FROM sales WHERE id = $1",
    [saleId]
  );
  if (sales.length === 0) return null;

  const sale = sales[0];
  const items = await db.select<SaleItem[]>(
    `SELECT * FROM sale_items 
     WHERE sale_id = $1 OR (invoice_no IS NOT NULL AND invoice_no != '' AND invoice_no = $2)
     ORDER BY id ASC`,
    [saleId, sale.invoice_no]
  );
  sale.items = items;

  if (sale.customer_points === undefined || sale.customer_points === null || sale.customer_points === 0) {
    const phone = (sale.customer_phone || "").trim();
    const name = (sale.customer_name || "").trim();
    if (phone || (name && name.toLowerCase() !== "walk-in customer")) {
      try {
        const custRows = await db.select<{ loyalty_points: number; address?: string }[]>(
          "SELECT loyalty_points, address FROM customers WHERE (phone = $1 AND phone != '') OR LOWER(name) = LOWER($2) LIMIT 1",
          [phone, name]
        );
        if (custRows.length > 0) {
          sale.customer_points = custRows[0].loyalty_points;
          if (!sale.customer_address && custRows[0].address) {
            sale.customer_address = custRows[0].address;
          }
        }
      } catch {
        // ignore
      }
    }
  }

  return sale;
}

export async function fetchSaleByInvoice(invoiceNo: string): Promise<Sale | null> {
  const db = await getDb();
  const trimmed = invoiceNo.trim();
  if (!trimmed) return null;

  // 1. Exact match by invoice_no
  let sales = await db.select<Sale[]>(
    "SELECT * FROM sales WHERE LOWER(invoice_no) = LOWER($1) LIMIT 1",
    [trimmed]
  );

  // 2. EAN-13 barcode scan match (13 digits)
  if (sales.length === 0 && /^\d{13}$/.test(trimmed)) {
    // If derived from INV-YYYYMMDD-HHMMSS-RRR (YYMMDDHHMMSS + C)
    const yy = trimmed.slice(0, 2);
    const mm = trimmed.slice(2, 4);
    const dd = trimmed.slice(4, 6);
    const hh = trimmed.slice(6, 8);
    const min = trimmed.slice(8, 10);
    const ss = trimmed.slice(10, 12);
    const invPrefixWithCounter = `INV-%20${yy}${mm}${dd}-${hh}${min}${ss}%`;
    const invPrefixLegacy = `INV-20${yy}${mm}${dd}-${hh}${min}${ss}%`;

    sales = await db.select<Sale[]>(
      "SELECT * FROM sales WHERE invoice_no LIKE $1 OR invoice_no LIKE $2 LIMIT 1",
      [invPrefixWithCounter, invPrefixLegacy]
    );

    // Fallback: match against recent sales using invoiceToEan13
    if (sales.length === 0) {
      const recent = await db.select<Sale[]>(
        "SELECT * FROM sales ORDER BY id DESC LIMIT 200"
      );
      const match = recent.find((s) => invoiceToEan13(s.invoice_no, s.id) === trimmed);
      if (match) {
        sales = [match];
      }
    }
  }

  // 3. Fallback: match by partial invoice or ID
  if (sales.length === 0) {
    sales = await db.select<Sale[]>(
      "SELECT * FROM sales WHERE invoice_no LIKE '%' || $1 || '%' OR id = $2 LIMIT 1",
      [trimmed, parseInt(trimmed, 10) || 0]
    );
  }

  if (sales.length === 0) return null;

  const sale = sales[0];
  const items = await db.select<SaleItem[]>(
    `SELECT * FROM sale_items 
     WHERE (invoice_no IS NOT NULL AND invoice_no != '' AND invoice_no = $1) OR sale_id = $2
     ORDER BY id ASC`,
    [sale.invoice_no, sale.id]
  );
  for (const item of items) {
    const resolvedPid = await resolveProductIdForItem(db, item);
    if (resolvedPid) {
      item.product_id = resolvedPid;
    }
  }
  sale.items = items;

  if (sale.customer_points === undefined || sale.customer_points === null || sale.customer_points === 0) {
    const phone = (sale.customer_phone || "").trim();
    const name = (sale.customer_name || "").trim();
    if (phone || (name && name.toLowerCase() !== "walk-in customer")) {
      try {
        const custRows = await db.select<{ loyalty_points: number; address?: string }[]>(
          "SELECT loyalty_points, address FROM customers WHERE (TRIM(phone) = $1 AND TRIM(phone) != '') OR LOWER(TRIM(name)) = LOWER($2) ORDER BY loyalty_points DESC, id ASC LIMIT 1",
          [phone, name]
        );
        if (custRows.length > 0) {
          sale.customer_points = custRows[0].loyalty_points;
          if (!sale.customer_address && custRows[0].address) {
            sale.customer_address = custRows[0].address;
          }
        }
      } catch {
        // ignore
      }
    }
  }

  return sale;
}

export async function updateSale(
  saleId: number,
  input: UpdateSaleInput
): Promise<Sale> {
  const db = await getDb();

  if (input.items.length === 0) {
    throw new Error("Sale must contain at least one product item.");
  }

  // 1. Fetch old sale & old sale items
  const oldSales = await db.select<Sale[]>("SELECT * FROM sales WHERE id = $1", [
    saleId,
  ]);
  if (oldSales.length === 0) {
    throw new Error("Sale record not found.");
  }
  const oldSale = oldSales[0];
  const oldItems = await db.select<SaleItem[]>(
    "SELECT * FROM sale_items WHERE (invoice_no IS NOT NULL AND invoice_no != '' AND invoice_no = $1) OR sale_id = $2",
    [oldSale.invoice_no, saleId]
  );

  // 2. Compute net stock changes per product (resolving synced rows with NULL product_id via barcode/name)
  const stockChanges: Record<number, number> = {};
  for (const oldItem of oldItems) {
    const pid = await resolveProductIdForItem(db, oldItem);
    if (pid) {
      stockChanges[pid] = (stockChanges[pid] || 0) - oldItem.quantity;
    }
  }
  const resolvedInputProductIds: (number | null)[] = [];
  for (const newItem of input.items) {
    const pid = await resolveProductIdForItem(db, newItem);
    resolvedInputProductIds.push(pid);
    if (pid) {
      stockChanges[pid] = (stockChanges[pid] || 0) + newItem.quantity;
    }
  }

  // Validate stock availability for products where requirement increased
  for (const [pIdStr, diff] of Object.entries(stockChanges)) {
    const pId = Number(pIdStr);
    if (diff > 0) {
      const rows = await db.select<{ name: string; stock: number }[]>(
        "SELECT name, stock FROM products WHERE id = $1",
        [pId]
      );
      if (rows.length === 0) {
        throw new Error(`Product ID #${pId} not found.`);
      }
      if (rows[0].stock < diff) {
        throw new Error(
          `Insufficient stock for "${rows[0].name}". Required additional: ${diff}, Available: ${rows[0].stock}`
        );
      }
    }
  }

  // 3. Recalculate Totals, Discounts, and Inclusive GST
  let sellingTotal = 0;
  let totalMrp = input.total_mrp || 0;
  let calculatedGst = 0;

  for (const item of input.items) {
    const itemSellingTotal = item.price * item.quantity;
    sellingTotal += itemSellingTotal;
    const itemMrp = item.mrp !== undefined && item.mrp > 0 ? item.mrp : item.price;
    if (!input.total_mrp) {
      totalMrp += itemMrp * item.quantity;
    }

    const gstRate = item.gst_rate || 0;
    if (gstRate > 0) {
      const itemTaxable = itemSellingTotal / (1 + gstRate / 100);
      calculatedGst += itemSellingTotal - itemTaxable;
    }
  }

  const mrpDiscount = Math.max(0, totalMrp - sellingTotal);
  const dbTotalAmount = Math.max(totalMrp, sellingTotal);
  const discountVal =
    input.discount !== undefined
      ? Math.max(0, input.discount)
      : mrpDiscount;
  const taxAmountVal =
    input.tax_amount !== undefined ? input.tax_amount : calculatedGst;

  const grandTotal = Math.max(0, dbTotalAmount - discountVal);

  let formattedPaymentMode = input.payment_mode || oldSale.payment_mode || "Cash";
  const dueAmt = Math.max(0, input.due_amount !== undefined ? input.due_amount : 0);
  const finalPaidAmount =
    input.paid_amount !== undefined
      ? Math.max(0, input.paid_amount)
      : Math.max(0, grandTotal - dueAmt);
  const cashPaidAmt = input.cash_paid !== undefined ? input.cash_paid : 0;
  const upiPaidAmt = input.upi_paid !== undefined ? input.upi_paid : 0;

  if (formattedPaymentMode.toLowerCase().includes("split")) {
    if (dueAmt > 0) {
      formattedPaymentMode = `Split (Cash: ₹${cashPaidAmt.toFixed(2)}, UPI: ₹${upiPaidAmt.toFixed(2)}, Due: ₹${dueAmt.toFixed(2)})`;
    } else {
      formattedPaymentMode = `Split (Cash: ₹${cashPaidAmt.toFixed(2)}, UPI: ₹${upiPaidAmt.toFixed(2)})`;
    }
  } else if (dueAmt > 0 && !formattedPaymentMode.toLowerCase().includes("due")) {
    formattedPaymentMode = `${formattedPaymentMode} (Due: ₹${dueAmt.toFixed(2)})`;
  }

  // 4. Update products stock
  for (const [pIdStr, diff] of Object.entries(stockChanges)) {
    const pId = Number(pIdStr);
    if (diff !== 0) {
      await db.execute("UPDATE products SET stock = stock - $1 WHERE id = $2", [
        diff,
        pId,
      ]);
    }
  }

  // 5. Update Marketing person sales
  const oldMktId = oldSale.marketing_person_id;
  const newMktId = input.marketing_person_id;
  if (oldMktId && oldMktId !== newMktId) {
    try {
      await db.execute(
        "UPDATE marketing SET sales = MAX(0, sales - $1) WHERE id = $2",
        [oldSale.grand_total, oldMktId]
      );
    } catch (e) {
      console.error("Failed to revert old marketing sales:", e);
    }
  }
  if (newMktId) {
    const salesDiff =
      oldMktId === newMktId ? grandTotal - oldSale.grand_total : grandTotal;
    try {
      if (salesDiff >= 0) {
        await db.execute(
          "UPDATE marketing SET sales = sales + $1 WHERE id = $2",
          [salesDiff, newMktId]
        );
      } else {
        await db.execute(
          "UPDATE marketing SET sales = MAX(0, sales - $1) WHERE id = $2",
          [Math.abs(salesDiff), newMktId]
        );
      }
    } catch (e) {
      console.error("Failed to update marketing sales:", e);
    }
  }

  // 6. Update master sale record
  const resolvedAddress =
    input.customer_address !== undefined
      ? input.customer_address.trim()
      : (oldSale.customer_address || "").trim();

  await db.execute(
    `UPDATE sales 
     SET customer_name = $1,
         customer_phone = $2,
         customer_address = $3,
         total_amount = $4,
         discount = $5,
         tax_amount = $6,
         grand_total = $7,
         payment_mode = $8,
         paid_amount = $9,
         due_amount = $10,
         cash_paid = $11,
         upi_paid = $12,
         marketing_person_id = $13
     WHERE invoice_no = $14`,
    [
      input.customer_name || "Walk-in Customer",
      input.customer_phone || "",
      resolvedAddress,
      dbTotalAmount,
      discountVal,
      taxAmountVal,
      grandTotal,
      formattedPaymentMode,
      finalPaidAmount,
      dueAmt,
      cashPaidAmt,
      upiPaidAmt,
      newMktId || null,
      oldSale.invoice_no,
    ]
  );

  // 7. Update sale_items
  await db.execute("DELETE FROM sale_items WHERE invoice_no = $1", [oldSale.invoice_no]);
  const newSaleItems: SaleItem[] = [];
  for (let i = 0; i < input.items.length; i++) {
    const item = input.items[i];
    const effectivePid = resolvedInputProductIds[i] ?? item.product_id;
    const itemTotal = item.price * item.quantity;
    const itemMrp = item.mrp !== undefined && item.mrp > 0 ? item.mrp : item.price;
    await db.execute(
      `INSERT INTO sale_items (sale_id, invoice_no, product_id, product_name, barcode, price, quantity, total_price, mrp)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        saleId,
        oldSale.invoice_no,
        effectivePid,
        item.product_name,
        item.barcode || "",
        item.price,
        item.quantity,
        itemTotal,
        itemMrp,
      ]
    );
    newSaleItems.push({
      sale_id: saleId,
      invoice_no: oldSale.invoice_no,
      product_id: effectivePid || 0,
      product_name: item.product_name,
      barcode: item.barcode || "",
      price: item.price,
      quantity: item.quantity,
      total_price: itemTotal,
      mrp: itemMrp,
    });
  }

  // 8. Adjust customer loyalty points and dues (prevents duplicate counting)
  let updatedCustomerPoints: number | undefined = oldSale.customer_points;
  try {
    const firstProductId = resolvedInputProductIds[0] ?? input.items[0]?.product_id;
    const phoneForLookup = (input.customer_phone || oldSale.customer_phone || "").trim();
    const nameForLookup = (input.customer_name || oldSale.customer_name || "").trim();
    await adjustCustomerSaleAfterReturn(
      phoneForLookup,
      nameForLookup,
      oldSale.grand_total,
      grandTotal,
      oldSale.due_amount || 0,
      dueAmt,
      firstProductId,
      oldSale.customer_id
    );

    if (oldSale.customer_id && oldSale.customer_id > 0) {
      const rows = await db.select<{ loyalty_points: number }[]>(
        "SELECT loyalty_points FROM customers WHERE id = $1 LIMIT 1",
        [oldSale.customer_id]
      );
      if (rows.length > 0) updatedCustomerPoints = rows[0].loyalty_points || 0;
    } else if (phoneForLookup) {
      const rows = await db.select<{ loyalty_points: number }[]>(
        "SELECT loyalty_points FROM customers WHERE TRIM(phone) = $1 ORDER BY loyalty_points DESC, id ASC LIMIT 1",
        [phoneForLookup]
      );
      if (rows.length > 0) updatedCustomerPoints = rows[0].loyalty_points || 0;
    } else if (nameForLookup && nameForLookup.toLowerCase() !== "walk-in customer") {
      const rows = await db.select<{ loyalty_points: number }[]>(
        "SELECT loyalty_points FROM customers WHERE LOWER(TRIM(name)) = LOWER($1) ORDER BY loyalty_points DESC, id ASC LIMIT 1",
        [nameForLookup]
      );
      if (rows.length > 0) updatedCustomerPoints = rows[0].loyalty_points || 0;
    }

    if (updatedCustomerPoints !== undefined) {
      await db.execute(
        "UPDATE sales SET customer_points = $1, loyalty_points = $1 WHERE invoice_no = $2",
        [updatedCustomerPoints, oldSale.invoice_no]
      );
    }
  } catch (custErr) {
    console.error("Failed to sync customer sale record on update:", custErr);
  }

  notifyDbUpdated("all");

  return {
    id: saleId,
    invoice_no: oldSale.invoice_no,
    counter_id: oldSale.counter_id,
    customer_id: oldSale.customer_id,
    customer_name: input.customer_name || "Walk-in Customer",
    customer_phone: input.customer_phone || "",
    customer_address: resolvedAddress,
    total_amount: dbTotalAmount,
    discount: discountVal,
    tax_amount: taxAmountVal,
    grand_total: grandTotal,
    payment_mode: formattedPaymentMode,
    paid_amount: finalPaidAmount,
    due_amount: dueAmt,
    cash_paid: cashPaidAmt,
    upi_paid: upiPaidAmt,
    customer_points: updatedCustomerPoints,
    marketing_person_id: newMktId,
    created_at: oldSale.created_at,
    items: newSaleItems,
  };
}

export async function deleteSale(saleId: number): Promise<void> {
  const db = await getDb();

  // 1. Get sale record
  const sales = await db.select<Sale[]>("SELECT * FROM sales WHERE id = $1", [
    saleId,
  ]);
  if (!sales || sales.length === 0) {
    throw new Error("Sale record not found.");
  }
  const sale = sales[0];

  // 2. Get sale items (match by sale_id or invoice_no to handle synced/cloud-restored rows)
  const saleItems = await db.select<SaleItem[]>(
    `SELECT * FROM sale_items 
     WHERE sale_id = $1 OR (invoice_no IS NOT NULL AND invoice_no != '' AND invoice_no = $2)
     ORDER BY id ASC`,
    [saleId, sale.invoice_no]
  );

  // 3. Return stock to products table (increase stock for each sale item, resolving synced NULL IDs)
  for (const item of saleItems) {
    try {
      const resolvedPid = await resolveProductIdForItem(db, item);
      if (resolvedPid) {
        await db.execute(
          "UPDATE products SET stock = stock + $1 WHERE id = $2",
          [item.quantity, resolvedPid]
        );
      }
    } catch (err) {
      console.error(`Failed to revert stock for ${item.product_name}:`, err);
    }
  }

  // Notify active views (Inventory, Billing, Sales) that product stocks and sales have updated
  notifyDbUpdated("products");

  // 4. Revert marketing sales if marketing person assigned
  if (sale.marketing_person_id) {
    try {
      await db.execute(
        "UPDATE marketing SET sales = MAX(0, sales - $1) WHERE id = $2",
        [sale.grand_total, sale.marketing_person_id]
      );
    } catch (mktErr) {
      console.error("Failed to revert marketing sales on delete:", mktErr);
    }
  }

  // 5. Revert customer dues & resolve linked customer ID
  const phone = (sale.customer_phone || "").trim();
  const name = (sale.customer_name || "").trim();
  let customerId: number | null = sale.customer_id || null;
  let saleDueAmount = 0;

  if (customerId || phone || (name && name.toLowerCase() !== "walk-in customer")) {
    try {
      if (customerId && customerId > 0) {
        const rows = await db.select<{ id: number }[]>(
          "SELECT id FROM customers WHERE id = $1 LIMIT 1",
          [customerId]
        );
        if (rows.length === 0) customerId = null;
      }
      if (!customerId && phone) {
        const rows = await db.select<{ id: number }[]>(
          "SELECT id FROM customers WHERE TRIM(phone) = $1 ORDER BY loyalty_points DESC, id ASC LIMIT 1",
          [phone]
        );
        if (rows.length > 0) {
          customerId = rows[0].id;
        }
      }
      if (!customerId && name && name.toLowerCase() !== "walk-in customer") {
        const rows = await db.select<{ id: number }[]>(
          "SELECT id FROM customers WHERE LOWER(TRIM(name)) = LOWER($1) ORDER BY loyalty_points DESC, id ASC LIMIT 1",
          [name]
        );
        if (rows.length > 0) {
          customerId = rows[0].id;
        }
      }

      if (customerId) {
        if (sale.due_amount !== undefined && sale.due_amount > 0) {
          saleDueAmount = sale.due_amount;
        } else if (sale.payment_mode) {
          const match = sale.payment_mode.match(/Due:\s*₹?\s*([\d.]+)/i);
          if (match && match[1]) {
            saleDueAmount = parseFloat(match[1]) || 0;
          } else if (
            sale.payment_mode.toLowerCase() === "due" ||
            sale.payment_mode.toLowerCase() === "credit"
          ) {
            saleDueAmount = sale.grand_total;
          }
        }

        if (saleDueAmount > 0) {
          await db.execute(
            "UPDATE customers SET dues = MAX(0, dues - $1) WHERE id = $2",
            [saleDueAmount, customerId]
          );
        }
      }
    } catch (custErr) {
      console.error("Failed to revert customer dues on sale delete:", custErr);
    }
  }

  // 6. Delete sale items and sale records from database (identified globally by invoice_no)
  await db.execute("DELETE FROM sale_items WHERE invoice_no = $1", [sale.invoice_no]);
  await db.execute("DELETE FROM sales WHERE invoice_no = $1", [sale.invoice_no]);

  // 7. Deduct loyalty points earned from this returned/deleted sale and sync to cloud
  if (customerId) {
    try {
      const pointsToDeduct = calculateLoyaltyPoints(sale.grand_total);
      if (pointsToDeduct > 0) {
        await db.execute(
          "UPDATE customers SET loyalty_points = MAX(0, loyalty_points - $1) WHERE id = $2",
          [pointsToDeduct, customerId]
        );
      }
      const updatedCustomer = await fetchCustomerById(customerId);
      if (updatedCustomer) {
        try {
          const custUuid = toDeterministicUuid(2, updatedCustomer.id);
          await syncCustomerUpsertCloud(custUuid, {
            name: updatedCustomer.name,
            phone: updatedCustomer.phone,
            address: updatedCustomer.address,
            loyalty_points: updatedCustomer.loyalty_points,
            dues: updatedCustomer.dues,
          });
          if (saleDueAmount > 0) {
            await syncCustomerDuesCloud(custUuid, updatedCustomer.dues);
          }
        } catch (cloudCustErr) {
          console.warn("[BillingService] Cloud customer points sync failed:", cloudCustErr);
        }
      }
    } catch (ptsErr) {
      console.error("Failed to deduct loyalty points on sale delete:", ptsErr);
    }
  }

  // 8. Queue and propagate soft-delete to Supabase sales_cloud
  try {
    await db.execute(
      "INSERT INTO pending_deletions (entity_type, record_uuid, payload) VALUES ($1, $2, $3);",
      ["sales", sale.invoice_no, JSON.stringify({ invoice_no: sale.invoice_no, sale_id: sale.id })]
    );
    const cloudRes = await deleteSaleCloud(sale.invoice_no, sale.id);
    if (cloudRes.ok) {
      await db.execute(
        "DELETE FROM pending_deletions WHERE record_uuid = $1 AND entity_type = 'sales';",
        [sale.invoice_no]
      );
    }
  } catch (cloudErr) {
    console.warn("[BillingService] Cloud sale deletion queued offline:", cloudErr);
    triggerV3Sync();
  }

  notifyDbUpdated("all");
}