/**
 * Format currency in Indian Rupees format (₹)
 */
export function formatCurrency(amount: number): string {
  return `₹${(Number(amount) || 0).toFixed(2)}`;
}

/**
 * Format date string
 */
export function formatDate(dateStr: string): string {
  if (!dateStr) return "";
  try {
    return new Date(dateStr).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return dateStr;
  }
}
