import React, { useState, useEffect } from "react";
import { StaffMember } from "../types";
import { AlertTriangle } from "lucide-react";

interface DeleteUserModalProps {
  user: StaffMember | null;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

export const DeleteUserModal: React.FC<DeleteUserModalProps> = ({
  user,
  onConfirm,
  onClose,
}) => {
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [user, onClose]);

  if (!user) return null;

  async function handleDelete() {
    try {
      setIsDeleting(true);
      setError(null);
      await onConfirm();
    } catch (err: any) {
      console.error("Delete staff error:", err);
      setError(err?.message || "Failed to delete staff record.");
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: "440px" }}
      >
        <div className="modal-header">
          <div>
            <h2 style={{ color: "#b91c1c", display: "flex", alignItems: "center", gap: "6px" }}>
              <AlertTriangle size={18} color="#b91c1c" />
              Delete Staff Record
            </h2>
            <div className="hint-text">Staff #{user.id}</div>
          </div>
          <button className="close-btn" onClick={onClose} type="button">
            X
          </button>
        </div>

        {error && (
          <div
            className="error-banner"
            style={{ margin: "10px 16px 0", borderRadius: "2px" }}
          >
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)}>
              X
            </button>
          </div>
        )}

        <div style={{ padding: "16px 20px" }}>
          <p style={{ fontSize: "0.9rem", color: "#334155", margin: 0, lineHeight: 1.5 }}>
            Are you sure you want to delete this staff member?
          </p>

          <div
            style={{
              backgroundColor: "#f8fafc",
              border: "1px solid #e2e8f0",
              borderRadius: "4px",
              padding: "12px",
              marginTop: "12px",
              fontSize: "0.86rem",
              lineHeight: 1.6,
            }}
          >
            <div>
              <strong>Name:</strong> {user.name}
            </div>
            <div>
              <strong>Phone:</strong> {user.phone || "—"}
            </div>
            {user.address && (
              <div>
                <strong>Address:</strong> {user.address}
              </div>
            )}
            <div>
              <strong>Salary:</strong> ₹{Number(user.salary || 0).toFixed(2)}
            </div>
          </div>

          <div
            className="form-actions"
            style={{ justifyContent: "flex-end", marginTop: "16px" }}
          >
            <button
              type="button"
              className="btn secondary-btn"
              onClick={onClose}
              disabled={isDeleting}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn danger-btn"
              onClick={handleDelete}
              disabled={isDeleting}
              style={{ backgroundColor: "#dc2626", cursor: "pointer" }}
            >
              {isDeleting ? "Deleting..." : "Confirm Delete"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
