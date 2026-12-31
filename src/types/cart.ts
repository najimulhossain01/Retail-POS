export type PaymentMode = 'cash' | 'upi' | 'card' | 'credit';

export interface CartItem {
  id: string;
  sku: string;
  name: string;
  price: number;
  quantity: number;
  gstRate: number; // in percentage e.g. 5
  discount?: number; // item level discount in ₹
}

export interface CartTotals {
  subtotal: number;
  totalDiscount: number;
  taxableAmount: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalGst: number;
  grandTotal: number;
  roundOff: number;
  itemCount: number;
}
