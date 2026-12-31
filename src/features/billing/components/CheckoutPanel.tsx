import React, { useState, useEffect, useRef } from "react";
import { CartItem } from "../types";
import { Customer } from "../../customers/types";
import { CheckoutPaymentDetails } from "./CheckoutInvoiceModal";
import {
    filterCustomersForLookup,
    findExactCustomerByPhone,
    resolveSelectedCustomer,
} from "../utils/customerLookup";

interface CheckoutPanelProps {
    cart: CartItem[];
    customers: Customer[];
    customerName: string;
    setCustomerName: (val: string) => void;
    customerPhone: string;
    setCustomerPhone: (val: string) => void;
    customerAddress: string;
    setCustomerAddress: (val: string) => void;
    paymentMode: string;
    setPaymentMode: (val: string) => void;
    onCheckout: (paymentDetails: CheckoutPaymentDetails) => void;
    isProcessing?: boolean;
}

export const CheckoutPanel: React.FC<CheckoutPanelProps> = ({
    cart,
    customers,
    customerName,
    setCustomerName,
    customerPhone,
    setCustomerPhone,
    customerAddress,
    setCustomerAddress,
    paymentMode,
    setPaymentMode,
    onCheckout,
    isProcessing = false,
}) => {
    const [isNameDropdownOpen, setIsNameDropdownOpen] = useState(false);
    const [isPhoneDropdownOpen, setIsPhoneDropdownOpen] = useState(false);
    const [nameHighlightIdx, setNameHighlightIdx] = useState(0);
    const [phoneHighlightIdx, setPhoneHighlightIdx] = useState(0);
    const autoFilledNameRef = useRef(false);
    const autoFilledAddressRef = useRef(false);

    // Split Payment Inputs
    const [cashPaidInput, setCashPaidInput] = useState<string>("");
    const [upiPaidInput, setUpiPaidInput] = useState<string>("");
    // Single Payment Input
    const [singlePaidInput, setSinglePaidInput] = useState<string>("");

    // 1. Subtotal (Total MRP)
    const totalMRP = cart.reduce(
        (acc, item) =>
            acc + (item.product.mrp || item.product.price) * item.quantity,
        0
    );

    // 2. Discount (MRP - Selling Price)
    const totalDiscount = cart.reduce((acc, item) => {
        const mrp = item.product.mrp || item.product.price;
        const discountPerUnit = Math.max(0, mrp - item.product.price);
        return acc + discountPerUnit * item.quantity;
    }, 0);

    // 3. Grand Total
    const grandTotal = totalMRP - totalDiscount;

    // Always keep single paid input set to the full grand total when grand total updates
    useEffect(() => {
        setSinglePaidInput(grandTotal > 0 ? String(grandTotal) : "");
    }, [grandTotal]);

    // Clear split payment inputs when cart is cleared
    useEffect(() => {
        if (cart.length === 0) {
            setCashPaidInput("");
            setUpiPaidInput("");
        }
    }, [cart.length]);

    // 4. Taxable Amount & GST Amount (Inclusive GST)
    let totalTaxableAmount = 0;
    let totalGstAmount = 0;

    for (const item of cart) {
        const itemSellingTotal = item.product.price * item.quantity;
        const gstRate = item.product.gst_rate || 0;
        if (gstRate > 0) {
            const itemTaxable = itemSellingTotal / (1 + gstRate / 100);
            const itemGst = itemSellingTotal - itemTaxable;
            totalTaxableAmount += itemTaxable;
            totalGstAmount += itemGst;
        } else {
            totalTaxableAmount += itemSellingTotal;
        }
    }

    // Reset auto-fill tracking when all customer fields are cleared (e.g. after checkout)
    useEffect(() => {
        if (!customerName && !customerPhone && !customerAddress) {
            autoFilledNameRef.current = false;
            autoFilledAddressRef.current = false;
        }
    }, [customerName, customerPhone, customerAddress]);

    const filteredCustomersByName = filterCustomersForLookup(customers, customerName, "name").slice(0, 8);
    const filteredCustomersByPhone = filterCustomersForLookup(customers, customerPhone, "phone").slice(0, 8);

    const selectedCustomer = resolveSelectedCustomer(customers, customerName, customerPhone);

    function applySelectedCustomer(c: Customer) {
        setCustomerName(c.name);
        setCustomerPhone((c.phone || "").trim());
        setCustomerAddress(c.address || "");
        autoFilledNameRef.current = true;
        autoFilledAddressRef.current = true;
        setIsNameDropdownOpen(false);
        setIsPhoneDropdownOpen(false);
    }

    function handlePhoneChange(nextPhone: string) {
        setCustomerPhone(nextPhone);
        setIsPhoneDropdownOpen(true);
        setPhoneHighlightIdx(0);

        const exact = findExactCustomerByPhone(customers, nextPhone);
        if (exact) {
            if (!customerName.trim() || autoFilledNameRef.current) {
                setCustomerName(exact.name);
                autoFilledNameRef.current = true;
            }
            if (!customerAddress.trim() || autoFilledAddressRef.current) {
                setCustomerAddress(exact.address || "");
                autoFilledAddressRef.current = true;
            }
        } else {
            if (autoFilledNameRef.current) {
                setCustomerName("");
                autoFilledNameRef.current = false;
            }
            if (autoFilledAddressRef.current) {
                setCustomerAddress("");
                autoFilledAddressRef.current = false;
            }
        }
    }

    function renderCustomerSuggestions(
        items: Customer[],
        highlightIdx: number,
        mode: "name" | "phone",
        rawQuery: string,
        closeDropdown: () => void
    ) {
        const cleanQuery = rawQuery.trim();
        const showAddNew =
            cleanQuery.length > 0 &&
            cleanQuery.toLowerCase() !== "walk-in customer" &&
            !selectedCustomer &&
            (mode === "name" || items.length === 0);

        if (items.length === 0 && !showAddNew) return null;

        return (
            <div className="search-dropdown" style={{ maxHeight: "220px" }}>
                {items.map((c, idx) => (
                    <div
                        key={c.id}
                        className={`dropdown-item${idx === highlightIdx ? " active" : ""}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => applySelectedCustomer(c)}
                    >
                        <div className="item-info">
                            <span className="dropdown-title">
                                {mode === "phone" ? `${c.phone || "No phone"} — ${c.name}` : c.name}
                            </span>
                            <span className="dropdown-sub">
                                {mode === "phone"
                                    ? c.address || "Registered Customer"
                                    : `${c.phone || "No phone"}${c.address ? ` • ${c.address}` : ""}`}
                            </span>
                        </div>
                        <div className="item-meta">
                            <span
                                style={{
                                    fontSize: "0.78rem",
                                    color: "#0066cc",
                                    fontWeight: 600,
                                }}
                            >
                                {c.loyalty_points} pts
                            </span>
                            {c.dues > 0 && (
                                <span
                                    style={{
                                        fontSize: "0.76rem",
                                        color: "#b91c1c",
                                        fontWeight: 700,
                                    }}
                                >
                                    Due: ₹{c.dues.toFixed(2)}
                                </span>
                            )}
                        </div>
                    </div>
                ))}

                {showAddNew && (
                    <div
                        className="dropdown-item"
                        style={{
                            backgroundColor: "#e6f4ea",
                            color: "#137333",
                            fontWeight: 600,
                        }}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={closeDropdown}
                    >
                        <div className="item-info">
                            <span className="dropdown-title" style={{ color: "#137333" }}>
                                {mode === "phone"
                                    ? `+ New Customer Phone: "${cleanQuery}"`
                                    : `+ Add New Customer: "${cleanQuery}"`}
                            </span>
                            <span className="dropdown-sub" style={{ color: "#1e8e3e" }}>
                                Will be saved to Customer Directory upon completing sale
                            </span>
                        </div>
                    </div>
                )}
            </div>
        );
    }

    const isSplitMode = paymentMode === "Split (Cash + UPI)" || paymentMode === "Split";

    // Calculate Paid Amounts & Dues
    let totalPaid = 0;
    let cashPaidVal = 0;
    let upiPaidVal = 0;

    if (isSplitMode) {
        cashPaidVal = Math.max(0, parseFloat(cashPaidInput) || 0);
        upiPaidVal = Math.max(0, parseFloat(upiPaidInput) || 0);
        totalPaid = cashPaidVal + upiPaidVal;
    } else {
        totalPaid =
            singlePaidInput !== ""
                ? Math.max(0, parseFloat(singlePaidInput) || 0)
                : grandTotal;
        if (paymentMode === "Cash") cashPaidVal = totalPaid;
        if (paymentMode === "UPI") upiPaidVal = totalPaid;
    }

    const dueAmount = Math.max(0, grandTotal - totalPaid);
    const changeReturn = Math.max(0, totalPaid - grandTotal);

    const isCustomerProvided = Boolean(
        (customerName.trim() && customerName.trim().toLowerCase() !== "walk-in customer") ||
        customerPhone.trim()
    );

    const isCheckoutBlocked =
        isProcessing ||
        cart.length === 0 ||
        (dueAmount > 0 && !isCustomerProvided);

    function handleAutoFillUpi() {
        const remaining = Math.max(0, grandTotal - cashPaidVal);
        setUpiPaidInput(remaining > 0 ? String(remaining) : "0");
    }

    function handleAutoFillCash() {
        const remaining = Math.max(0, grandTotal - upiPaidVal);
        setCashPaidInput(remaining > 0 ? String(remaining) : "0");
    }

    function handlePayFull() {
        setSinglePaidInput(String(grandTotal));
        setCashPaidInput(String(grandTotal));
        setUpiPaidInput("0");
    }

    return (
        <div className="card checkout-card">
            <h2>Payment & Checkout</h2>

            {/* Searchable Customer Name Dropdown */}
            <div className="form-group" style={{ position: "relative" }}>
                <label htmlFor="cName">Customer Name</label>
                <input
                    id="cName"
                    type="text"
                    placeholder="Search name or phone..."
                    value={customerName}
                    onChange={(e) => {
                        setCustomerName(e.target.value);
                        autoFilledNameRef.current = false;
                        setIsNameDropdownOpen(true);
                        setNameHighlightIdx(0);
                    }}
                    onFocus={() => {
                        setIsNameDropdownOpen(true);
                        setIsPhoneDropdownOpen(false);
                        setNameHighlightIdx(0);
                    }}
                    onBlur={() => setTimeout(() => setIsNameDropdownOpen(false), 200)}
                    onKeyDown={(e) => {
                        if (!isNameDropdownOpen) return;
                        if (e.key === "Escape") {
                            setIsNameDropdownOpen(false);
                            return;
                        }
                        if (filteredCustomersByName.length === 0) return;
                        if (e.key === "ArrowDown") {
                            e.preventDefault();
                            setNameHighlightIdx((prev) =>
                                prev + 1 < filteredCustomersByName.length ? prev + 1 : 0
                            );
                        } else if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setNameHighlightIdx((prev) =>
                                prev - 1 >= 0 ? prev - 1 : filteredCustomersByName.length - 1
                            );
                        } else if (e.key === "Enter") {
                            e.preventDefault();
                            applySelectedCustomer(
                                filteredCustomersByName[nameHighlightIdx] || filteredCustomersByName[0]
                            );
                        }
                    }}
                    autoComplete="off"
                />

                {isNameDropdownOpen &&
                    renderCustomerSuggestions(
                        filteredCustomersByName,
                        nameHighlightIdx,
                        "name",
                        customerName,
                        () => setIsNameDropdownOpen(false)
                    )}
            </div>

            {/* Searchable Customer Phone Dropdown */}
            <div className="form-group" style={{ position: "relative" }}>
                <label htmlFor="cPhone">Customer Phone</label>
                <input
                    id="cPhone"
                    type="text"
                    placeholder="Search or enter mobile no..."
                    value={customerPhone}
                    onChange={(e) => handlePhoneChange(e.target.value)}
                    onFocus={() => {
                        setIsPhoneDropdownOpen(true);
                        setIsNameDropdownOpen(false);
                        setPhoneHighlightIdx(0);
                    }}
                    onBlur={() => setTimeout(() => setIsPhoneDropdownOpen(false), 200)}
                    onKeyDown={(e) => {
                        if (!isPhoneDropdownOpen) return;
                        if (e.key === "Escape") {
                            setIsPhoneDropdownOpen(false);
                            return;
                        }
                        if (filteredCustomersByPhone.length === 0) return;
                        if (e.key === "ArrowDown") {
                            e.preventDefault();
                            setPhoneHighlightIdx((prev) =>
                                prev + 1 < filteredCustomersByPhone.length ? prev + 1 : 0
                            );
                        } else if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setPhoneHighlightIdx((prev) =>
                                prev - 1 >= 0 ? prev - 1 : filteredCustomersByPhone.length - 1
                            );
                        } else if (e.key === "Enter") {
                            e.preventDefault();
                            applySelectedCustomer(
                                filteredCustomersByPhone[phoneHighlightIdx] || filteredCustomersByPhone[0]
                            );
                        }
                    }}
                    autoComplete="off"
                />

                {isPhoneDropdownOpen &&
                    renderCustomerSuggestions(
                        filteredCustomersByPhone,
                        phoneHighlightIdx,
                        "phone",
                        customerPhone,
                        () => setIsPhoneDropdownOpen(false)
                    )}
            </div>

            <div className="form-group">
                <label htmlFor="cAddress">Address</label>
                <input
                    id="cAddress"
                    type="text"
                    placeholder="Enter customer address"
                    value={customerAddress}
                    onChange={(e) => {
                        setCustomerAddress(e.target.value);
                        autoFilledAddressRef.current = false;
                    }}
                />
            </div>

            {/* Customer Directory Status Indicator */}
            <div
                style={{
                    fontSize: "0.75rem",
                    marginTop: "-4px",
                    marginBottom: "12px",
                    padding: "5px 8px",
                    borderRadius: "4px",
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    transition: "all 0.2s ease",
                    backgroundColor: isCustomerProvided ? "#f0fdf4" : "#f8fafc",
                    border: isCustomerProvided ? "1px solid #bbf7d0" : "1px dashed #cbd5e1",
                    color: isCustomerProvided ? "#15803d" : "#64748b",
                }}
            >
                {isCustomerProvided ? (
                    <>
                        <span style={{ fontSize: "0.85rem", lineHeight: 1 }}>✓</span>
                        <span>
                            <strong>Registered Sale:</strong> Profile will be saved & updated on Customers page with points and ledger.
                        </span>
                    </>
                ) : (
                    <>
                        <span style={{ fontSize: "0.85rem", lineHeight: 1 }}>👤</span>
                        <span>
                            <strong>Walk-in / Guest Sale:</strong> No profile will be created on Customers page.
                        </span>
                    </>
                )}
            </div>

            {!selectedCustomer &&
                (customerPhone.trim() ||
                    (customerName.trim() && customerName.trim().toLowerCase() !== "walk-in customer")) && (
                    <div
                        style={{
                            background: "linear-gradient(to bottom, #e6f4ea 0%, #c8e6c9 100%)",
                            border: "1px solid #81c784",
                            padding: "6px 10px",
                            borderRadius: "3px",
                            fontSize: "0.8rem",
                            marginBottom: "8px",
                            color: "#1b5e20",
                            fontWeight: 600,
                        }}
                    >
                        New Customer: "{customerName.trim() || customerPhone.trim()}" will be saved to Customer Directory.
                    </div>
                )}

            {selectedCustomer && (
                <div
                    style={{
                        background: "linear-gradient(to bottom, #f0f7ff 0%, #e1effd 100%)",
                        border: "1px solid #7092be",
                        padding: "6px 10px",
                        borderRadius: "3px",
                        fontSize: "0.8rem",
                        marginBottom: "8px",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                    }}
                >
                    <div>
                        <div style={{ fontWeight: 700, color: "#103c6b" }}>
                            Selected: {selectedCustomer.name} ({selectedCustomer.phone || "No phone"})
                        </div>
                        {selectedCustomer.address && (
                            <div style={{ color: "#4d5c6d", fontSize: "0.76rem" }}>
                                Address: {selectedCustomer.address}
                            </div>
                        )}
                        <div style={{ color: "#4d5c6d" }}>
                            Points:{" "}
                            <strong style={{ color: "#0066cc" }}>
                                {selectedCustomer.loyalty_points} pts
                            </strong>
                            {selectedCustomer.dues > 0 && (
                                <span
                                    style={{
                                        marginLeft: "8px",
                                        color: "#b91c1c",
                                        fontWeight: 700,
                                    }}
                                >
                                    | Existing Dues: ₹{selectedCustomer.dues.toFixed(2)}
                                </span>
                            )}
                        </div>
                    </div>
                    <button
                        type="button"
                        style={{
                            background: "none",
                            border: "none",
                            color: "#888",
                            cursor: "pointer",
                            fontWeight: "bold",
                            fontSize: "0.9rem",
                        }}
                        onClick={() => {
                            setCustomerName("");
                            setCustomerPhone("");
                            setCustomerAddress("");
                            autoFilledNameRef.current = false;
                            autoFilledAddressRef.current = false;
                        }}
                        title="Clear customer selection"
                    >
                        X
                    </button>
                </div>
            )}

            {/* Bill Totals Summary */}
            <div className="bill-summary-box">
                <div className="summary-row">
                    <span>Subtotal:</span>
                    <span style={{ fontWeight: 700 }}>₹{totalMRP.toFixed(2)}</span>
                </div>

                <div className="summary-row" style={{ color: "#0d5c3a" }}>
                    <span>Discount:</span>
                    <span style={{ fontWeight: 700 }}>- ₹{totalDiscount.toFixed(2)}</span>
                </div>

                <div className="summary-row" style={{ color: "#4d5c6d", fontSize: "0.84rem" }}>
                    <span>Taxable Amount:</span>
                    <span>₹{totalTaxableAmount.toFixed(2)}</span>
                </div>

                <div className="summary-row" style={{ color: "#4d5c6d", fontSize: "0.84rem" }}>
                    <span>GST Amount:</span>
                    <span>₹{totalGstAmount.toFixed(2)}</span>
                </div>

                <div className="grand-total-box" style={{ marginTop: "10px" }}>
                    <span>GRAND TOTAL</span>
                    <span className="grand-total-val">₹{grandTotal.toFixed(2)}</span>
                </div>
            </div>

            {/* Payment Method Selector */}
            <div className="form-group">
                <label style={{ fontSize: "0.85rem", fontWeight: 700, color: "#1a385c" }}>
                    Select Payment Method
                </label>
                <div
                    style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(2, 1fr)",
                        gap: "6px",
                        marginTop: "4px",
                    }}
                >
                    {[
                        { id: "Cash", label: "Cash" },
                        { id: "UPI", label: "UPI" },
                        { id: "Card", label: "Card" },
                        { id: "Split (Cash + UPI)", label: "Split (Cash + UPI)" },
                    ].map((mode) => {
                        const isSelected =
                            paymentMode === mode.id ||
                            (paymentMode === "Split" && mode.id === "Split (Cash + UPI)");
                        return (
                            <button
                                key={mode.id}
                                type="button"
                                style={{
                                    padding: "8px 4px",
                                    fontSize: "0.82rem",
                                    fontWeight: isSelected ? 700 : 600,
                                    textAlign: "center",
                                    borderRadius: "3px",
                                    background: isSelected
                                        ? "linear-gradient(to bottom, #3988e3 0%, #1555a6 100%)"
                                        : "linear-gradient(to bottom, #ffffff 0%, #ebf2f9 100%)",
                                    color: isSelected ? "#ffffff" : "#104175",
                                    border: isSelected ? "1px solid #103c6b" : "1px solid #7092be",
                                    boxShadow: isSelected
                                        ? "inset 0 1px 0 rgba(255,255,255,0.4), 0 1px 2px rgba(0,0,0,0.15)"
                                        : "inset 0 1px 0 #ffffff",
                                    cursor: "pointer",
                                }}
                                onClick={() => setPaymentMode(mode.id)}
                            >
                                {mode.label}
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Paid Amounts & Split Payment Management Section */}
            <div
                style={{
                    background: "#f0f5fb",
                    border: "1px solid #7092be",
                    borderRadius: "3px",
                    padding: "10px",
                    marginBottom: "12px",
                }}
            >
                <div
                    style={{
                        fontSize: "0.82rem",
                        fontWeight: 700,
                        color: "#103c6b",
                        marginBottom: "8px",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                    }}
                >
                    <span>Paid Amounts & Split Entry</span>
                    {isSplitMode ? (
                        <span style={{ fontSize: "0.76rem", color: "#2563eb", fontWeight: 700 }}>
                            Split Payment Mode
                        </span>
                    ) : (
                        <button
                            type="button"
                            className="btn secondary-btn"
                            style={{ padding: "1px 6px", fontSize: "0.74rem" }}
                            onClick={handlePayFull}
                        >
                            Pay Full (₹{grandTotal.toFixed(2)})
                        </button>
                    )}
                </div>

                {isSplitMode ? (
                    <div>
                        <div className="form-row" style={{ gap: "8px" }}>
                            <div className="form-group" style={{ flex: 1 }}>
                                <label style={{ fontSize: "0.78rem" }}>Cash Paid (₹)</label>
                                <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    placeholder="0.00"
                                    value={cashPaidInput}
                                    onChange={(e) => setCashPaidInput(e.target.value)}
                                    style={{ height: "30px", padding: "2px 6px" }}
                                />
                            </div>

                            <div className="form-group" style={{ flex: 1 }}>
                                <label style={{ fontSize: "0.78rem" }}>UPI Paid (₹)</label>
                                <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    placeholder="0.00"
                                    value={upiPaidInput}
                                    onChange={(e) => setUpiPaidInput(e.target.value)}
                                    style={{ height: "30px", padding: "2px 6px" }}
                                />
                            </div>
                        </div>

                        <div style={{ display: "flex", gap: "6px", marginTop: "6px" }}>
                            <button
                                type="button"
                                className="btn secondary-btn"
                                style={{ flex: 1, padding: "2px 4px", fontSize: "0.74rem" }}
                                onClick={handleAutoFillUpi}
                            >
                                Auto-fill UPI Balance
                            </button>
                            <button
                                type="button"
                                className="btn secondary-btn"
                                style={{ flex: 1, padding: "2px 4px", fontSize: "0.74rem" }}
                                onClick={handleAutoFillCash}
                            >
                                Auto-fill Cash Balance
                            </button>
                        </div>
                    </div>
                ) : (
                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <label style={{ fontSize: "0.78rem" }}>Amount Paid by Customer (₹)</label>
                        <input
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder={grandTotal.toFixed(2)}
                            value={singlePaidInput}
                            onChange={(e) => setSinglePaidInput(e.target.value)}
                            style={{ height: "30px", padding: "2px 6px" }}
                        />
                    </div>
                )}

                {/* Live Calculation Summary */}
                <div
                    style={{
                        marginTop: "10px",
                        paddingTop: "8px",
                        borderTop: "1px dashed #b8cde4",
                        fontSize: "0.83rem",
                    }}
                >
                    <div
                        style={{
                            display: "flex",
                            justifyContent: "space-between",
                            marginBottom: "2px",
                            fontWeight: 600,
                        }}
                    >
                        <span>Total Amount Paid:</span>
                        <span style={{ color: "#103c6b", fontWeight: 700 }}>
                            ₹{totalPaid.toFixed(2)}
                        </span>
                    </div>

                    {dueAmount > 0 && (
                        <div
                            style={{
                                display: "flex",
                                justifyContent: "space-between",
                                color: "#b91c1c",
                                fontWeight: 700,
                            }}
                        >
                            <span>Remaining Balance (Due):</span>
                            <span>₹{dueAmount.toFixed(2)}</span>
                        </div>
                    )}

                    {changeReturn > 0 && (
                        <div
                            style={{
                                display: "flex",
                                justifyContent: "space-between",
                                color: "#137333",
                                fontWeight: 700,
                            }}
                        >
                            <span>Change Return:</span>
                            <span>₹{changeReturn.toFixed(2)}</span>
                        </div>
                    )}
                </div>
            </div>

            {/* Due Customer Info / Warning Alert Box */}
            {dueAmount > 0 && (
                isCustomerProvided ? (
                    <div
                        style={{
                            background: "linear-gradient(to bottom, #fffbe6 0%, #fff1b8 100%)",
                            border: "1px solid #ffe58f",
                            padding: "8px 10px",
                            borderRadius: "3px",
                            fontSize: "0.8rem",
                            marginBottom: "10px",
                            color: "#873800",
                            fontWeight: 600,
                        }}
                    >
                        ℹ️ Outstanding balance of <strong>₹{dueAmount.toFixed(2)}</strong> will be recorded as customer dues for "<strong>{customerName.trim() || selectedCustomer?.name}</strong>".
                    </div>
                ) : (
                    <div
                        style={{
                            background: "linear-gradient(to bottom, #fff1f0 0%, #ffa39e 100%)",
                            border: "1px solid #ff4d4f",
                            padding: "8px 10px",
                            borderRadius: "3px",
                            fontSize: "0.8rem",
                            marginBottom: "10px",
                            color: "#a8071a",
                            fontWeight: 700,
                        }}
                    >
                        ⚠️ Customer details required! Please enter customer name or phone above to record the outstanding due balance of ₹{dueAmount.toFixed(2)}.
                    </div>
                )
            )}

            <button
                className="btn primary-btn checkout-btn"
                onClick={(e) => {
                    e.preventDefault();
                    if (isCheckoutBlocked) return;
                    let finalPaymentMode = paymentMode;
                    if (paymentMode === "Split (Cash + UPI)") {
                        finalPaymentMode = "Split (Cash + UPI)";
                    }
                    onCheckout({
                        paymentMode: finalPaymentMode,
                        paidAmount: totalPaid,
                        dueAmount: dueAmount,
                        cashPaid: isSplitMode ? cashPaidVal : (paymentMode === "Cash" ? totalPaid : 0),
                        upiPaid: isSplitMode ? upiPaidVal : (paymentMode === "UPI" ? totalPaid : 0),
                    });
                }}
                disabled={isCheckoutBlocked}
                style={
                    isCheckoutBlocked
                        ? { opacity: 0.65, cursor: "not-allowed", pointerEvents: "none" }
                        : undefined
                }
            >
                {isProcessing ? "Processing..." : "Checkout"}
            </button>
        </div>
    );
};