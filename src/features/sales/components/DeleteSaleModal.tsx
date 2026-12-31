import React, { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Sale } from "../../billing/types";
import { deleteSale } from "../../billing/services/billingService";

interface DeleteSaleModalProps {
  isOpen: boolean;
  sale: Sale | null;
  onClose: () => void;
  onSaleDeleted: () => void;
}

export const DeleteSaleModal: React.FC<DeleteSaleModalProps> = ({
  isOpen,
  sale,
  onClose,
  onSaleDeleted,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen || !sale) return null;

  async function handleDelete() {
    if (!sale) return;
    try {
      setLoading(true);
      setError(null);
      await deleteSale(sale.id);
      onSaleDeleted();
      onClose();
    } catch (err: any) {
      console.error("Failed to delete sale:", err);
      setError(err?.message || "Failed to delete sale record.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-content"
        style={{ maxWidth: "460px", background: "#f0f4f9" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h2>Delete Sale Invoice</h2>
            <div className="hint-text">Permanent deletion & inventory stock reversal</div>
          </div>
          <button type="button" className="close-btn" onClick={onClose} disabled={loading}>
            &times;
          </button>
        </div>

        <div style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "12px" }}>
          {error && <div className="alert-error" style={{ margin: 0 }}>{error}</div>}

          {/* Warning Banner Box */}
          <div
            style={{
              background: "#fef2f2",
              border: "1px solid #fecaca",
              borderRadius: "4px",
              padding: "12px 14px",
              display: "flex",
              alignItems: "flex-start",
              gap: "10px",
            }}
          >
            <AlertTriangle size={20} style={{ color: "#dc2626", flexShrink: 0, marginTop: "2px" }} />
            <div>
              <p style={{ margin: 0, fontSize: "0.9rem", color: "#991b1b", fontWeight: 600 }}>
                Are you sure you want to delete invoice{" "}
                <span
                  style={{
                    fontFamily: "monospace",
                    background: "#fee2e2",
                    color: "#7f1d1d",
                    padding: "1px 6px",
                    borderRadius: "3px",
                    border: "1px solid #fca5a5",
                  }}
                >
                  {sale.invoice_no}
                </span>
                ?
              </p>
              <p style={{ margin: "6px 0 0", fontSize: "0.82rem", color: "#7f1d1d" }}>
                Customer: <strong>{sale.customer_name || "Walk-in Customer"}</strong>
                {sale.customer_phone ? ` (${sale.customer_phone})` : ""}
              </p>
            </div>
          </div>

          {/* Impact Summary Card */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e2e8f0",
              borderRadius: "4px",
              padding: "10px 14px",
              fontSize: "0.84rem",
              color: "#334155",
              boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "6px" }}>
              <span style={{ color: "#64748b" }}>Invoice Total:</span>
              <strong style={{ color: "#0f172a" }}>₹{sale.grand_total.toFixed(2)}</strong>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", color: "#15803d" }}>
              <span>Stock Status:</span>
              <strong style={{ fontWeight: 600 }}>Items will be restored to inventory</strong>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="form-actions" style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "4px" }}>
            <button type="button" className="btn secondary-btn" onClick={onClose} disabled={loading}>
              Cancel
            </button>
            <button
              type="button"
              className="btn danger-btn"
              style={{ backgroundColor: "#dc2626", color: "#ffffff", fontWeight: 600 }}
              onClick={handleDelete}
              disabled={loading}
            >
              {loading ? "Deleting..." : "Confirm Delete"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DeleteSaleModal;
