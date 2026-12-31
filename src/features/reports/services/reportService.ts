import { getDb } from '../../../services/database';
import { getActiveOrFirstStore } from '../../stores/services/storeService';
import { GST_SLABS } from '../../../constants/tax';
import { calculateGst } from '../../../utils/calculations';
import { parseSaleDate, formatTo12Hour } from '../../../utils/dateUtils';
import { exportToCSV, exportToJSON } from '../../../utils/exportUtils';
import {
  GstPeriodFilter,
  GstReportSummary,
  GstRow,
  HsnSummaryRow,
  InvoiceGstLineItem,
  InvoiceGstRow,
  PurchaseItcRow,
} from '../../../types/reports';

interface DbProduct {
  id: number;
  name: string;
  barcode?: string | null;
  hsn_code?: string | null;
  gst_rate?: number | null;
}

interface DbSale {
  id: number;
  invoice_no: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  grand_total: number;
  tax_amount?: number | null;
  payment_mode?: string | null;
  created_at?: string | null;
}

interface DbSaleItem {
  id: number;
  sale_id: number;
  invoice_no?: string | null;
  product_id?: number | null;
  product_name: string;
  barcode?: string | null;
  price: number;
  quantity: number;
  total_price: number;
}

interface DbPurchase {
  id: number;
  supplier_name: string;
  invoice_no: string;
  purchase_date: string;
  gst_no?: string | null;
  total_amount: number;
  item_count: number;
  status?: string | null;
  created_at?: string | null;
}

interface DbPurchaseItem {
  id: number;
  purchase_id: number;
  product_id?: number | null;
  product_name: string;
  barcode?: string | null;
  gst_rate?: number | null;
  quantity: number;
  subtotal: number;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function getCurrentYearMonth(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export interface QuarterOption {
  value: string; // e.g. "2026-10_2026-12"
  label: string; // e.g. "Q3 FY 2026-27 (Oct – Dec 2026)"
}

/**
 * Generates recent Indian Financial Year (Apr–Mar) quarter options centered around today.
 */
export function getIndianFyQuarterOptions(): QuarterOption[] {
  const now = new Date();
  const curYear = now.getFullYear();
  const curMonth = now.getMonth() + 1;
  // Indian FY starts in April (month 4)
  const currentFyStart = curMonth >= 4 ? curYear : curYear - 1;

  const options: QuarterOption[] = [];
  for (let fyStart = currentFyStart; fyStart >= currentFyStart - 2; fyStart--) {
    const fyEndShort = String((fyStart + 1) % 100).padStart(2, '0');
    const fyLabel = `FY ${fyStart}-${fyEndShort}`;
    options.push(
      { value: `${fyStart}-04_${fyStart}-06`, label: `Q1 ${fyLabel} (Apr – Jun ${fyStart})` },
      { value: `${fyStart}-07_${fyStart}-09`, label: `Q2 ${fyLabel} (Jul – Sep ${fyStart})` },
      { value: `${fyStart}-10_${fyStart}-12`, label: `Q3 ${fyLabel} (Oct – Dec ${fyStart})` },
      { value: `${fyStart + 1}-01_${fyStart + 1}-03`, label: `Q4 ${fyLabel} (Jan – Mar ${fyStart + 1})` }
    );
  }
  return options;
}

export function getCurrentFyQuarterValue(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  if (m >= 4 && m <= 6) return `${y}-04_${y}-06`;
  if (m >= 7 && m <= 9) return `${y}-07_${y}-09`;
  if (m >= 10 && m <= 12) return `${y}-10_${y}-12`;
  return `${y}-01_${y}-03`;
}

function parseYmdBoundary(ymd: string, endOfDay: boolean): Date | null {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => isNaN(n))) return null;
  const [y, m, d] = parts;
  return endOfDay
    ? new Date(y, m - 1, d, 23, 59, 59, 999)
    : new Date(y, m - 1, d, 0, 0, 0, 0);
}

function resolvePeriodRange(filter: GstPeriodFilter): {
  start: Date | null;
  end: Date | null;
  periodId: string;
  periodLabel: string;
  filingPeriodCode: string;
} {
  if (filter.mode === 'all') {
    const now = new Date();
    const fp = `${String(now.getMonth() + 1).padStart(2, '0')}${now.getFullYear()}`;
    return {
      start: null,
      end: null,
      periodId: 'ALL_TIME',
      periodLabel: 'All Recorded Transactions',
      filingPeriodCode: fp,
    };
  }

  if (filter.mode === 'custom') {
    const start = filter.startDate ? parseYmdBoundary(filter.startDate, false) : null;
    const end = filter.endDate ? parseYmdBoundary(filter.endDate, true) : null;
    const refDate = end || start || new Date();
    const fp = `${String(refDate.getMonth() + 1).padStart(2, '0')}${refDate.getFullYear()}`;
    const label = `${filter.startDate || 'Start'} to ${filter.endDate || 'Present'}`;
    return {
      start,
      end,
      periodId: `${filter.startDate || 'start'}_to_${filter.endDate || 'end'}`,
      periodLabel: label,
      filingPeriodCode: fp,
    };
  }

  if (filter.mode === 'quarter') {
    const qVal = filter.quarter || getCurrentFyQuarterValue();
    const [startYm, endYm] = qVal.split('_');
    const [sy, sm] = (startYm || '').split('-').map(Number);
    const [ey, em] = (endYm || '').split('-').map(Number);

    if (sy && sm && ey && em) {
      const start = new Date(sy, sm - 1, 1, 0, 0, 0, 0);
      const end = new Date(ey, em, 0, 23, 59, 59, 999);
      const matched = getIndianFyQuarterOptions().find((q) => q.value === qVal);
      const fp = `${String(em).padStart(2, '0')}${ey}`;
      return {
        start,
        end,
        periodId: qVal,
        periodLabel: matched ? matched.label : `${startYm} to ${endYm}`,
        filingPeriodCode: fp,
      };
    }
  }

  // Default: 'month'
  const ym = filter.month || getCurrentYearMonth();
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr) || new Date().getFullYear();
  const m = Number(mStr) || new Date().getMonth() + 1;
  const start = new Date(y, m - 1, 1, 0, 0, 0, 0);
  const end = new Date(y, m, 0, 23, 59, 59, 999);
  const monthLabel = start.toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
  });
  const fp = `${String(m).padStart(2, '0')}${y}`;

  return {
    start,
    end,
    periodId: ym,
    periodLabel: monthLabel,
    filingPeriodCode: fp,
  };
}

function createProductResolver(products: DbProduct[]) {
  const byId = new Map<number, DbProduct>();
  const byBarcode = new Map<string, DbProduct>();
  const byName = new Map<string, DbProduct>();

  for (const p of products) {
    if (p.id !== undefined && p.id !== null) byId.set(Number(p.id), p);
    if (p.barcode && p.barcode.trim()) byBarcode.set(p.barcode.trim().toLowerCase(), p);
    if (p.name && p.name.trim()) byName.set(p.name.trim().toLowerCase(), p);
  }

  return function resolve(
    productId?: number | null,
    barcode?: string | null,
    productName?: string | null
  ): DbProduct | null {
    if (productId && byId.has(Number(productId))) {
      return byId.get(Number(productId))!;
    }
    const cleanBarcode = (barcode || '').trim().toLowerCase();
    if (cleanBarcode && byBarcode.has(cleanBarcode)) {
      return byBarcode.get(cleanBarcode)!;
    }
    const cleanName = (productName || '').trim().toLowerCase();
    if (cleanName && byName.has(cleanName)) {
      return byName.get(cleanName)!;
    }
    return null;
  };
}

function parsePurchaseDate(dateStr?: string | null, createdAt?: string | null): Date | null {
  if (dateStr && /^\d{4}-\d{2}-\d{2}/.test(dateStr.trim())) {
    const d = parseYmdBoundary(dateStr.trim().slice(0, 10), false);
    if (d) {
      d.setHours(12, 0, 0, 0); // Mid-day avoids boundary drift
      return d;
    }
  }
  return parseSaleDate(createdAt || dateStr);
}

function isInRange(date: Date | null, start: Date | null, end: Date | null): boolean {
  if (!start && !end) return true;
  if (!date || isNaN(date.getTime())) return false;
  if (start && date < start) return false;
  if (end && date > end) return false;
  return true;
}

function getRateDisplayLabel(rate: number): string {
  const slab = GST_SLABS.find((s) => s.rate === rate);
  if (slab) {
    const shortDesc = slab.description.split('(')[0].trim();
    return `${slab.rate}% (${shortDesc})`;
  }
  return `${rate}% GST Slab`;
}

/**
 * Generates an accurate real-time GST Report from local SQLite tables
 * (`sales`, `sale_items`, `products`, `purchases`, `purchase_items`, `stores`).
 */
export async function fetchGstReport(
  filterOrMonth: GstPeriodFilter | string = { mode: 'month', month: getCurrentYearMonth() }
): Promise<GstReportSummary> {
  const filter: GstPeriodFilter =
    typeof filterOrMonth === 'string'
      ? { mode: 'month', month: filterOrMonth }
      : filterOrMonth;

  const { start, end, periodId, periodLabel, filingPeriodCode } = resolvePeriodRange(filter);

  const db = await getDb();
  const [store, products, sales, saleItems, purchases, purchaseItems] = await Promise.all([
    getActiveOrFirstStore().catch(() => null),
    db.select<DbProduct[]>('SELECT id, name, barcode, hsn_code, gst_rate FROM products;'),
    db.select<DbSale[]>(
      'SELECT id, invoice_no, customer_name, customer_phone, grand_total, tax_amount, payment_mode, created_at FROM sales ORDER BY id DESC;'
    ),
    db.select<DbSaleItem[]>(
      'SELECT id, sale_id, invoice_no, product_id, product_name, barcode, price, quantity, total_price FROM sale_items ORDER BY id ASC;'
    ),
    db.select<DbPurchase[]>(
      'SELECT id, supplier_name, invoice_no, purchase_date, gst_no, total_amount, item_count, status, created_at FROM purchases ORDER BY id DESC;'
    ),
    db.select<DbPurchaseItem[]>(
      'SELECT id, purchase_id, product_id, product_name, barcode, gst_rate, quantity, subtotal FROM purchase_items ORDER BY id ASC;'
    ),
  ]);

  const resolveProduct = createProductResolver(products);

  // Index sale items by invoice_no (primary) and fallback by sale_id
  const itemsByInvoice = new Map<string, DbSaleItem[]>();
  const itemsBySaleId = new Map<number, DbSaleItem[]>();
  for (const it of saleItems) {
    if (it.invoice_no && it.invoice_no.trim()) {
      const key = it.invoice_no.trim();
      if (!itemsByInvoice.has(key)) itemsByInvoice.set(key, []);
      itemsByInvoice.get(key)!.push(it);
    } else if (it.sale_id) {
      if (!itemsBySaleId.has(it.sale_id)) itemsBySaleId.set(it.sale_id, []);
      itemsBySaleId.get(it.sale_id)!.push(it);
    }
  }

  // Pre-seed standard GST slabs so report always renders complete tier rows
  const rateBuckets = new Map<number, GstRow>();
  for (const slab of GST_SLABS) {
    rateBuckets.set(slab.rate, {
      rateValue: slab.rate,
      rate: getRateDisplayLabel(slab.rate),
      itemCount: 0,
      grossAmount: 0,
      taxableValue: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
      totalTax: 0,
    });
  }

  const hsnMap = new Map<string, HsnSummaryRow>();
  const invoiceRows: InvoiceGstRow[] = [];

  let totalGrossSales = 0;
  let totalTaxableValue = 0;
  let totalCgst = 0;
  let totalSgst = 0;
  let totalTaxLiability = 0;
  let validInvoiceCount = 0;

  for (const sale of sales) {
    const grossTotal = Number(sale.grand_total) || 0;
    // Skip zeroed/voided invoices
    if (grossTotal <= 0) continue;

    const saleDate = parseSaleDate(sale.created_at, sale.invoice_no);
    if (!isInRange(saleDate, start, end)) continue;

    validInvoiceCount++;
    const linkedItems =
      (sale.invoice_no && itemsByInvoice.get(sale.invoice_no.trim())) ||
      itemsBySaleId.get(sale.id) ||
      [];

    let invTaxable = 0;
    let invCgst = 0;
    let invSgst = 0;
    let invTax = 0;
    let invUnits = 0;
    let invAdjusted = false;
    const invRateSet = new Set<number>();
    const invHsnSet = new Set<string>();
    const invLineItems: InvoiceGstLineItem[] = [];

    if (linkedItems.length > 0) {
      const rawLineSum = linkedItems.reduce(
        (sum, li) => sum + (Number(li.total_price) || (Number(li.price) || 0) * (Number(li.quantity) || 0)),
        0
      );
      // Scale proportionally if invoice grand_total differs (e.g. post-billing edit or discount)
      const scale =
        rawLineSum > 0 && Math.abs(rawLineSum - grossTotal) > 0.05
          ? grossTotal / rawLineSum
          : 1;
      invAdjusted = scale !== 1;

      for (const item of linkedItems) {
        const qty = Number(item.quantity) || 0;
        const rawTotal =
          Number(item.total_price) || (Number(item.price) || 0) * qty;
        const lineGross = rawTotal * scale;
        const matchedProd = resolveProduct(
          item.product_id,
          item.barcode,
          item.product_name
        );

        const rate = Number(matchedProd?.gst_rate) || 0;
        const hsn = (matchedProd?.hsn_code || '').trim() || 'UNSPECIFIED';

        const gst = calculateGst(lineGross, rate);

        invTaxable += gst.taxable;
        invCgst += gst.cgst;
        invSgst += gst.sgst;
        invTax += gst.totalTax;
        invUnits += qty;
        invRateSet.add(rate);
        invHsnSet.add(hsn);

        invLineItems.push({
          productName: item.product_name || matchedProd?.name || 'Retail Item',
          barcode: (item.barcode || matchedProd?.barcode || '').trim(),
          hsnCode: hsn,
          gstRate: rate,
          quantity: qty,
          unitPrice: round2(qty > 0 ? lineGross / qty : Number(item.price) || 0),
          taxableValue: round2(gst.taxable),
          cgst: round2(gst.cgst),
          sgst: round2(gst.sgst),
          totalTax: round2(gst.totalTax),
          grossTotal: round2(lineGross),
        });

        // Accumulate into Rate Bucket
        if (!rateBuckets.has(rate)) {
          rateBuckets.set(rate, {
            rateValue: rate,
            rate: getRateDisplayLabel(rate),
            itemCount: 0,
            grossAmount: 0,
            taxableValue: 0,
            cgst: 0,
            sgst: 0,
            igst: 0,
            totalTax: 0,
          });
        }
        const bucket = rateBuckets.get(rate)!;
        bucket.itemCount += qty;
        bucket.grossAmount += lineGross;
        bucket.taxableValue += gst.taxable;
        bucket.cgst += gst.cgst;
        bucket.sgst += gst.sgst;
        bucket.totalTax += gst.totalTax;

        // Accumulate into HSN Summary (Table 12 grouped by HSN + Rate)
        const hsnKey = `${hsn}::${rate}`;
        if (!hsnMap.has(hsnKey)) {
          hsnMap.set(hsnKey, {
            hsnCode: hsn,
            description: matchedProd?.name || item.product_name || 'Retail Item',
            uqc: 'PCS-PIECES',
            gstRate: rate,
            totalQuantity: 0,
            totalValue: 0,
            taxableValue: 0,
            cgst: 0,
            sgst: 0,
            igst: 0,
            totalTax: 0,
          });
        }
        const hsnEntry = hsnMap.get(hsnKey)!;
        if (!hsnEntry.description.includes(item.product_name) && item.product_name) {
          // Keep clean concise description if multiple items share an HSN code
          if (hsnEntry.description.length < 40 && !hsnEntry.description.includes('etc.')) {
            hsnEntry.description = `${hsnEntry.description}, ${item.product_name}`;
          }
        }
        hsnEntry.totalQuantity += qty;
        hsnEntry.totalValue += lineGross;
        hsnEntry.taxableValue += gst.taxable;
        hsnEntry.cgst += gst.cgst;
        hsnEntry.sgst += gst.sgst;
        hsnEntry.totalTax += gst.totalTax;
      }
    } else {
      // Fallback when an invoice exists without child sale_items rows
      const recordedTax = Math.max(0, Number(sale.tax_amount) || 0);
      const fallbackTaxable = Math.max(0, grossTotal - recordedTax);
      const impliedRate =
        recordedTax > 0 && fallbackTaxable > 0
          ? Math.round((recordedTax / fallbackTaxable) * 100)
          : 0;

      invTaxable = fallbackTaxable;
      invTax = recordedTax;
      invCgst = recordedTax / 2;
      invSgst = recordedTax / 2;
      invRateSet.add(impliedRate);
      invHsnSet.add('UNSPECIFIED');

      invLineItems.push({
        productName: 'Invoice Summary (No Line Items)',
        barcode: '',
        hsnCode: 'UNSPECIFIED',
        gstRate: impliedRate,
        quantity: 1,
        unitPrice: round2(grossTotal),
        taxableValue: round2(invTaxable),
        cgst: round2(invCgst),
        sgst: round2(invSgst),
        totalTax: round2(invTax),
        grossTotal: round2(grossTotal),
      });

      if (!rateBuckets.has(impliedRate)) {
        rateBuckets.set(impliedRate, {
          rateValue: impliedRate,
          rate: getRateDisplayLabel(impliedRate),
          itemCount: 0,
          grossAmount: 0,
          taxableValue: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          totalTax: 0,
        });
      }
      const bucket = rateBuckets.get(impliedRate)!;
      bucket.grossAmount += grossTotal;
      bucket.taxableValue += invTaxable;
      bucket.cgst += invCgst;
      bucket.sgst += invSgst;
      bucket.totalTax += invTax;
    }

    totalGrossSales += grossTotal;
    totalTaxableValue += invTaxable;
    totalCgst += invCgst;
    totalSgst += invSgst;
    totalTaxLiability += invTax;

    invoiceRows.push({
      saleId: sale.id,
      invoiceNo: sale.invoice_no,
      dateStr: formatTo12Hour(sale.created_at, sale.invoice_no),
      customerName: sale.customer_name || 'Walk-in Customer',
      customerPhone: sale.customer_phone || '',
      itemCount: invUnits,
      grossTotal: round2(grossTotal),
      taxableValue: round2(invTaxable),
      cgst: round2(invCgst),
      sgst: round2(invSgst),
      totalTax: round2(invTax),
      paymentMode: sale.payment_mode || 'Cash',
      gstRates: Array.from(invRateSet).sort((a, b) => a - b),
      hsnCodes: Array.from(invHsnSet),
      hasAdjustedTotal: invAdjusted,
      lineItems: invLineItems,
    });
  }

  // Purchase Input Tax Credit (ITC) aggregation for GSTR-3B
  const itemsByPurchaseId = new Map<number, DbPurchaseItem[]>();
  for (const pi of purchaseItems) {
    if (!itemsByPurchaseId.has(pi.purchase_id)) {
      itemsByPurchaseId.set(pi.purchase_id, []);
    }
    itemsByPurchaseId.get(pi.purchase_id)!.push(pi);
  }

  const purchaseItc: PurchaseItcRow[] = [];
  let totalItcTaxable = 0;
  let totalItcCgst = 0;
  let totalItcSgst = 0;
  let totalItcAvailable = 0;

  for (const pur of purchases) {
    const status = pur.status || 'Received';
    if (status === 'Pending' || status === 'Cancelled') continue;

    const pDate = parsePurchaseDate(pur.purchase_date, pur.created_at);
    if (!isInRange(pDate, start, end)) continue;

    const pItems = itemsByPurchaseId.get(pur.id) || [];
    let pTaxable = 0;
    let pCgst = 0;
    let pSgst = 0;
    let pTax = 0;
    let pUnits = 0;
    let pTotalAmt = 0;

    if (pItems.length > 0) {
      for (const pi of pItems) {
        const sub = Number(pi.subtotal) || 0;
        let rate = pi.gst_rate !== null && pi.gst_rate !== undefined ? Number(pi.gst_rate) : NaN;
        if (isNaN(rate)) {
          const matchedProd = resolveProduct(pi.product_id, pi.barcode, pi.product_name);
          rate = Number(matchedProd?.gst_rate) || 0;
        }
        const gst = calculateGst(sub, rate);
        pTaxable += gst.taxable;
        pCgst += gst.cgst;
        pSgst += gst.sgst;
        pTax += gst.totalTax;
        pUnits += Number(pi.quantity) || 0;
        pTotalAmt += sub;
      }
    } else {
      pTaxable = Number(pur.total_amount) || 0;
      pTotalAmt = pTaxable;
      pUnits = Number(pur.item_count) || 0;
    }

    const displayTotal = Number(pur.total_amount) > 0 ? Number(pur.total_amount) : pTotalAmt;
    totalItcTaxable += pTaxable;
    totalItcCgst += pCgst;
    totalItcSgst += pSgst;
    totalItcAvailable += pTax;

    purchaseItc.push({
      purchaseId: pur.id,
      invoiceNo: pur.invoice_no || `PO-${pur.id}`,
      supplierName: pur.supplier_name || 'Vendor',
      supplierGstin: pur.gst_no || '',
      purchaseDate: pur.purchase_date || '',
      status,
      itemCount: pUnits,
      taxableValue: round2(pTaxable),
      cgst: round2(pCgst),
      sgst: round2(pSgst),
      totalItc: round2(pTax),
      totalAmount: round2(displayTotal),
    });
  }

  const breakdown: GstRow[] = Array.from(rateBuckets.values())
    .sort((a, b) => a.rateValue - b.rateValue)
    .map((r) => ({
      ...r,
      grossAmount: round2(r.grossAmount),
      taxableValue: round2(r.taxableValue),
      cgst: round2(r.cgst),
      sgst: round2(r.sgst),
      igst: round2(r.igst),
      totalTax: round2(r.totalTax),
    }));

  const hsnSummary: HsnSummaryRow[] = Array.from(hsnMap.values())
    .sort((a, b) => b.totalValue - a.totalValue)
    .map((h) => ({
      ...h,
      totalValue: round2(h.totalValue),
      taxableValue: round2(h.taxableValue),
      cgst: round2(h.cgst),
      sgst: round2(h.sgst),
      igst: round2(h.igst),
      totalTax: round2(h.totalTax),
    }));

  return {
    periodMonth: periodId,
    periodLabel,
    filingPeriodCode,
    storeName: store?.name || 'Retail Store',
    storeGstin: (store?.gstin || '').trim(),
    invoiceCount: validInvoiceCount,
    purchaseBillCount: purchaseItc.length,
    totalGrossSales: round2(totalGrossSales),
    totalTaxableValue: round2(totalTaxableValue),
    totalCgst: round2(totalCgst),
    totalSgst: round2(totalSgst),
    totalIgst: 0,
    totalTaxLiability: round2(totalTaxLiability),
    totalItcTaxable: round2(totalItcTaxable),
    totalItcCgst: round2(totalItcCgst),
    totalItcSgst: round2(totalItcSgst),
    totalItcAvailable: round2(totalItcAvailable),
    netTaxPayable: round2(totalTaxLiability - totalItcAvailable),
    breakdown,
    hsnSummary,
    invoices: invoiceRows,
    purchaseItc,
  };
}

/**
 * Generates an official GSTR-1 JSON payload structured per GSTN portal schema
 * (B2CS rate-wise summary + Table 12 HSN summary).
 */
export function buildGstr1JsonPayload(summary: GstReportSummary) {
  const gstin = summary.storeGstin || 'UNREGISTERED';
  const stateCodeMatch = gstin.match(/^(\d{2})/);
  const pos = stateCodeMatch ? stateCodeMatch[1] : '19';

  const b2cs = summary.breakdown
    .filter((r) => r.grossAmount > 0)
    .map((r) => ({
      sply_ty: 'INTRA',
      rt: r.rateValue,
      typ: 'OE',
      pos,
      txval: r.taxableValue,
      camt: r.cgst,
      samt: r.sgst,
      csamt: 0,
    }));

  const hsnData = summary.hsnSummary.map((h, idx) => ({
    num: idx + 1,
    hsn_sc: h.hsnCode === 'UNSPECIFIED' ? '' : h.hsnCode,
    desc: h.description.slice(0, 30),
    uqc: 'PCS',
    qty: h.totalQuantity,
    rt: h.gstRate,
    val: h.totalValue,
    txval: h.taxableValue,
    iamt: h.igst,
    camt: h.cgst,
    samt: h.sgst,
    csamt: 0,
  }));

  return {
    gstin,
    fp: summary.filingPeriodCode,
    gt: summary.totalGrossSales,
    cur_gt: summary.totalGrossSales,
    b2cs,
    hsn: {
      data: hsnData,
    },
  };
}

export function exportGstr1Json(summary: GstReportSummary): void {
  const payload = buildGstr1JsonPayload(summary);
  exportToJSON(payload, `GSTR1_${summary.storeGstin || 'STORE'}_${summary.periodMonth}`);
}

export function exportGstBreakdownCsv(summary: GstReportSummary): void {
  const rows = summary.breakdown.map((r) => ({
    Period: summary.periodLabel,
    'GST Slab': r.rate,
    'Rate (%)': r.rateValue,
    'Units Sold': r.itemCount,
    'Gross Sales (INR)': r.grossAmount.toFixed(2),
    'Taxable Value (INR)': r.taxableValue.toFixed(2),
    'CGST (INR)': r.cgst.toFixed(2),
    'SGST (INR)': r.sgst.toFixed(2),
    'Total Output GST (INR)': r.totalTax.toFixed(2),
  }));
  exportToCSV(rows, `GST_Slab_Summary_${summary.periodMonth}`);
}

export function exportHsnSummaryCsv(summary: GstReportSummary): void {
  const rows = summary.hsnSummary.map((h) => ({
    Period: summary.periodLabel,
    'HSN Code': h.hsnCode,
    Description: h.description,
    UQC: h.uqc,
    'Total Qty': h.totalQuantity,
    'GST Rate (%)': h.gstRate,
    'Total Value (INR)': h.totalValue.toFixed(2),
    'Taxable Value (INR)': h.taxableValue.toFixed(2),
    'CGST (INR)': h.cgst.toFixed(2),
    'SGST (INR)': h.sgst.toFixed(2),
    'Total Tax (INR)': h.totalTax.toFixed(2),
  }));
  exportToCSV(rows, `GSTR1_HSN_Summary_${summary.periodMonth}`);
}

export function exportInvoicesGstCsv(
  summary: GstReportSummary,
  invoicesOverride?: InvoiceGstRow[]
): void {
  const rows = (invoicesOverride || summary.invoices).map((inv) => ({
    'Invoice No': inv.invoiceNo,
    Date: inv.dateStr,
    Customer: inv.customerName,
    Phone: inv.customerPhone,
    Units: inv.itemCount,
    'Taxable Value (INR)': inv.taxableValue.toFixed(2),
    'CGST (INR)': inv.cgst.toFixed(2),
    'SGST (INR)': inv.sgst.toFixed(2),
    'Total GST (INR)': inv.totalTax.toFixed(2),
    'Gross Total (INR)': inv.grossTotal.toFixed(2),
    'Payment Mode': inv.paymentMode,
  }));
  exportToCSV(rows, `GST_Invoice_Register_${summary.periodMonth}`);
}

export function exportPurchaseItcCsv(summary: GstReportSummary): void {
  const rows = summary.purchaseItc.map((p) => ({
    'Vendor Invoice No': p.invoiceNo,
    'Supplier Name': p.supplierName,
    'Supplier GSTIN': p.supplierGstin || 'UNREGISTERED',
    'Purchase Date': p.purchaseDate,
    Units: p.itemCount,
    'Taxable Purchase Value (INR)': p.taxableValue.toFixed(2),
    'Input CGST (INR)': p.cgst.toFixed(2),
    'Input SGST (INR)': p.sgst.toFixed(2),
    'Total Eligible ITC (INR)': p.totalItc.toFixed(2),
    'Invoice Total (INR)': p.totalAmount.toFixed(2),
  }));
  exportToCSV(rows, `GSTR3B_Purchase_ITC_${summary.periodMonth}`);
}

/**
 * Legacy compatibility wrapper
 */
export class ReportService {
  static async getMonthlyGstSummary(month?: string): Promise<GstReportSummary> {
    return fetchGstReport({ mode: 'month', month: month || getCurrentYearMonth() });
  }

  static exportGstReport(summary: GstReportSummary): void {
    exportGstBreakdownCsv(summary);
  }
}

export default ReportService;
