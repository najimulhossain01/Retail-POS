import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Sale } from "../types";
import {
    printReceiptEscPos,
    getAvailablePrinters,
    PrinterDevice,
    StoreReceiptInfo,
} from "../../../services/escposService";
import { loadReceiptStoreInfo } from "../../../services/receiptStoreInfo";
import { Pagination } from "../../../components/common/Pagination";
import { formatTo12Hour } from "../../../utils/dateUtils";
import { generateEan13Svg, invoiceToEan13 } from "../../../utils/ean13";
import { buildReceiptQrPayload, generateQrSvg } from "../../../utils/qrCodeGenerator";
import { triggerSystemReceiptPrint } from "../../../utils/receiptPrint";
import {
    getDevicePrinterSettings,
    saveDevicePrinterSettings,
} from "../../../services/deviceSettingsService";
import { getDb } from "../../../services/database";

interface ReceiptModalProps {
    sale: Sale;
    onClose: () => void;
    autoPrint?: boolean;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
    sale,
    onClose,
    autoPrint = false,
}) => {
    const items = sale.items || [];
    const [currentPage, setCurrentPage] = useState(1);
    const [pageSize, setPageSize] = useState(50);

    const [storeInfo, setStoreInfo] = useState<StoreReceiptInfo | null>(null);
    const [printers, setPrinters] = useState<PrinterDevice[]>([]);
    const [selectedPrinter, setSelectedPrinter] = useState<string>(() => {
        return typeof localStorage !== "undefined"
            ? localStorage.getItem("selected_pos_printer") || ""
            : "";
    });
    const [paperWidth, setPaperWidth] = useState<58 | 80>(() => {
        return typeof localStorage !== "undefined" && localStorage.getItem("pos_paper_width") === "58"
            ? 58
            : 80;
    });

    const [printStatus, setPrintStatus] = useState<{
        type: "idle" | "printing" | "success" | "error";
        message?: string;
    }>({ type: "idle" });

    const [customerPoints, setCustomerPoints] = useState<number | null>(sale.customer_points ?? null);

    useEffect(() => {
        let isMounted = true;
        const cleanPhone = (sale.customer_phone || "").trim();
        const cleanName = (sale.customer_name || "").trim();
        const isWalkIn = !cleanName || cleanName.toLowerCase() === "walk-in customer";

        if (sale.customer_points !== undefined && sale.customer_points !== null && sale.customer_points > 0) {
            setCustomerPoints(sale.customer_points);
            return;
        }

        if (!cleanPhone && isWalkIn) {
            setCustomerPoints(null);
            return;
        }

        (async () => {
            try {
                const db = await getDb();
                let pts: number | null = null;
                if (cleanPhone) {
                    const rows = await db.select<{ loyalty_points: number }[]>(
                        "SELECT loyalty_points FROM customers WHERE phone = $1 LIMIT 1",
                        [cleanPhone]
                    );
                    if (rows.length > 0) pts = rows[0].loyalty_points || 0;
                } else if (cleanName && !isWalkIn) {
                    const rows = await db.select<{ loyalty_points: number }[]>(
                        "SELECT loyalty_points FROM customers WHERE LOWER(name) = LOWER($1) LIMIT 1",
                        [cleanName]
                    );
                    if (rows.length > 0) pts = rows[0].loyalty_points || 0;
                }
                if (isMounted && pts !== null) {
                    setCustomerPoints(pts);
                }
            } catch {
                // ignore
            }
        })();

        return () => {
            isMounted = false;
        };
    }, [sale]);

    const hasAutoPrintedRef = useRef(false);
    const isPrintingRef = useRef(false);

    useEffect(() => {
        setCurrentPage(1);
    }, [items.length]);

    const totalItems = items.length;
    const totalPages = Math.ceil(totalItems / pageSize) || 1;
    const safePage = Math.min(currentPage, totalPages);
    const startIndex = (safePage - 1) * pageSize;
    const paginatedItems = items.slice(startIndex, startIndex + pageSize);

    const executePrint = async (
        targetStore?: StoreReceiptInfo | null,
        targetPrinter?: string,
        targetPaperWidth?: 58 | 80
    ) => {
        if (isPrintingRef.current) return;
        isPrintingRef.current = true;
        setPrintStatus({ type: "printing", message: "Sending to ESC/POS printer..." });

        try {
            const freshStore = targetStore !== undefined ? targetStore : await loadReceiptStoreInfo();
            const activeStore = freshStore || storeInfo;
            const activePrinter = targetPrinter !== undefined ? targetPrinter : selectedPrinter;
            const activeWidth = targetPaperWidth !== undefined ? targetPaperWidth : paperWidth;

            const res = await printReceiptEscPos(sale, {
                printerName: activePrinter || undefined,
                paperWidth: activeWidth,
                storeInfo: activeStore || undefined,
            });

            if (res.success) {
                setPrintStatus({
                    type: "success",
                    message: res.message || "✓ Receipt printed successfully!",
                });
                setTimeout(() => {
                    setPrintStatus((prev) => (prev.type === "success" ? { type: "idle" } : prev));
                }, 3000);
            } else {
                setPrintStatus({
                    type: "error",
                    message: res.message || "Failed to print to receipt printer.",
                });
            }
        } catch (err: any) {
            setPrintStatus({
                type: "error",
                message: err?.message || String(err) || "Failed to print to receipt printer.",
            });
        } finally {
            isPrintingRef.current = false;
        }
    };

    useEffect(() => {
        let isMounted = true;
        Promise.all([
            loadReceiptStoreInfo(),
            getAvailablePrinters(),
            getDevicePrinterSettings(),
        ]).then(([store, list, deviceSettings]) => {
            if (!isMounted) return;
            setStoreInfo(store);
            setPrinters(list);

            const currentPaperWidth =
                deviceSettings.pos_paper_width ||
                (store.paper_width as 58 | 80) ||
                paperWidth;
            setPaperWidth(currentPaperWidth);

            let defaultName =
                deviceSettings.pos_printer ||
                selectedPrinter ||
                store.default_printer ||
                "";
            const exists = list.some(
                (p) => p.name.toLowerCase() === defaultName.toLowerCase()
            );
            if (!exists && list.length > 0) {
                const sysDef = list.find((p) => p.is_default);
                defaultName = sysDef ? sysDef.name : list[0]?.name || "";
            }

            if (defaultName) {
                setSelectedPrinter(defaultName);
            }

            if (autoPrint && !hasAutoPrintedRef.current) {
                hasAutoPrintedRef.current = true;
                executePrint(store, defaultName, currentPaperWidth);
            }
        });

        return () => {
            isMounted = false;
        };
    }, []);

    const handlePrinterChange = (printerName: string) => {
        setSelectedPrinter(printerName);
        if (typeof localStorage !== "undefined") {
            localStorage.setItem("selected_pos_printer", printerName);
        }
        saveDevicePrinterSettings({ pos_printer: printerName }).catch((err) => {
            console.warn("Failed to persist pos_printer to local device settings:", err);
        });
    };

    const handlePrint = () => {
        executePrint();
    };

    // Financial calculations
    const totalMrp = sale.total_amount || (sale.grand_total + (sale.discount || 0));
    const totalSavings = sale.discount || Math.max(0, totalMrp - sale.grand_total);
    const totalQty = items.reduce((acc, it) => acc + (Number(it.quantity) || 1), 0);
    const invoiceBarcodeDigits = sale.invoice_no ? invoiceToEan13(sale.invoice_no, sale.id) : "";
    const showReceiptQr =
        storeInfo?.show_upi_qr !== false &&
        Boolean(storeInfo?.upi_id?.trim() || sale.invoice_no);
    const receiptQr = showReceiptQr
        ? buildReceiptQrPayload({
              upiId: storeInfo?.upi_id,
              payeeName: storeInfo?.upi_name,
              storeName: storeInfo?.name,
              amount: sale.grand_total,
              invoiceNo: sale.invoice_no,
              barcodeDigits: invoiceBarcodeDigits,
              dateStr: formatTo12Hour(sale.created_at, sale.invoice_no),
          })
        : null;

    return (
        <div className="modal-backdrop" style={{ cursor: "default" }}>
            <div
                className="modal-content card receipt-modal"
                onClick={(e) => e.stopPropagation()}
                style={{ maxWidth: "560px", width: "100%", maxHeight: "90vh", display: "flex", flexDirection: "column" }}
            >
                <div className="modal-header">
                    <div>
                        <h2>Invoice Summary</h2>
                        <div className="hint-text" style={{ display: "flex", flexDirection: "column", gap: "2px", marginTop: "2px" }}>
                            <span style={{ fontWeight: 600 }}>Invoice #{sale.invoice_no}</span>
                            <span style={{ fontSize: "0.8rem", color: "#64748b" }}>
                                {formatTo12Hour(sale.created_at, sale.invoice_no)}
                            </span>
                        </div>
                    </div>
                    <button className="close-btn" onClick={onClose}>
                        ✕
                    </button>
                </div>

                {/* Print Status Feedback */}
                {printStatus.type !== "idle" && (
                    <div
                        style={{
                            padding: "8px 14px",
                            margin: "8px 16px 0 16px",
                            borderRadius: "6px",
                            fontSize: "0.84rem",
                            fontWeight: 600,
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            background:
                                printStatus.type === "printing"
                                    ? "#eff6ff"
                                    : printStatus.type === "success"
                                        ? "#ecfdf5"
                                        : "#fef2f2",
                            color:
                                printStatus.type === "printing"
                                    ? "#1d4ed8"
                                    : printStatus.type === "success"
                                        ? "#047857"
                                        : "#b91c1c",
                            border: `1px solid ${printStatus.type === "printing"
                                ? "#bfdbfe"
                                : printStatus.type === "success"
                                    ? "#a7f3d0"
                                    : "#fecaca"
                                }`,
                        }}
                    >
                        <span>{printStatus.message}</span>
                        {printStatus.type === "error" && (
                            <button
                                type="button"
                                onClick={handlePrint}
                                style={{
                                    background: "#b91c1c",
                                    color: "#fff",
                                    border: "none",
                                    padding: "2px 8px",
                                    borderRadius: "3px",
                                    cursor: "pointer",
                                    fontSize: "0.76rem",
                                    fontWeight: 700,
                                }}
                            >
                                Retry
                            </button>
                        )}
                    </div>
                )}

                <div className="receipt-body" style={{ padding: "16px", overflowY: "auto", flex: 1 }}>
                    {/* Store Header Preview (Top of the bill) */}
                    <div
                        style={{
                            textAlign: "center",
                            background: "#f8fafc",
                            border: "1px solid #e2e8f0",
                            borderRadius: "6px",
                            padding: "10px 14px",
                            marginBottom: "14px",
                        }}
                    >
                        <div style={{ fontSize: "1.1rem", fontWeight: 800, textTransform: "uppercase", color: "#0f172a", letterSpacing: "0.5px" }}>
                            {storeInfo?.name || "RETAIL POS"}
                        </div>
                        {storeInfo?.gstin && (
                            <div style={{ fontSize: "0.82rem", fontWeight: 700, color: "#1e3a8a", marginTop: "2px" }}>
                                GST NO: {storeInfo.gstin}
                            </div>
                        )}
                        {storeInfo?.address && (
                            <div style={{ fontSize: "0.8rem", color: "#475569", marginTop: "2px", lineHeight: 1.3 }}>
                                {storeInfo.address}
                            </div>
                        )}
                        {storeInfo?.phone && (
                            <div style={{ fontSize: "0.8rem", color: "#475569", marginTop: "2px" }}>
                                Phone: {storeInfo.phone}
                            </div>
                        )}
                    </div>

                    {/* Top Quick Controls: Printer selector */}
                    {printers.length > 0 && (
                        <div
                            style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                padding: "8px 12px",
                                background: "#f1f5f9",
                                borderRadius: "6px",
                                marginBottom: "14px",
                                fontSize: "0.82rem",
                            }}
                        >
                            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                                <span style={{ fontWeight: 600, color: "#334155" }}>🖨️ Printer:</span>
                                <select
                                    value={selectedPrinter}
                                    onChange={(e) => handlePrinterChange(e.target.value)}
                                    style={{
                                        padding: "3px 8px",
                                        fontSize: "0.82rem",
                                        borderRadius: "4px",
                                        border: "1px solid #cbd5e1",
                                        background: "#ffffff",
                                    }}
                                >
                                    {printers.map((p) => (
                                        <option key={p.name} value={p.name}>
                                            {p.name} {p.is_default ? "(Default)" : ""}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <span style={{ color: "#64748b", fontSize: "0.78rem" }}>
                                Thermal Roll: {paperWidth}mm
                            </span>
                        </div>
                    )}

                    {/* Quick Invoice Overview Cards */}
                    <div
                        style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))",
                            gap: "10px",
                            padding: "12px",
                            background: "#f8fafc",
                            border: "1px solid #e2e8f0",
                            borderRadius: "6px",
                            marginBottom: "14px",
                            fontSize: "0.84rem",
                        }}
                    >
                        <div>
                            <span style={{ color: "#64748b", display: "block", fontSize: "0.72rem", textTransform: "uppercase", fontWeight: 700 }}>
                                Customer
                            </span>
                            <strong style={{ color: "#0f172a" }}>{sale.customer_name || "Walk-in Customer"}</strong>
                            {sale.customer_phone && (
                                <span style={{ display: "block", color: "#64748b", fontSize: "0.76rem" }}>
                                    {sale.customer_phone}
                                </span>
                            )}
                            {sale.customer_address && (
                                <span style={{ display: "block", color: "#64748b", fontSize: "0.75rem" }}>
                                    {sale.customer_address}
                                </span>
                            )}
                        </div>

                        <div>
                            <span style={{ color: "#64748b", display: "block", fontSize: "0.72rem", textTransform: "uppercase", fontWeight: 700 }}>
                                Payment Mode
                            </span>
                            <span
                                style={{
                                    display: "inline-block",
                                    marginTop: "2px",
                                    padding: "1px 6px",
                                    borderRadius: "4px",
                                    background: "#e0f2fe",
                                    color: "#0369a1",
                                    fontWeight: 600,
                                    fontSize: "0.78rem",
                                }}
                            >
                                {sale.payment_mode || "Cash"}
                            </span>
                        </div>

                        <div>
                            <span style={{ color: "#64748b", display: "block", fontSize: "0.72rem", textTransform: "uppercase", fontWeight: 700 }}>
                                Items / Qty
                            </span>
                            <strong style={{ color: "#0f172a" }}>
                                {totalItems} items ({totalQty} pcs)
                            </strong>
                        </div>

                        <div>
                            <span style={{ color: "#64748b", display: "block", fontSize: "0.72rem", textTransform: "uppercase", fontWeight: 700 }}>
                                Status
                            </span>
                            <span
                                style={{
                                    display: "inline-block",
                                    marginTop: "2px",
                                    padding: "1px 6px",
                                    borderRadius: "4px",
                                    background: (sale.due_amount || 0) > 0 ? "#fee2e2" : "#dcfce7",
                                    color: (sale.due_amount || 0) > 0 ? "#b91c1c" : "#15803d",
                                    fontWeight: 600,
                                    fontSize: "0.78rem",
                                }}
                            >
                                {(sale.due_amount || 0) > 0 ? `Due: ₹${sale.due_amount?.toFixed(2)}` : "Paid in Full"}
                            </span>
                        </div>
                    </div>

                    {/* Items Summary Table */}
                    <div style={{ border: "1px solid #e2e8f0", borderRadius: "6px", overflow: "hidden", marginBottom: "12px" }}>
                        <table className="product-table" style={{ width: "100%", margin: 0, fontSize: "0.84rem" }}>
                            <thead style={{ background: "#f8fafc" }}>
                                <tr>
                                    <th style={{ textAlign: "left", padding: "8px 10px" }}>Item Name</th>
                                    <th style={{ textAlign: "center", padding: "8px 10px", width: "50px" }}>Qty</th>
                                    <th style={{ textAlign: "right", padding: "8px 10px", width: "80px" }}>MRP</th>
                                    <th style={{ textAlign: "right", padding: "8px 10px", width: "80px" }}>Rate</th>
                                    <th style={{ textAlign: "right", padding: "8px 10px", width: "90px" }}>Amount</th>
                                </tr>
                            </thead>
                            <tbody>
                                {paginatedItems.map((item, idx) => {
                                    const itemMrp = item.mrp && item.mrp > 0 ? item.mrp : item.price;
                                    return (
                                        <tr key={idx} style={{ borderTop: "1px solid #f1f5f9" }}>
                                            <td style={{ padding: "8px 10px", fontWeight: 500 }}>{item.product_name}</td>
                                            <td style={{ padding: "8px 10px", textAlign: "center", fontWeight: 600 }}>{item.quantity}</td>
                                            <td style={{ padding: "8px 10px", textAlign: "right", color: "#64748b" }}>₹{itemMrp.toFixed(2)}</td>
                                            <td style={{ padding: "8px 10px", textAlign: "right", color: "#475569" }}>₹{item.price.toFixed(2)}</td>
                                            <td style={{ padding: "8px 10px", textAlign: "right", fontWeight: 600 }}>₹{item.total_price.toFixed(2)}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    {totalItems > pageSize && (
                        <div style={{ marginBottom: "12px" }}>
                            <Pagination
                                currentPage={safePage}
                                totalPages={totalPages}
                                pageSize={pageSize}
                                totalItems={totalItems}
                                onPageChange={setCurrentPage}
                                onPageSizeChange={setPageSize}
                                pageSizeOptions={[50, 100, 200, 500]}
                            />
                        </div>
                    )}

                    {/* Financial Breakdown */}
                    <div
                        style={{
                            background: "#f8fafc",
                            border: "1px solid #e2e8f0",
                            borderRadius: "6px",
                            padding: "12px 14px",
                            fontSize: "0.85rem",
                        }}
                    >
                        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "4px", color: "#475569" }}>
                            <span>Subtotal (Total MRP):</span>
                            <span>₹{totalMrp.toFixed(2)}</span>
                        </div>

                        {totalSavings > 0 && (
                            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "4px", color: "#059669", fontWeight: 600 }}>
                                <span>Discount / Savings:</span>
                                <span>- ₹{totalSavings.toFixed(2)}</span>
                            </div>
                        )}

                        {(sale.tax_amount || 0) > 0 && (
                            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "4px", color: "#64748b" }}>
                                <span>GST (Inclusive):</span>
                                <span>₹{(sale.tax_amount || 0).toFixed(2)}</span>
                            </div>
                        )}

                        <div
                            style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                paddingTop: "8px",
                                marginTop: "6px",
                                borderTop: "1px solid #cbd5e1",
                                fontSize: "1.15rem",
                                fontWeight: 700,
                                color: "#0f172a",
                            }}
                        >
                            <span>Grand Total:</span>
                            <span style={{ color: "#2563eb" }}>₹{sale.grand_total.toFixed(2)}</span>
                        </div>

                        {sale.paid_amount !== undefined && (
                            <div
                                style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    marginTop: "6px",
                                    fontSize: "0.82rem",
                                    color: "#1e3a5f",
                                    fontWeight: 600,
                                }}
                            >
                                <span>Total Paid:</span>
                                <span>₹{sale.paid_amount.toFixed(2)}</span>
                            </div>
                        )}

                        {sale.cash_paid !== undefined && sale.cash_paid > 0 && (
                            <div style={{ display: "flex", justifyContent: "space-between", marginTop: "2px", color: "#64748b", fontSize: "0.8rem" }}>
                                <span>• Cash:</span>
                                <span>₹{sale.cash_paid.toFixed(2)}</span>
                            </div>
                        )}

                        {sale.upi_paid !== undefined && sale.upi_paid > 0 && (
                            <div style={{ display: "flex", justifyContent: "space-between", marginTop: "2px", color: "#64748b", fontSize: "0.8rem" }}>
                                <span>• UPI:</span>
                                <span>₹{sale.upi_paid.toFixed(2)}</span>
                            </div>
                        )}

                        {sale.due_amount !== undefined && sale.due_amount > 0 && (
                            <div
                                style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    marginTop: "4px",
                                    color: "#b91c1c",
                                    fontWeight: 700,
                                    fontSize: "0.85rem",
                                }}
                            >
                                <span>Remaining Balance (Due):</span>
                                <span>₹{sale.due_amount.toFixed(2)}</span>
                            </div>
                        )}

                        {customerPoints !== null && (
                            <div
                                style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    marginTop: "4px",
                                    color: "#0369a1",
                                    fontWeight: 700,
                                    fontSize: "0.85rem",
                                }}
                            >
                                <span>Total Points:</span>
                                <span>{customerPoints}</span>
                            </div>
                        )}
                    </div>

                    {/* Scannable Invoice Barcode (EAN-13) */}
                    {sale.invoice_no && (
                        <div
                            style={{
                                marginTop: "12px",
                                padding: "10px",
                                background: "#ffffff",
                                borderRadius: "6px",
                                border: "1px solid #e2e8f0",
                                textAlign: "center",
                            }}
                        >
                            <div
                                dangerouslySetInnerHTML={{
                                    __html: generateEan13Svg(invoiceBarcodeDigits, {
                                        height: 52,
                                        moduleWidth: 2.0,
                                        align: "center",
                                        showText: false,
                                    }),
                                }}
                                style={{ display: "inline-block" }}
                            />
                            <div
                                style={{
                                    marginTop: "6px",
                                    fontSize: "0.9rem",
                                    fontWeight: 700,
                                    color: "#0f172a",
                                    fontFamily: "monospace",
                                    letterSpacing: "1.5px",
                                }}
                            >
                                Barcode: {invoiceBarcodeDigits}
                            </div>
                            <div
                                style={{
                                    marginTop: "2px",
                                    fontSize: "0.78rem",
                                    color: "#64748b",
                                    fontFamily: "monospace",
                                }}
                            >
                                Invoice #{sale.invoice_no}
                            </div>

                            {receiptQr && (
                                <div
                                    style={{
                                        marginTop: "12px",
                                        paddingTop: "12px",
                                        borderTop: "1px dashed #cbd5e1",
                                    }}
                                >
                                    <div
                                        style={{
                                            fontSize: "0.74rem",
                                            fontWeight: 700,
                                            color: "#0f172a",
                                            letterSpacing: "0.6px",
                                            marginBottom: "6px",
                                        }}
                                    >
                                        {receiptQr.title}
                                    </div>
                                    <div
                                        dangerouslySetInnerHTML={{
                                            __html: generateQrSvg(receiptQr.qrText, {
                                                size: 128,
                                                margin: 2,
                                            }),
                                        }}
                                        style={{ display: "inline-block" }}
                                    />
                                    <div
                                        style={{
                                            marginTop: "6px",
                                            fontSize: "0.78rem",
                                            fontWeight: 600,
                                            color: "#1e293b",
                                            fontFamily: "monospace",
                                        }}
                                    >
                                        {receiptQr.subtitle}
                                    </div>
                                    <div
                                        style={{
                                            marginTop: "2px",
                                            fontSize: "0.74rem",
                                            color: "#64748b",
                                        }}
                                    >
                                        {receiptQr.caption}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Action Buttons: Close, System Print, Print Bill */}
                <div
                    className="form-actions"
                    style={{
                        padding: "12px 16px",
                        borderTop: "1px solid #e2e8f0",
                        display: "flex",
                        justifyContent: "flex-end",
                        gap: "10px",
                        background: "#ffffff",
                    }}
                >
                    <button
                        type="button"
                        className="btn secondary-btn"
                        onClick={onClose}
                        disabled={printStatus.type === "printing"}
                    >
                        Close
                    </button>
                    <button
                        type="button"
                        className="btn secondary-btn"
                        onClick={() => triggerSystemReceiptPrint()}
                        disabled={printStatus.type === "printing"}
                        title="Open system printer dialog directly"
                        style={{ fontWeight: 600 }}
                    >
                        🖨️ System Print
                    </button>
                    <button
                        type="button"
                        className="btn primary-btn"
                        onClick={handlePrint}
                        disabled={printStatus.type === "printing"}
                        style={{ fontWeight: 700 }}
                    >
                        {printStatus.type === "printing" ? "⏳ Printing..." : "🖨️ Print Bill"}
                    </button>
                </div>

                {/* Printable Thermal Receipt (Portaled to body for isolated @media print) */}
                {typeof document !== "undefined" &&
                    createPortal(
                        <div className="thermal-print-portal">
                            <div className="thermal-receipt-paper" style={{ display: "none" }}>
                    {/* Store Header */}
                    <div style={{ textAlign: "center", marginBottom: "4px" }}>
                        <div style={{ fontSize: "13pt", fontWeight: "bold", textTransform: "uppercase" }}>
                            {storeInfo?.name || "RETAIL POS"}
                        </div>
                        {storeInfo?.gstin && (
                            <div style={{ fontSize: "8.5pt", fontWeight: "bold" }}>
                                GST NO: {storeInfo.gstin}
                            </div>
                        )}
                        {storeInfo?.address && (
                            <div style={{ fontSize: "8.5pt", lineHeight: 1.2 }}>
                                {storeInfo.address}
                            </div>
                        )}
                        {storeInfo?.phone && (
                            <div style={{ fontSize: "8.5pt" }}>
                                Phone: {storeInfo.phone}
                            </div>
                        )}
                        {storeInfo?.fssai && (
                            <div style={{ fontSize: "8.5pt" }}>
                                FSSAI: {storeInfo.fssai}
                            </div>
                        )}
                    </div>

                    <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />

                    {/* Invoice Metadata */}
                    <div style={{ fontSize: "8.5pt", display: "flex", justifyContent: "space-between" }}>
                        <span>Inv: #{sale.invoice_no}</span>
                        <span>{formatTo12Hour(sale.created_at, sale.invoice_no)}</span>
                    </div>
                    <div style={{ fontSize: "8.5pt", display: "flex", justifyContent: "space-between" }}>
                        <span>Customer: {sale.customer_name || "Walk-in Customer"}</span>
                        {sale.customer_phone && <span>Mob: {sale.customer_phone}</span>}
                    </div>
                    {sale.customer_address && (
                        <div style={{ fontSize: "8pt" }}>
                            Addr: {sale.customer_address}
                        </div>
                    )}
                    <div style={{ fontSize: "8.5pt", display: "flex", justifyContent: "space-between" }}>
                        <span>Payment: {sale.payment_mode || "Cash"}</span>
                        <span>Items: {totalItems} ({totalQty} pcs)</span>
                    </div>

                    <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />

                    {/* Items List */}
                    <table style={{ width: "100%", fontSize: "8.5pt", borderCollapse: "collapse", textAlign: "left" }}>
                        <thead>
                            <tr style={{ borderBottom: "1px solid #000" }}>
                                <th style={{ width: "50%", padding: "2px 0" }}>ITEM</th>
                                <th style={{ width: "14%", textAlign: "center", padding: "2px 0" }}>QTY</th>
                                <th style={{ width: "18%", textAlign: "right", padding: "2px 0" }}>RATE</th>
                                <th style={{ width: "18%", textAlign: "right", padding: "2px 0" }}>AMT</th>
                            </tr>
                        </thead>
                        <tbody>
                            {items.map((item, idx) => (
                                <tr key={idx} style={{ verticalAlign: "top" }}>
                                    <td style={{ padding: "2px 0", wordBreak: "break-word" }}>
                                        {item.product_name}
                                    </td>
                                    <td style={{ textAlign: "center", padding: "2px 0" }}>
                                        {item.quantity}
                                    </td>
                                    <td style={{ textAlign: "right", padding: "2px 0" }}>
                                        {item.price.toFixed(2)}
                                    </td>
                                    <td style={{ textAlign: "right", padding: "2px 0", fontWeight: "bold" }}>
                                        {item.total_price.toFixed(2)}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>

                    <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />

                    {/* Financial Summary */}
                    <div style={{ fontSize: "8.5pt", lineHeight: 1.4 }}>
                        <div style={{ display: "flex", justifyContent: "space-between" }}>
                            <span>Subtotal (Total MRP):</span>
                            <span>Rs. {totalMrp.toFixed(2)}</span>
                        </div>
                        {totalSavings > 0 && (
                            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: "bold" }}>
                                <span>Total Savings / Discount:</span>
                                <span>- Rs. {totalSavings.toFixed(2)}</span>
                            </div>
                        )}
                        {(sale.tax_amount || 0) > 0 && (
                            <div style={{ display: "flex", justifyContent: "space-between" }}>
                                <span>GST (Inclusive):</span>
                                <span>Rs. {(sale.tax_amount || 0).toFixed(2)}</span>
                            </div>
                        )}
                        <div style={{ borderTop: "1px solid #000", borderBottom: "1px solid #000", margin: "3px 0", padding: "3px 0", display: "flex", justifyContent: "space-between", fontSize: "11pt", fontWeight: "bold" }}>
                            <span>NET PAYABLE:</span>
                            <span>Rs. {sale.grand_total.toFixed(2)}</span>
                        </div>
                        {sale.paid_amount !== undefined && sale.paid_amount > 0 && (
                            <div style={{ display: "flex", justifyContent: "space-between" }}>
                                <span>Paid Amount:</span>
                                <span>Rs. {sale.paid_amount.toFixed(2)}</span>
                            </div>
                        )}
                        {sale.cash_paid !== undefined && sale.cash_paid > 0 && (
                            <div style={{ display: "flex", justifyContent: "space-between", paddingLeft: "8px", fontSize: "8pt" }}>
                                <span>• Cash:</span>
                                <span>Rs. {sale.cash_paid.toFixed(2)}</span>
                            </div>
                        )}
                        {sale.upi_paid !== undefined && sale.upi_paid > 0 && (
                            <div style={{ display: "flex", justifyContent: "space-between", paddingLeft: "8px", fontSize: "8pt" }}>
                                <span>• UPI:</span>
                                <span>Rs. {sale.upi_paid.toFixed(2)}</span>
                            </div>
                        )}
                        {sale.due_amount !== undefined && sale.due_amount > 0 && (
                            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: "bold" }}>
                                <span>Remaining Due:</span>
                                <span>Rs. {sale.due_amount.toFixed(2)}</span>
                            </div>
                        )}
                        {customerPoints !== null && (
                            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: "bold" }}>
                                <span>Total Points:</span>
                                <span>{customerPoints}</span>
                            </div>
                        )}
                    </div>

                    <div style={{ borderTop: "1px dashed #000", margin: "6px 0 4px 0" }} />

                    {/* Footer Notes */}
                    <div style={{ textAlign: "center", fontSize: "8pt", lineHeight: 1.3 }}>
                        <div>{storeInfo?.receipt_footer || "Thank you for shopping with us!"}</div>
                        <div>{storeInfo?.return_policy || "Exchange within 7 days with original invoice."}</div>
                        <div style={{ marginTop: "2px", fontWeight: "bold" }}>*** HAVE A NICE DAY ***</div>
                    </div>

                    {storeInfo?.show_barcode !== false && sale.invoice_no && (
                        <div style={{ textAlign: "center", marginTop: "6px" }}>
                            <div
                                dangerouslySetInnerHTML={{
                                    __html: generateEan13Svg(invoiceBarcodeDigits, {
                                        height: 44,
                                        moduleWidth: 1.7,
                                        align: "center",
                                        showText: false,
                                    }),
                                }}
                                style={{ display: "inline-block" }}
                            />
                            <div style={{ fontSize: "9pt", fontWeight: "bold", fontFamily: "monospace", marginTop: "3px" }}>
                                Barcode: {invoiceBarcodeDigits}
                            </div>
                            <div style={{ fontSize: "7.5pt", fontFamily: "monospace" }}>
                                Invoice #{sale.invoice_no}
                            </div>
                        </div>
                    )}

                    {receiptQr && (
                        <div style={{ textAlign: "center", marginTop: "8px" }}>
                            <div style={{ fontSize: "8pt", fontWeight: "bold", marginBottom: "4px" }}>
                                {receiptQr.title}
                            </div>
                            <div
                                dangerouslySetInnerHTML={{
                                    __html: generateQrSvg(receiptQr.qrText, {
                                        size: 118,
                                        margin: 2,
                                    }),
                                }}
                                style={{ display: "inline-block" }}
                            />
                            <div style={{ fontSize: "7.5pt", fontWeight: "bold", fontFamily: "monospace", marginTop: "3px" }}>
                                {receiptQr.subtitle}
                            </div>
                            <div style={{ fontSize: "7.5pt" }}>
                                {receiptQr.caption}
                            </div>
                            <div style={{ fontSize: "7pt", marginTop: "3px" }}>
                                Powered by Retail POS
                            </div>
                        </div>
                    )}
                            </div>
                        </div>,
                        document.body
                    )}
            </div>
        </div>
    );
};