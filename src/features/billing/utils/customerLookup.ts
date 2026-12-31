import { Customer } from "../../customers/types";

export function normalizePhoneDigits(value?: string | null): string {
  return (value || "").replace(/\D/g, "");
}

/**
 * Finds an existing customer matching an entered phone number by exact trimmed string
 * or exact 10-digit normalized mobile match (e.g. +91 98765-43210 vs 9876543210).
 */
export function findExactCustomerByPhone(
  customers: Customer[],
  phoneInput: string
): Customer | undefined {
  const clean = (phoneInput || "").trim();
  if (!clean) return undefined;

  const exactTextMatch = customers.find((c) => (c.phone || "").trim() === clean);
  if (exactTextMatch) return exactTextMatch;

  const inputDigits = normalizePhoneDigits(clean);
  if (inputDigits.length >= 10) {
    const tail10 = inputDigits.slice(-10);
    return customers.find((c) => {
      const custDigits = normalizePhoneDigits(c.phone);
      return custDigits.length >= 10 && custDigits.slice(-10) === tail10;
    });
  }

  return undefined;
}

/**
 * Resolves the currently matched customer from form inputs.
 * Phone number takes priority when entered so switching phone numbers never mis-matches by name.
 */
export function resolveSelectedCustomer(
  customers: Customer[],
  customerName: string,
  customerPhone: string
): Customer | undefined {
  const cleanPhone = (customerPhone || "").trim();
  if (cleanPhone) {
    return findExactCustomerByPhone(customers, cleanPhone);
  }

  const cleanName = (customerName || "").trim().toLowerCase();
  if (!cleanName || cleanName === "walk-in customer") return undefined;

  return customers.find(
    (c) => (c.name || "").trim().toLowerCase() === cleanName
  );
}

/**
 * Filters and ranks customers when searching by name/phone/address or specifically by phone number.
 */
export function filterCustomersForLookup(
  customers: Customer[],
  query: string,
  mode: "name" | "phone"
): Customer[] {
  const q = (query || "").trim().toLowerCase();
  const qDigits = normalizePhoneDigits(q);
  const tailDigits = qDigits.length > 10 ? qDigits.slice(-10) : "";

  const matchesPhoneDigits = (cDigits: string) =>
    qDigits.length > 0 &&
    (cDigits.includes(qDigits) || (tailDigits.length > 0 && cDigits.includes(tailDigits)));

  if (mode === "phone") {
    const withPhone = customers.filter((c) => (c.phone || "").trim().length > 0);
    if (!q) return withPhone;

    return customers
      .filter((c) => {
        const cPhone = (c.phone || "").toLowerCase();
        const cDigits = normalizePhoneDigits(c.phone);
        const cName = (c.name || "").toLowerCase();
        return (
          cPhone.includes(q) ||
          matchesPhoneDigits(cDigits) ||
          (!qDigits && cName.includes(q))
        );
      })
      .sort((a, b) => {
        const aPhone = (a.phone || "").trim().toLowerCase();
        const bPhone = (b.phone || "").trim().toLowerCase();
        const aDigits = normalizePhoneDigits(a.phone);
        const bDigits = normalizePhoneDigits(b.phone);

        const aPrefix =
          aPhone.startsWith(q) ||
          (qDigits.length > 0 && (aDigits.startsWith(qDigits) || (tailDigits.length > 0 && aDigits.startsWith(tailDigits))))
            ? 0
            : 1;
        const bPrefix =
          bPhone.startsWith(q) ||
          (qDigits.length > 0 && (bDigits.startsWith(qDigits) || (tailDigits.length > 0 && bDigits.startsWith(tailDigits))))
            ? 0
            : 1;
        if (aPrefix !== bPrefix) return aPrefix - bPrefix;

        return a.name.localeCompare(b.name);
      });
  }

  if (!q) return customers;
  return customers.filter((c) => {
    const cName = (c.name || "").toLowerCase();
    const cPhone = (c.phone || "").toLowerCase();
    const cDigits = normalizePhoneDigits(c.phone);
    const cAddr = (c.address || "").toLowerCase();
    return (
      cName.includes(q) ||
      cPhone.includes(q) ||
      matchesPhoneDigits(cDigits) ||
      cAddr.includes(q)
    );
  });
}
