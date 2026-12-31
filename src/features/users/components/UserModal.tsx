import React, { useState, useEffect } from "react";
import { StaffInput, StaffMember } from "../types";

interface UserModalProps {
  editingUser: StaffMember | null;
  onSave: (payload: StaffInput) => Promise<void>;
  onClose: () => void;
}

export const UserModal: React.FC<UserModalProps> = ({
  editingUser,
  onSave,
  onClose,
}) => {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [salaryInput, setSalaryInput] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (editingUser) {
      setName(editingUser.name || "");
      setPhone(editingUser.phone || "");
      setAddress(editingUser.address || "");
      setSalaryInput(String(editingUser.salary ?? 0));
    } else {
      setName("");
      setPhone("");
      setAddress("");
      setSalaryInput("");
    }
    setError(null);
  }, [editingUser]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const cleanName = name.trim();
    const cleanPhone = phone.trim();
    const cleanAddress = address.trim();
    const parsedSalary = salaryInput.trim() === "" ? 0 : Number(salaryInput);

    if (!cleanName) {
      setError("Staff name is required.");
      return;
    }
    if (!cleanPhone) {
      setError("Phone number is required.");
      return;
    }
    if (Number.isNaN(parsedSalary) || parsedSalary < 0) {
      setError("Please enter a valid salary amount (0 or greater).");
      return;
    }

    try {
      setIsSubmitting(true);
      await onSave({
        name: cleanName,
        phone: cleanPhone,
        address: cleanAddress,
        salary: parsedSalary,
      });
    } catch (err: any) {
      console.error("Save staff error:", err);
      setError(err?.message || "Failed to save staff record.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: "480px" }}
      >
        <div className="modal-header">
          <div>
            <h2>{editingUser ? "Edit Staff Member" : "Add New Staff"}</h2>
            <div className="hint-text">
              {editingUser
                ? `Updating staff details for #${editingUser.id}`
                : "Enter staff name, phone number, address, and salary"}
            </div>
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

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="staffName">Name *</label>
            <input
              id="staffName"
              type="text"
              placeholder="e.g. Rahul Sharma"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              required
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            <div className="form-group">
              <label htmlFor="staffPhone">Phone Number *</label>
              <input
                id="staffPhone"
                type="text"
                placeholder="e.g. 9876543210"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="staffSalary">Salary (₹) *</label>
              <input
                id="staffSalary"
                type="number"
                min="0"
                step="0.01"
                placeholder="e.g. 12000"
                value={salaryInput}
                onChange={(e) => setSalaryInput(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="staffAddress">Address</label>
            <textarea
              id="staffAddress"
              placeholder="e.g. 24 Park Street, Kolkata"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              rows={3}
              style={{
                width: "100%",
                padding: "6px 9px",
                border: "1px solid #7f9db9",
                borderRadius: "2px",
                fontSize: "0.88rem",
                fontFamily: "inherit",
                boxShadow: "inset 1px 1px 2px rgba(0,0,0,0.1)",
                boxSizing: "border-box",
                outline: "none",
                resize: "vertical",
              }}
            />
          </div>

          <div className="form-actions" style={{ justifyContent: "flex-end" }}>
            <button
              type="button"
              className="btn secondary-btn"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn primary-btn"
              disabled={isSubmitting}
            >
              {isSubmitting
                ? "Saving..."
                : editingUser
                  ? "UPDATE STAFF"
                  : "SAVE STAFF"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
