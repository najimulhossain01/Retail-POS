import { getDb } from "../../../services/database";
import { Sale } from "../../billing/types";
import { fetchSaleDetails } from "../../billing/services/billingService";
import { formatTo12Hour } from "../../../utils/dateUtils";

export interface SalesLogItem extends Sale {
  item_count: number;
  formatted_date?: string;
}

/**
 * Fetch all sales records from local SQLite with item counts, ordered by newest first.
 */
export async function fetchSalesLog(): Promise<SalesLogItem[]> {
  const db = await getDb();
  const sales = await db.select<SalesLogItem[]>(`
    SELECT 
      s.id,
      s.invoice_no,
      s.counter_id,
      s.customer_name,
      s.customer_phone,
      s.total_amount,
      s.discount,
      s.tax_amount,
      s.grand_total,
      s.payment_mode,
      s.paid_amount,
      s.due_amount,
      s.cash_paid,
      s.upi_paid,
      s.marketing_person_id,
      s.customer_id,
      s.loyalty_points,
      s.created_at,
      COALESCE(
        (SELECT SUM(quantity) FROM sale_items WHERE sale_id = s.id OR (invoice_no IS NOT NULL AND invoice_no != '' AND invoice_no = s.invoice_no)),
        0
      ) AS item_count
    FROM sales s
    ORDER BY s.id DESC
  `);

  return sales.map((s) => ({
    ...s,
    formatted_date: formatTo12Hour(s.created_at, s.invoice_no),
  }));
}

export class SalesService {
  static async getSales(): Promise<SalesLogItem[]> {
    return fetchSalesLog();
  }

  static async getSaleById(id: number | string): Promise<Sale | null> {
    const numericId = typeof id === "number" ? id : parseInt(String(id).replace(/\D/g, ""), 10);
    if (!numericId || isNaN(numericId)) return null;
    return fetchSaleDetails(numericId);
  }
}

export default SalesService;
