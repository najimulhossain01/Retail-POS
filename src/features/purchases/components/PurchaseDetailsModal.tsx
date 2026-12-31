import React, { useEffect, useState } from 'react';
import { FileText, Printer } from 'lucide-react';
import { PurchaseOrder, PurchaseItem } from '../../../types/purchase';
import { fetchPurchaseItems } from '../services/purchaseService';
import { cleanupReceiptPrintSnapshot } from '../../../utils/receiptPrint';

interface PurchaseDetailsModalProps {
  order: PurchaseOrder | null;
  onClose: () => void;
  onToggleStatus?: (order: PurchaseOrder) => void;
  onDelete?: (order: PurchaseOrder) => void;
}

export const PurchaseDetailsModal: React.FC<PurchaseDetailsModalProps> = ({
  order,
  onClose,
  onToggleStatus,
  onDelete,
}) => {
  const [items, setItems] = useState<PurchaseItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (order?.id) {
      setLoading(true);
      fetchPurchaseItems(order.id)
        .then(setItems)
        .catch(console.error)
        .finally(() => setLoading(false));
    }
  }, [order]);

  if (!order) return null;

  const handlePrint = () => {
    cleanupReceiptPrintSnapshot();
    window.print();
  };

  const totalQty = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const totalAmount = items.reduce((sum, item) => sum + (Number(item.subtotal) || 0), 0) || order.total_amount;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '880px', width: '92vw', maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}
      >
        <div className="modal-header">
          <div>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <FileText size={20} color="#0284c7" />
              Inward Procurement Invoice: {order.invoice_no}
            </h2>
            <div className="hint-text">
              Recorded on {order.purchase_date} • Vendor: {order.supplier_name}
            </div>
          </div>
          <button className="close-btn" type="button" onClick={onClose}>
            ✕
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px' }}>
          {/* Header Summary Cards */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: '12px',
              backgroundColor: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '6px',
              padding: '12px 16px',
              marginBottom: '16px',
            }}
          >
            <div>
              <div style={{ fontSize: '0.72rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>
                Distributor / Vendor
              </div>
              <div style={{ fontSize: '0.95rem', fontWeight: 700, color: '#0f172a' }}>
                {order.supplier_name}
              </div>
              {order.contact_no && (
                <div style={{ fontSize: '0.8rem', color: '#334155', marginTop: 2 }}>
                  Phone: <strong>{order.contact_no}</strong>
                </div>
              )}
              {order.gst_no && (
                <div style={{ fontSize: '0.8rem', color: '#334155' }}>
                  GSTIN: <span className="barcode-tag" style={{ padding: '1px 5px' }}>{order.gst_no}</span>
                </div>
              )}
            </div>

            <div>
              <div style={{ fontSize: '0.72rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>
                Invoice Information
              </div>
              <div style={{ fontSize: '0.84rem', color: '#0f172a', marginTop: 2 }}>
                Invoice / PO: <strong>{order.invoice_no}</strong>
              </div>
              <div style={{ fontSize: '0.84rem', color: '#0f172a', marginTop: 2 }}>
                Purchase Date: <strong>{order.purchase_date}</strong>
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.72rem', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>
                Inward Status
              </div>
              <div style={{ marginTop: 4 }}>
                <span
                  className={`stock-status-badge ${order.status === 'Received' ? 'new-stock' : 'old-stock'}`}
                  style={{ fontSize: '0.8rem', padding: '3px 9px', borderRadius: '4px', fontWeight: 700 }}
                >
                  {order.status.toUpperCase()}
                </span>
              </div>
              {order.notes && (
                <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: 6, fontStyle: 'italic' }}>
                  "{order.notes}"
                </div>
              )}
            </div>
          </div>

          {/* Line items table */}
          <div>
            <h3 style={{ fontSize: '0.88rem', fontWeight: 700, color: '#0f172a', margin: '0 0 8px' }}>
              Procured Line Items ({items.length} Products)
            </h3>

            {loading ? (
              <div style={{ textAlign: 'center', padding: '32px', color: '#64748b' }}>
                Loading line items...
              </div>
            ) : items.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '24px', color: '#64748b', border: '1px dashed #cbd5e1' }}>
                No line items found for this purchase record.
              </div>
            ) : (
              <div className="table-responsive">
                <table className="product-table" style={{ fontSize: '0.82rem' }}>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Product Name</th>
                      <th>Barcode</th>
                      <th>Batch No</th>
                      <th style={{ textAlign: 'center' }}>Units</th>
                      <th style={{ textAlign: 'right' }}>Purchase Cost</th>
                      <th style={{ textAlign: 'right' }}>Selling Price</th>
                      <th style={{ textAlign: 'center' }}>GST Rate</th>
                      <th style={{ textAlign: 'right' }}>Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, idx) => (
                      <tr key={item.id || idx}>
                        <td style={{ color: '#94a3b8' }}>{idx + 1}</td>
                        <td className="font-semibold">{item.product_name}</td>
                        <td>
                          {item.barcode ? <span className="barcode-tag">{item.barcode}</span> : '—'}
                        </td>
                        <td>{item.batch_no || '—'}</td>
                        <td style={{ textAlign: 'center', fontWeight: 700 }}>{item.quantity}</td>
                        <td style={{ textAlign: 'right' }}>₹{Number(item.purchase_price).toFixed(2)}</td>
                        <td style={{ textAlign: 'right' }}>₹{Number(item.selling_price).toFixed(2)}</td>
                        <td style={{ textAlign: 'center' }}>{item.gst_rate || 0}%</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }} className="price-tag">
                          ₹{Number(item.subtotal).toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr style={{ background: '#f8fafc', fontWeight: 800 }}>
                      <td colSpan={4} style={{ textAlign: 'right' }}>
                        TOTAL SUMMARY:
                      </td>
                      <td style={{ textAlign: 'center' }}>{totalQty} Units</td>
                      <td colSpan={3}></td>
                      <td style={{ textAlign: 'right', color: '#0f172a', fontSize: '0.95rem' }}>
                        ₹{Number(totalAmount).toFixed(2)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <div>
            {onDelete && (
              <button
                type="button"
                className="btn-icon delete-btn"
                onClick={() => onDelete(order)}
                style={{ padding: '6px 12px', fontSize: '0.82rem' }}
              >
                Delete Purchase
              </button>
            )}
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className="btn secondary-btn"
              onClick={handlePrint}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Printer size={15} /> Print Invoice Slip
            </button>
            {onToggleStatus && order.status === 'Pending' && (
              <button
                type="button"
                className="btn primary-btn"
                onClick={() => onToggleStatus(order)}
                style={{ display: 'flex', alignItems: 'center', gap: 6 }}
              >
                Mark as Received (Add to Stock)
              </button>
            )}
            <button type="button" className="btn secondary-btn" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
