import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Plus, Search, Download, Eye, CheckCircle, CheckCircle2, Trash2, Truck, AlertCircle } from 'lucide-react';
import { PurchaseOrder, CreatePurchaseInput } from '../../../types/purchase';
import {
  fetchPurchases,
  createPurchase,
  updatePurchaseStatus,
  deletePurchase,
} from '../services/purchaseService';
import { NewPurchaseModal } from '../components/NewPurchaseModal';
import { PurchaseDetailsModal } from '../components/PurchaseDetailsModal';
import { useDbRefresh } from '../../../hooks/useDbRefresh';
import { exportToCSV } from '../../../utils/exportUtils';

type PurchaseFilterTab = 'all' | 'received' | 'pending';

export function PurchasesPage() {
  const [purchases, setPurchases] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const exportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Filters & Search
  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<PurchaseFilterTab>('all');

  // Modals state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<PurchaseOrder | null>(null);

  // Load purchase orders from SQLite
  const loadPurchases = useCallback(async () => {
    try {
      setError(null);
      const data = await fetchPurchases();
      setPurchases(data);
    } catch (err: any) {
      console.error('[PurchasesPage] Failed to load purchases:', err);
      setError(err?.message || 'Failed to load procurement records from database.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPurchases();
    return () => {
      if (exportTimerRef.current) {
        clearTimeout(exportTimerRef.current);
      }
    };
  }, [loadPurchases]);

  // Reactive DB refresh hook
  useDbRefresh(loadPurchases, 2500);

  // Derived Summary Statistics
  const stats = useMemo(() => {
    let totalOutflow = 0;
    let totalReceivedUnits = 0;
    let pendingCount = 0;
    let receivedCount = 0;

    for (const p of purchases) {
      totalOutflow += p.total_amount || 0;
      if (p.status === 'Pending') {
        pendingCount++;
      } else if (p.status === 'Received') {
        receivedCount++;
        totalReceivedUnits += p.item_count || 0;
      }
    }

    return {
      totalOrders: purchases.length,
      totalOutflow,
      totalReceivedUnits,
      pendingCount,
      receivedCount,
    };
  }, [purchases]);

  // Filtered purchases
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return purchases.filter((p) => {
      // Tab filter
      if (filterTab === 'received' && p.status !== 'Received') return false;
      if (filterTab === 'pending' && p.status !== 'Pending') return false;

      // Text query
      if (q) {
        const matchInvoice = (p.invoice_no || '').toLowerCase().includes(q);
        const matchSupplier = (p.supplier_name || '').toLowerCase().includes(q);
        const matchPhone = (p.contact_no || '').includes(q);
        const matchGst = (p.gst_no || '').toLowerCase().includes(q);
        return matchInvoice || matchSupplier || matchPhone || matchGst;
      }

      return true;
    });
  }, [purchases, search, filterTab]);

  // Create Inward Order Handler
  const handleSavePurchase = async (payload: CreatePurchaseInput) => {
    await createPurchase(payload);
    await loadPurchases();
  };

  // Mark Pending Order as Received (increments inventory stock)
  const handleReceiveOrder = async (order: PurchaseOrder) => {
    const confirmed = window.confirm(
      `Mark PO "${order.invoice_no}" as Received?\n\nThis will automatically add ${order.item_count} items to your inventory stock.`
    );
    if (!confirmed) return;

    try {
      await updatePurchaseStatus(order.id, 'Received');
      if (selectedOrder && String(selectedOrder.id) === String(order.id)) {
        setSelectedOrder((prev) => (prev ? { ...prev, status: 'Received' } : null));
      }
      await loadPurchases();
    } catch (err: any) {
      console.error('Receive order error:', err);
      alert(err?.message || 'Failed to update order status.');
    }
  };

  // Delete Purchase Handler
  const handleDeletePurchase = async (order: PurchaseOrder) => {
    const confirmed = window.confirm(
      `Are you sure you want to delete purchase "${order.invoice_no}" from ${order.supplier_name}?\n\nThis action cannot be undone.`
    );
    if (!confirmed) return;

    try {
      await deletePurchase(order.id);
      if (selectedOrder && String(selectedOrder.id) === String(order.id)) {
        setSelectedOrder(null);
      }
      await loadPurchases();
    } catch (err: any) {
      console.error('Delete purchase error:', err);
      alert(err?.message || 'Failed to delete purchase record.');
    }
  };

  // Export Purchase Records to CSV
  const handleExportCsv = () => {
    if (filtered.length === 0) return;

    const exportRows = filtered.map((p) => ({
      'PO Number': p.invoice_no || '',
      'Supplier Name': p.supplier_name || '',
      'Contact Phone': p.contact_no || '',
      'Supplier GSTIN': p.gst_no || '',
      'Purchase Date': p.purchase_date || '',
      'Total Units': Number(p.item_count) || 0,
      'Invoice Amount (INR)': (Number(p.total_amount) || 0).toFixed(2),
      'Inward Status': p.status || '',
      Notes: p.notes || '',
    }));

    const now = new Date();
    const localDateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const filename = `Purchase_Register_${localDateStr}`;
    exportToCSV(exportRows, filename);
    setExportMessage(`Exported ${exportRows.length} purchase order(s) to ${filename}.csv`);
    if (exportTimerRef.current) {
      clearTimeout(exportTimerRef.current);
    }
    exportTimerRef.current = setTimeout(() => setExportMessage(null), 5000);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {/* Top Stat Summary Cards */}
      <div className="stats-grid">
        <div className="stat-card">
          <span className="stat-label">Total Inward Bills</span>
          <span className="stat-value">{stats.totalOrders} Orders</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Total Procurement Outflow</span>
          <span className="stat-value" style={{ color: '#0f3e6d' }}>
            ₹{stats.totalOutflow.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Stock Units Inwarded</span>
          <span className="stat-value" style={{ color: '#16a34a' }}>
            {stats.totalReceivedUnits} Units
          </span>
        </div>
        <div className="stat-card" style={stats.pendingCount > 0 ? { borderLeft: '3px solid #f59e0b' } : undefined}>
          <span className="stat-label">Pending Deliveries</span>
          <span className="stat-value" style={{ color: stats.pendingCount > 0 ? '#b45309' : '#64748b' }}>
            {stats.pendingCount} Orders
          </span>
        </div>
      </div>

      {/* Main Table Card */}
      <div className="card list-card" style={{ flex: 1, padding: 14, display: 'flex', flexDirection: 'column' }}>
        {/* Header Title & Actions */}
        <div className="list-header" style={{ marginBottom: 12 }}>
          <div>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}>
              <Truck size={18} color="#0f3e6d" />
              Vendor Inward & Procurement History
            </h2>
            <div className="hint-text">
              Direct procurement records, stock inward receipts, and distributor accounts
            </div>
          </div>

          <div className="list-actions" style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn secondary-btn"
              onClick={handleExportCsv}
              disabled={loading || filtered.length === 0}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                opacity: loading || filtered.length === 0 ? 0.6 : 1,
                cursor: loading || filtered.length === 0 ? 'not-allowed' : 'pointer',
              }}
              title={
                loading
                  ? 'Loading purchase orders...'
                  : filtered.length === 0
                  ? 'No purchase records to export'
                  : 'Download Purchase Register as CSV'
              }
            >
              <Download size={14} />
              Export CSV
            </button>

            <button
              type="button"
              className="btn primary-btn add-product-btn"
              onClick={() => setIsCreateModalOpen(true)}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Plus size={15} />
              Create Inward Order
            </button>
          </div>
        </div>

        {/* Search Bar & Filter Tabs */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            marginBottom: 12,
            flexWrap: 'wrap',
          }}
        >
          {/* Search Box */}
          <div style={{ position: 'relative', width: '320px', maxWidth: '100%' }}>
            <Search
              size={15}
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: '#94a3b8',
              }}
            />
            <input
              type="text"
              placeholder="Search by invoice no, supplier, or phone..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="search-input"
              style={{ paddingLeft: '32px', width: '100%', height: '32px' }}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                style={{
                  position: 'absolute',
                  right: 8,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: '#94a3b8',
                  cursor: 'pointer',
                }}
              >
                ✕
              </button>
            )}
          </div>

          {/* Filter Tabs */}
          <div style={{ display: 'flex', gap: 4, background: '#e2e8f0', padding: 2, borderRadius: 4 }}>
            {[
              { id: 'all', label: `All Orders (${purchases.length})` },
              { id: 'received', label: `Received (${stats.receivedCount})` },
              { id: 'pending', label: `Pending (${stats.pendingCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id as PurchaseFilterTab)}
                style={{
                  padding: '4px 12px',
                  fontSize: '0.8rem',
                  fontWeight: filterTab === tab.id ? 700 : 500,
                  borderRadius: 3,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: filterTab === tab.id ? '#ffffff' : 'transparent',
                  color: filterTab === tab.id ? '#0f172a' : '#64748b',
                  boxShadow: filterTab === tab.id ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="error-banner" style={{ marginBottom: 12 }}>
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        {exportMessage && (
          <div
            style={{
              marginBottom: 12,
              flexShrink: 0,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: '#e6f4ea',
              border: '1px solid #34a853',
              color: '#137333',
              padding: '8px 12px',
              borderRadius: 6,
              fontSize: '0.85rem',
              fontWeight: 500,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <CheckCircle2 size={15} />
              {exportMessage}
            </span>
            <button
              type="button"
              onClick={() => setExportMessage(null)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700, color: '#137333' }}
            >
              ✕
            </button>
          </div>
        )}

        {/* Table Content */}
        <div className="table-responsive" style={{ flex: 1, overflowY: 'auto' }}>
          <table className="product-table">
            <thead>
              <tr>
                <th style={{ width: '15%' }}>PO / Invoice No</th>
                <th style={{ width: '25%' }}>Supplier / Distributor</th>
                <th style={{ width: '12%' }}>Order Date</th>
                <th style={{ width: '10%', textAlign: 'center' }}>Total Units</th>
                <th style={{ width: '15%', textAlign: 'right' }}>Invoice Amount</th>
                <th style={{ width: '10%', textAlign: 'center' }}>Status</th>
                <th style={{ width: '13%', textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '36px', color: '#64748b' }}>
                    Loading procurement history...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '36px', color: '#64748b' }}>
                    {search ? 'No purchase orders matching your search.' : 'No purchase orders recorded yet.'}
                  </td>
                </tr>
              ) : (
                filtered.map((p) => {
                  const isReceived = p.status === 'Received';
                  return (
                    <tr
                      key={p.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setSelectedOrder(p)}
                      title="Click to view line items"
                    >
                      <td>
                        <span className="barcode-tag font-semibold">{p.invoice_no}</span>
                      </td>
                      <td>
                        <div className="font-semibold" style={{ color: '#0f172a' }}>
                          {p.supplier_name}
                        </div>
                        {p.contact_no && (
                          <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                            📞 {p.contact_no} {p.gst_no ? `• GST: ${p.gst_no}` : ''}
                          </div>
                        )}
                      </td>
                      <td>{p.purchase_date}</td>
                      <td style={{ textAlign: 'center', fontWeight: 600 }}>{p.item_count}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }} className="price-tag">
                        ₹{p.total_amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <span
                          className={`stock-status-badge ${isReceived ? 'new-stock' : 'old-stock'}`}
                          style={{
                            backgroundColor: isReceived ? '#dcfce7' : '#fef3c7',
                            color: isReceived ? '#15803d' : '#b45309',
                            border: `1px solid ${isReceived ? '#86efac' : '#fde68a'}`,
                            fontSize: '0.74rem',
                            padding: '2px 8px',
                            fontWeight: 700,
                          }}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                        <div className="action-buttons" style={{ justifyContent: 'center', gap: 4 }}>
                          <button
                            type="button"
                            className="btn-icon"
                            onClick={() => setSelectedOrder(p)}
                            title="View Invoice & Line Items"
                            style={{ padding: '3px 7px' }}
                          >
                            <Eye size={13} style={{ marginRight: 3 }} /> View
                          </button>

                          {!isReceived && (
                            <button
                              type="button"
                              className="btn-icon"
                              onClick={() => handleReceiveOrder(p)}
                              title="Mark Received & Add Stock"
                              style={{
                                padding: '3px 7px',
                                color: '#15803d',
                                borderColor: '#86efac',
                                background: '#f0fdf4',
                              }}
                            >
                              <CheckCircle size={13} style={{ marginRight: 3 }} /> Receive
                            </button>
                          )}

                          <button
                            type="button"
                            className="btn-icon delete-btn"
                            onClick={() => handleDeletePurchase(p)}
                            title="Delete Purchase Order"
                            style={{ padding: '3px 6px' }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* New Purchase Modal */}
      <NewPurchaseModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onSave={handleSavePurchase}
      />

      {/* Purchase Details Modal */}
      <PurchaseDetailsModal
        order={selectedOrder}
        onClose={() => setSelectedOrder(null)}
        onToggleStatus={handleReceiveOrder}
        onDelete={handleDeletePurchase}
      />
    </div>
  );
}

export default PurchasesPage;
