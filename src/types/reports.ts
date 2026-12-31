export interface GstRow {
  rateValue: number;
  rate: string; // e.g. "0% (Exempt)", "5% (Essential Groceries)"
  itemCount: number;
  grossAmount: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalTax: number;
}

export interface HsnSummaryRow {
  hsnCode: string;
  description: string;
  uqc: string;
  gstRate: number;
  totalQuantity: number;
  totalValue: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalTax: number;
}

export interface InvoiceGstLineItem {
  productName: string;
  barcode: string;
  hsnCode: string;
  gstRate: number;
  quantity: number;
  unitPrice: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  totalTax: number;
  grossTotal: number;
}

export interface InvoiceGstRow {
  saleId: number;
  invoiceNo: string;
  dateStr: string;
  customerName: string;
  customerPhone: string;
  itemCount: number;
  grossTotal: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  totalTax: number;
  paymentMode: string;
  gstRates: number[];
  hsnCodes: string[];
  hasAdjustedTotal?: boolean;
  lineItems: InvoiceGstLineItem[];
}

export interface PurchaseItcRow {
  purchaseId: number | string;
  invoiceNo: string;
  supplierName: string;
  supplierGstin: string;
  purchaseDate: string;
  status: string;
  itemCount: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  totalItc: number;
  totalAmount: number;
}

export type GstPeriodMode = 'month' | 'quarter' | 'custom' | 'all';

export interface GstPeriodFilter {
  mode: GstPeriodMode;
  month?: string; // YYYY-MM
  quarter?: string; // YYYY-Q1 .. YYYY-Q4 (Indian FY)
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
}

export interface GstReportSummary {
  periodMonth: string; // YYYY-MM or period identifier
  periodLabel: string;
  filingPeriodCode: string; // MMYYYY for GSTR-1 fp
  storeName: string;
  storeGstin: string;
  invoiceCount: number;
  purchaseBillCount: number;
  totalGrossSales: number;
  totalTaxableValue: number;
  totalCgst: number;
  totalSgst: number;
  totalIgst: number;
  totalTaxLiability: number;
  totalItcTaxable: number;
  totalItcCgst: number;
  totalItcSgst: number;
  totalItcAvailable: number;
  netTaxPayable: number;
  breakdown: GstRow[];
  hsnSummary: HsnSummaryRow[];
  invoices: InvoiceGstRow[];
  purchaseItc: PurchaseItcRow[];
}

export interface SalesReportFilter {
  startDate: string;
  endDate: string;
  cashierId?: string;
  paymentMode?: string;
}
