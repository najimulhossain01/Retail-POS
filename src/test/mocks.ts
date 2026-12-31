import { Product } from '../types/product';
import { Customer } from '../types/customer';
import { SaleRecord } from '../types/sale';

export const MOCK_PRODUCTS: Product[] = [
  {
    id: 'mock-1',
    sku: '8901234567890',
    name: 'Organic Wheat Flour (5kg)',
    category: 'Grains & Flours',
    price: 245.0,
    cost: 190.0,
    stock: 35,
    minStock: 10,
    expiryDate: '2026-12-15',
    gstRate: 5,
  },
  {
    id: 'mock-2',
    sku: '8909876543210',
    name: 'Refined Sunflower Oil (1L)',
    category: 'Edible Oils',
    price: 135.0,
    cost: 110.0,
    stock: 8,
    minStock: 15,
    expiryDate: '2026-11-20',
    gstRate: 5,
  },
];

export const MOCK_CUSTOMERS: Customer[] = [
  {
    id: 1,
    name: 'Aarav Sharma',
    phone: '+91 98765 43210',
    loyalty_points: 120,
    dues: 0,
    points: 120,
    visits: 8,
    totalSpent: 4500.0,
  },
];

export const MOCK_SALES: SaleRecord[] = [
  {
    id: 'mock-s1',
    invoiceNo: 'INV-001092',
    customerName: 'Aarav Sharma',
    itemCount: 4,
    total: 780.0,
    paymentMode: 'UPI',
    date: '2026-10-22 19:42',
  },
];
