/**
 * Calculate GST amounts
 */
export function calculateGst(amount: number, gstRate: number) {
  const tax = (amount * gstRate) / (100 + gstRate);
  const taxable = amount - tax;
  return {
    taxable,
    cgst: tax / 2,
    sgst: tax / 2,
    totalTax: tax,
  };
}
