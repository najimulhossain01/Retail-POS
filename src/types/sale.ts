import { CartItem, PaymentMode } from './cart';

export interface SaleRecord {
  id: string;
  invoiceNo: string;
  customerName: string;
  customerPhone?: string;
  itemCount: number;
  total: number;
  paymentMode: 'Cash' | 'UPI' | 'Card' | 'Credit';
  date: string;
  subtotal?: number;
  discount?: number;
  gst?: number;
  items?: CartItem[];
  cashierId?: string;
  cashierName?: string;
}

export interface ReceiptData {
  invoiceNo: string;
  date: string;
  customerName: string;
  customerPhone?: string;
  paymentMode: PaymentMode | string;
  items: CartItem[];
  subtotal: number;
  discount: number;
  gst: number;
  total: number;
  cashierName?: string;
  storeName?: string;
  storeAddress?: string;
  storePhone?: string;
  storeGstin?: string;
}
