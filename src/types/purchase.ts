export interface PurchaseItem {
  id?: number | string;
  purchase_id?: number | string;
  product_id?: number | null;
  product_name: string;
  barcode?: string;
  batch_no?: string;
  hsn_code?: string;
  category?: string;
  purchase_price: number;
  mrp?: number;
  selling_price: number;
  gst_rate?: number;
  quantity: number;
  subtotal: number;

  // Legacy compatibility aliases
  sku?: string;
  name?: string;
  productId?: string;
  unitCost?: number;
  totalCost?: number;
  expiryDate?: string;
  batchNumber?: string;
}

export interface PurchaseOrder {
  id: number | string;
  supplier_name: string;
  invoice_no: string;
  purchase_date: string;
  gst_no?: string;
  contact_no?: string;
  total_amount: number;
  item_count: number;
  status: 'Received' | 'Pending' | 'Cancelled';
  notes?: string;
  created_at?: string;
  items?: PurchaseItem[];

  // Legacy compatibility aliases
  poNumber?: string;
  supplier?: string;
  supplierPhone?: string;
  supplierGstin?: string;
  date?: string;
  itemCount?: number;
  totalCost?: number;
}

export interface Supplier {
  id?: number | string;
  name: string;
  company_name?: string;
  gst_no?: string;
  contact_no?: string;
  email?: string;
  address?: string;
  created_at?: string;
  totalPurchased?: number;
}

export interface PurchaseItemInput {
  product_id?: number | null;
  product_name: string;
  barcode?: string;
  batch_no?: string;
  hsn_code?: string;
  category?: string;
  purchase_price: number;
  mrp?: number;
  selling_price: number;
  gst_rate?: number;
  quantity: number;
  subtotal: number;
}

export interface CreatePurchaseInput {
  supplier_name: string;
  invoice_no?: string;
  purchase_date: string;
  gst_no?: string;
  contact_no?: string;
  status?: 'Received' | 'Pending';
  notes?: string;
  items: PurchaseItemInput[];
}

