export interface Product {
  id: any;
  barcode?: string;
  name: string;
  batch_no?: string;
  mrp?: number;
  price: number;
  cost_price?: number;
  stock: number;
  hsn_code?: string;
  reorder_threshold?: number;
  gst_rate?: number;
  category?: string;
  created_at?: string;

  // Legacy / alias properties
  sku?: string;
  cost?: number;
  minStock?: number;
  expiryDate?: string;
  is_perishable?: boolean;
  hsnCode?: string;
  gstRate?: number;
  unit?: string;
}

export interface ProductInput {
  barcode?: string;
  name: string;
  batch_no?: string;
  mrp?: number;
  price: number;
  cost_price?: number;
  stock: number;
  hsn_code?: string;
  reorder_threshold?: number;
  gst_rate?: number;
  category?: string;
}

export interface InventoryBatch {
  id: string;
  productId: string;
  storeId: string;
  batchNumber: string;
  expiryDate: string;
  receivedDate: string;
  quantity: number;
}

export interface ShelfLifeAlert {
  batchId: string;
  productName: string;
  sku: string;
  expiryDate: string;
  daysRemaining: number;
  currentStock: number;
}

export interface StockLedgerEntry {
  id: string;
  batchId: string;
  storeId: string;
  quantityDelta: number;
  transactionType: 'sale' | 'purchase' | 'return' | 'adjustment' | 'damage';
  createdAt: string;
  isSynced: boolean;
}
