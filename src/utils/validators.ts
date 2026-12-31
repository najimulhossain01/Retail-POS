/**
 * Validate phone number format
 */
export function isValidPhone(phone: string): boolean {
  if (!phone) return false;
  const cleaned = phone.replace(/[\s\-+]/g, "");
  return cleaned.length >= 10;
}
