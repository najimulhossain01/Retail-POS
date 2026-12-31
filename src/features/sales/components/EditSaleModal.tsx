import React, { useState, useEffect } from "react";
import { Sale } from "../../billing/types";
import { getDb } from "../../../services/database";
import { notifyDbUpdated } from "../../../services/syncProcessor";
import { updateSaleCustomerCloud } from "../../../services/v3SyncService";

interface EditSaleModalProps {
  isOpen: boolean;
  sale: Sale | null;
  onClose: () => void;
  onSaleUpdated: () => void;
}

export const EditSaleModal: React.FC<EditSaleModalProps> = ({
  isOpen,
  sale,
  onClose,
  onSaleUpdated,
}) => {
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (sale) {
      setCustomerName(sale.customer_name || "");
      setCustomerPhone(sale.customer_phone || "");
      setError(null);
    }
  }, [sale, isOpen]);

  if (!isOpen || !sale) return null;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!sale) return;

    try {
      setLoading(true);
      setError(null);

      const trimmedName = customerName.trim() || "Walk-in Customer";
      const trimmedPhone = customerPhone.trim();

      // 1. Update SQLite sales table
      const db = await getDb();
      await db.execute(
        "UPDATE sales SET customer_name = $1, customer_phone = $2 WHERE invoice_no = $3",
        [trimmedName, trimmedPhone, sale.invoice_no]
      );

      // 2. Propagate to Supabase Cloud if configured
      try {
        await updateSaleCustomerCloud(sale.invoice_no, trimmedName, trimmedPhone, sale.id);
      } catch (cloudErr) {
        console.warn("[EditSaleModal] Cloud update failed (local SQLite updated):", cloudErr);
      }

      notifyDbUpdated("sales");
      onSaleUpdated();
      onClose();
    } catch (err: any) {
      console.error("Failed to update sale:", err);
      setError(err?.message || "Failed to update sale details.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-content"
        style={{ maxWidth: "480px", background: "#f0f4f9" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h2>Edit Sale Details</h2>
            <div className="hint-text">
              Invoice <strong>{sale.invoice_no}</strong>
            </div>
          </div>
          <button type="button" className="close-btn" onClick={onClose} disabled={loading}>
            &times;
          </button>
        </div>

        <form onSubmit={handleSave} style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "12px" }}>
          {error && <div className="alert-error" style={{ margin: 0 }}>{error}</div>}

          {/* Sale Summary Card */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #cbd5e1",
              borderRadius: "4px",
              padding: "10px 14px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
            }}
          >
            <div>
              <div style={{ fontSize: "0.74rem", color: "#64748b", textTransform: "uppercase", fontWeight: 700, letterSpacing: "0.4px" }}>
                Invoice Total
              </div>
              <div style={{ fontSize: "1.15rem", fontWeight: 700, color: "#0f172a", marginTop: "2px" }}>
                ₹{sale.grand_total.toFixed(2)}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: "0.74rem", color: "#64748b", textTransform: "uppercase", fontWeight: 700, letterSpacing: "0.4px" }}>
                Payment Mode
              </div>
              <span
                style={{
                  display: "inline-block",
                  marginTop: "3px",
                  fontSize: "0.76rem",
                  fontWeight: 600,
                  background: sale.payment_mode?.toLowerCase().includes("upi")
                    ? "#0284c7"
                    : sale.payment_mode?.toLowerCase().includes("due")
                    ? "#dc2626"
                    : "#16a34a",
                  color: "#ffffff",
                  padding: "2px 8px",
                  borderRadius: "10px",
                }}
              >
                {sale.payment_mode || "Cash"}
              </span>
            </div>
          </div>

          {/* Form Fields */}
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor="editCustomerName" style={{ fontWeight: 600, color: "#1e293b", marginBottom: "4px", display: "block" }}>
              Customer Name
            </label>
            <input
              id="editCustomerName"
              type="text"
              className="form-control"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="e.g. Ramesh Kumar or Walk-in Customer"
              disabled={loading}
              autoFocus
              style={{
                background: "#ffffff",
                border: "1px solid #7f9db9",
                borderRadius: "3px",
                padding: "6px 10px",
                fontSize: "0.88rem",
                width: "100%",
                boxSizing: "border-box",
              }}
            />
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor="editCustomerPhone" style={{ fontWeight: 600, color: "#1e293b", marginBottom: "4px", display: "block" }}>
              Customer Phone
            </label>
            <input
              id="editCustomerPhone"
              type="text"
              className="form-control"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="e.g. 9876543210"
              disabled={loading}
              style={{
                background: "#ffffff",
                border: "1px solid #7f9db9",
                borderRadius: "3px",
                padding: "6px 10px",
                fontSize: "0.88rem",
                width: "100%",
                boxSizing: "border-box",
              }}
            />
          </div>

          <div className="form-actions" style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "8px" }}>
            <button type="button" className="btn secondary-btn" onClick={onClose} disabled={loading}>
              Cancel
            </button>
            <button type="submit" className="btn primary-btn" disabled={loading}>
              {loading ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default EditSaleModal;
