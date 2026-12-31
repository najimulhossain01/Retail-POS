import { Product } from "../types";

/**
 * Returns a map of Product ID to batch status label ("New Stock" vs "Old Stock").
 * If multiple batches exist for the same item name/barcode, the most recent is "New Stock".
 */
export function getBatchStatusMap(products: Product[]): Map<number, string> {
  const map = new Map<number, string>();
  if (!products || products.length === 0) return map;

  // Group by barcode (if present) or name
  const groups: Record<string, Product[]> = {};
  for (const p of products) {
    const key = (p.barcode && p.barcode.trim()) || p.name.trim().toLowerCase();
    if (!groups[key]) {
      groups[key] = [];
    }
    groups[key].push(p);
  }

  for (const key of Object.keys(groups)) {
    const list = groups[key];
    if (list.length <= 1) {
      if (list[0]?.id) {
        map.set(list[0].id, "New Stock");
      }
      continue;
    }

    // Sort by id descending so the latest created batch is "New Stock"
    const sorted = [...list].sort((a, b) => (b.id || 0) - (a.id || 0));
    sorted.forEach((p, idx) => {
      if (p.id) {
        map.set(p.id, idx === 0 ? "New Stock" : "Old Stock");
      }
    });
  }

  return map;
}
