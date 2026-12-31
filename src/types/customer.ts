export interface Customer {
  id: number;
  uuid?: string;
  name: string;
  phone: string;
  address?: string;
  loyalty_points: number;
  dues: number;
  purchase_item_id?: number | null;
  created_at?: string;
  points?: number;
  visits?: number;
  totalSpent?: number;
  email?: string;
  outstandingBalance?: number;
  gstin?: string;
  createdAt?: string;
}

export interface CustomerInput {
  name: string;
  phone?: string;
  address?: string;
  purchase_item_id?: number | null;
  loyalty_points?: number;
  dues?: number;
}

export interface CustomerStatsData {
  totalCustomers: number;
  totalLoyaltyPoints: number;
}

export interface CustomerLedgerEntry {
  id: string | number;
  customerId: string | number;
  date: string;
  invoiceNo?: string;
  description: string;
  type: 'credit' | 'debit';
  amount: number;
  balanceAfter: number;
}
