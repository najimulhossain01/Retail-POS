import React, { useEffect, useState } from 'react';
import { ReceiptText, Download, Printer, AlertCircle, CheckCircle2 } from 'lucide-react';
import { InvoiceGstRow } from '../../../types/reports';
import { exportToCSV } from '../../../utils/exportUtils';

interface InvoiceGstDrilldownModalProps {
  invoice: InvoiceGstRow | null;
  onClose: () => void;
  onOpenReceipt: (saleId: number, invoiceNo: string) => Promise<boolean>;
  loadingReceipt?: boolean;
}

function formatInr(amount: number): string {
  return Number(amount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const InvoiceGstDrilldownModal: React.FC<InvoiceGstDrilldownModalProps> = ({
  invoice,
  onClose,
  onOpenReceipt,
  loadingReceipt = false,
}) => {
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isOpeningReceipt, setIsOpeningReceipt] = useState(false);

  useEffect(() => {
    setExportNotice(null);
    setActionError(null);
    setIsOpeningReceipt(false);
  }, [invoice?.invoiceNo, invoice?.saleId]);

  useEffect(() => {
    if (!invoice) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isOpeningReceipt && !loadingReceipt) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [invoice, onClose, isOpeningReceipt, loadingReceipt]);

  if (!invoice) return null;

  const isBusy = isOpeningReceipt || loadingReceipt;

  const handleExportInvoiceCsv = () => {
    setActionError(null);
    try {
      const itemsToExport =
        invoice.lineItems && invoice.lineItems.length > 0
          ? invoice.lineItems
          : [
              {
                productName: 'Invoice Tax Summary',
                barcode: '',
                hsnCode: 'UNSPECIFIED',
                gstRate: invoice.gstRates[0] ?? 0,
                quantity: invoice.itemCount || 1,
                unitPrice: invoice.grossTotal,
                taxableValue: invoice.taxableValue,
                cgst: invoice.cgst,
                sgst: invoice.sgst,
                totalTax: invoice.totalTax,
                grossTotal: invoice.grossTotal,
              },
            ];

      const rows = itemsToExport.map((item, idx) => ({
        '#': idx + 1,
        'Invoice No': invoice.invoiceNo,
        Date: invoice.dateStr,
        Customer: invoice.customerName,
        'Product Name': item.productName,
        Barcode: item.barcode,
        'HSN Code': item.hsnCode,
        Qty: item.quantity,
        'Effective Rate (INR)': item.unitPrice.toFixed(2),
        'GST Slab (%)': item.gstRate,
        'Taxable Value (INR)': item.taxableValue.toFixed(2),
        'CGST (INR)': item.cgst.toFixed(2),
        'SGST (INR)': item.sgst.toFixed(2),
        'Total GST (INR)': item.totalTax.toFixed(2),
        'Line Total (INR)': item.grossTotal.toFixed(2),
      }));

      const fileName = `GST_Audit_${invoice.invoiceNo.replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`;
      exportToCSV(rows, fileName);
      setExportNotice(`Exported ${rows.length} line item(s) to ${fileName}`);
      setTimeout(() => {
        setExportNotice((prev) => (prev && prev.includes(fileName) ? null : prev));
      }, 4500);
    } catch (err: any) {
      setActionError(err?.message || 'Failed to export invoice CSV.');
    }
  };

  const handleReceiptClick = async () => {
    if (isBusy) return;
    setActionError(null);
    setIsOpeningReceipt(true);
    try {
      const opened = await onOpenReceipt(invoice.saleId, invoice.invoiceNo);
      if (!opened) {
        setActionError(
          `Could not locate thermal receipt record for invoice "${invoice.invoiceNo}".`
        );
      }
    } catch (err: any) {
      setActionError(err?.message || 'Failed to load thermal receipt.');
    } finally {
      setIsOpeningReceipt(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => !isBusy && onClose()}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: '960px',
          width: '94vw',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div className="modal-header">
          <div>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <ReceiptText size={20} color="#154273" />
              Invoice Tax Audit: {invoice.invoiceNo}
            </h2>
            <div className="hint-text">
              Billed on {invoice.dateStr} • Itemized HSN & GST Slab Breakdown
            </div>
          </div>
          <button
            className="close-btn"
            type="button"
            onClick={onClose}
            disabled={isBusy}
            title="Close Invoice Tax Audit"
          >
            ✕
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px' }}>
          {actionError && (
            <div className="error-banner" style={{ marginBottom: 12 }}>
              <AlertCircle size={15} />
              <span>{actionError}</span>
            </div>
          )}

          {exportNotice && (
            <div
              style={{
                marginBottom: 12,
                padding: '8px 12px',
                backgroundColor: '#ecfdf5',
                border: '1px solid #6ee7b7',
                borderRadius: 4,
                fontSize: '0.82rem',
                fontWeight: 600,
                color: '#065f46',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <CheckCircle2 size={15} />
              <span>{exportNotice}</span>
            </div>
          )}

          {/* Transaction Header Summary */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
              gap: '12px',
              backgroundColor: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: '6px',
              padding: '12px 16px',
              marginBottom: '14px',
            }}
          >
            <div>
              <div style={{ fontSize: '0.72rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>
                Customer Details
              </div>
              <div style={{ fontSize: '0.92rem', fontWeight: 700, color: '#0f172a', marginTop: 3 }}>
                {invoice.customerName}
              </div>
              {invoice.customerPhone && (
                <div style={{ fontSize: '0.8rem', color: '#475569', marginTop: 2 }}>{invoice.customerPhone}</div>
              )}
            </div>

            <div>
              <div style={{ fontSize: '0.72rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>
                Payment & Units
              </div>
              <div style={{ fontSize: '0.86rem', color: '#0f172a', marginTop: 3 }}>
                Mode: <strong>{invoice.paymentMode}</strong>
              </div>
              <div style={{ fontSize: '0.82rem', color: '#475569', marginTop: 2 }}>
                Total Sold: <strong>{invoice.itemCount} unit(s)</strong>
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.72rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>
                Taxable & GST Split
              </div>
              <div style={{ fontSize: '0.86rem', color: '#0f172a', marginTop: 3 }}>
                Taxable: <strong>₹{formatInr(invoice.taxableValue)}</strong>
              </div>
              <div style={{ fontSize: '0.82rem', color: '#055e37', fontWeight: 600, marginTop: 2 }}>
                CGST: ₹{formatInr(invoice.cgst)} | SGST: ₹{formatInr(invoice.sgst)}
              </div>
            </div>

            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.72rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>
                Invoice Grand Total
              </div>
              <div style={{ fontSize: '1.22rem', fontWeight: 800, color: '#1d4ed8', marginTop: 2 }}>
                ₹{formatInr(invoice.grossTotal)}
              </div>
              <div style={{ fontSize: '0.8rem', color: '#055e37', fontWeight: 700 }}>
                Total GST: ₹{formatInr(invoice.totalTax)}
              </div>
            </div>
          </div>

          {invoice.hasAdjustedTotal && (
            <div
              style={{
                marginBottom: '12px',
                padding: '8px 12px',
                backgroundColor: '#eff6ff',
                border: '1px solid #bfdbfe',
                borderRadius: '4px',
                fontSize: '0.8rem',
                color: '#1e40af',
              }}
            >
              Line amounts on this bill were proportionally reconciled to match the final net invoice total (₹
              {formatInr(invoice.grossTotal)}) after invoice-level adjustment or return.
            </div>
          )}

          {/* Itemized Tax Table */}
          <div style={{ backgroundColor: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '12px' }}>
            <h3 style={{ fontSize: '0.88rem', fontWeight: 700, color: '#0f172a', margin: '0 0 10px' }}>
              Line-Item Tax Breakdown ({invoice.lineItems.length} Item Line{invoice.lineItems.length === 1 ? '' : 's'})
            </h3>

            <div className="table-responsive">
              <table className="product-table" style={{ fontSize: '0.82rem' }}>
                <thead>
                  <tr>
                    <th style={{ width: '36px' }}>#</th>
                    <th>Product Name</th>
                    <th>HSN Code</th>
                    <th style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>Qty</th>
                    <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>Unit Rate (₹)</th>
                    <th style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>GST %</th>
                    <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>Taxable (₹)</th>
                    <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>CGST (₹)</th>
                    <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>SGST (₹)</th>
                    <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>Total GST (₹)</th>
                    <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>Line Total (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.lineItems.length === 0 ? (
                    <tr>
                      <td colSpan={11} style={{ textAlign: 'center', padding: '20px', color: '#64748b' }}>
                        No line items recorded for this invoice.
                      </td>
                    </tr>
                  ) : (
                    invoice.lineItems.map((item, idx) => (
                      <tr key={`${item.productName}-${idx}`}>
                        <td style={{ color: '#94a3b8' }}>{idx + 1}</td>
                        <td>
                          <div className="font-semibold" style={{ color: '#0f172a' }}>
                            {item.productName}
                          </div>
                          {item.barcode && (
                            <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                              {item.barcode}
                            </div>
                          )}
                        </td>
                        <td>
                          <span className="barcode-tag">{item.hsnCode}</span>
                        </td>
                        <td style={{ textAlign: 'center', fontWeight: 600 }}>{item.quantity}</td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>₹{formatInr(item.unitPrice)}</td>
                        <td style={{ textAlign: 'center', fontWeight: 700, whiteSpace: 'nowrap' }}>{item.gstRate}%</td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>₹{formatInr(item.taxableValue)}</td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>₹{formatInr(item.cgst)}</td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>₹{formatInr(item.sgst)}</td>
                        <td style={{ textAlign: 'right', color: '#055e37', fontWeight: 600, whiteSpace: 'nowrap' }}>
                          ₹{formatInr(item.totalTax)}
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }} className="price-tag">
                          ₹{formatInr(item.grossTotal)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr style={{ background: '#eef4fb', fontWeight: 800 }}>
                    <td colSpan={3} style={{ textAlign: 'right' }}>
                      INVOICE TAX SUMMARY:
                    </td>
                    <td style={{ textAlign: 'center' }}>{invoice.itemCount}</td>
                    <td colSpan={2}></td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>₹{formatInr(invoice.taxableValue)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>₹{formatInr(invoice.cgst)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>₹{formatInr(invoice.sgst)}</td>
                    <td style={{ textAlign: 'right', color: '#055e37', whiteSpace: 'nowrap' }}>
                      ₹{formatInr(invoice.totalTax)}
                    </td>
                    <td style={{ textAlign: 'right', color: '#1d4ed8', whiteSpace: 'nowrap' }}>
                      ₹{formatInr(invoice.grossTotal)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>

        {/* Sticky Bottom-Right Action Footer */}
        <div
          className="modal-footer"
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: '10px',
            padding: '12px 20px',
            borderTop: '1px solid #cbd5e1',
            backgroundColor: '#ffffff',
            flexShrink: 0,
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            className="btn secondary-btn"
            onClick={handleExportInvoiceCsv}
            disabled={isBusy}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}
          >
            <Download size={14} />
            Export Invoice Tax CSV
          </button>

          <button
            type="button"
            className="btn primary-btn"
            disabled={isBusy}
            onClick={handleReceiptClick}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}
          >
            <Printer size={14} />
            {isBusy ? 'Loading Receipt...' : 'Open Thermal Receipt / Reprint'}
          </button>

          <button
            type="button"
            className="btn secondary-btn"
            onClick={onClose}
            disabled={isBusy}
            style={{ whiteSpace: 'nowrap' }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
