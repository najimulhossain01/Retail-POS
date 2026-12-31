import { invoke } from '@tauri-apps/api/core';
import { Product, ShelfLifeAlert } from '../types/product';

/**
 * Check if the application is running inside a Tauri desktop environment
 */
export function isTauriEnvironment(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Fetch local product by barcode/SKU from SQLite mirror via Tauri IPC
 */
export async function getLocalProductBySku(sku: string): Promise<Product> {
  if (isTauriEnvironment()) {
    try {
      const res = await invoke<any>('get_local_product_by_sku', { sku });
      return {
        id: res.id,
        sku: res.sku,
        name: res.name,
        category: res.category,
        is_perishable: res.is_perishable,
        price: 50.0,
        cost: 35.0,
        stock: 10,
        minStock: 5,
      };
    } catch (err) {
      console.warn(`[Tauri IPC] Product with SKU "${sku}" not found in local DB:`, err);
      throw err;
    }
  }

  // Browser fallback demo response
  return {
    id: `prod-${sku}`,
    sku,
    name: `Product (${sku})`,
    category: 'General',
    price: 99.0,
    cost: 75.0,
    stock: 25,
    minStock: 5,
  };
}

/**
 * Query shelf-life alerts from local SQLite mirror
 */
export async function getShelfLifeAlerts(thresholdDays: number = 7): Promise<ShelfLifeAlert[]> {
  if (isTauriEnvironment()) {
    try {
      return await invoke<ShelfLifeAlert[]>('get_shelf_life_alerts', { thresholdDays });
    } catch (err) {
      console.error('[Tauri IPC] Failed to fetch shelf life alerts:', err);
      return [];
    }
  }

  // Mock alerts for browser environment
  return [
    {
      batchId: 'b-demo-1',
      productName: 'Fresh Dairy Paneer (200g)',
      sku: '8901234567890',
      expiryDate: '2026-10-25',
      daysRemaining: 2,
      currentStock: 14,
    },
    {
      batchId: 'b-demo-2',
      productName: 'Whole Milk Pouch (500ml)',
      sku: '8909876543210',
      expiryDate: '2026-10-26',
      daysRemaining: 3,
      currentStock: 28,
    },
  ];
}
