import { useState, useEffect, useMemo, useRef } from 'react';
import { FileText, Download, Trash2, Search, RefreshCw, Edit2, CheckCircle2 } from 'lucide-react';
import { fetchSalesLog, SalesLogItem } from '../services/salesService';
import { fetchSaleDetails } from '../../billing/services/billingService';
import { ReceiptModal } from '../../billing/components/ReceiptModal';
import { DeleteSaleModal } from '../components/DeleteSaleModal';
import { EditSaleModal } from '../components/EditSaleModal';
import { Pagination } from '../../../components/common/Pagination';
import { useDbRefresh } from '../../../hooks/useDbRefresh';
import { parseSaleDate } from '../../../utils/dateUtils';
import { exportToCSV } from '../../../utils/exportUtils';
import { Sale } from '../../billing/types';

type DateFilterType = 'all' | 'today' | 'yesterday' | 'this_month' | 'custom';

export function SalesPage() {
  const [sales, setSales] = useState<SalesLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const exportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Search & Filter States
  const [query, setQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<DateFilterType>('all');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');

  // Pagination States
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Modal States
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [loadingReceiptId, setLoadingReceiptId] = useState<number | null>(null);
  const [deletingSale, setDeletingSale] = useState<Sale | null>(null);
  const [editingSale, setEditingSale] = useState<Sale | null>(null);

  async function loadSales() {
    try {
      setError(null);
      const data = await fetchSalesLog();
      setSales(data);
    } catch (err: any) {
      console.error('Failed to load sales log from SQLite:', err);
      setError(typeof err === 'string' ? err : err?.message || 'Failed to load sales log.');
    } finally {
      setLoading(false);
    }
  }

  // Load sales on initial mount
  useEffect(() => {
    loadSales();
    return () => {
      if (exportTimerRef.current) {
        clearTimeout(exportTimerRef.current);
      }
    };
  }, []);

  // Live auto-refresh whenever SQLite sales are added or modified
  useDbRefresh(loadSales, 2500);

  // Filter sales based on query and date filter
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const now = new Date();
    const todayDay = now.getDate();
    const todayMonth = now.getMonth();
    const todayYear = now.getFullYear();

    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const yestDay = yesterday.getDate();
    const yestMonth = yesterday.getMonth();
    const yestYear = yesterday.getFullYear();

    return sales.filter((s) => {
      // 1. Text Search Filter (Invoice #, Customer Name, Phone, Payment Mode)
      if (q) {
        const inv = (s.invoice_no || '').toLowerCase();
        const name = (s.customer_name || '').toLowerCase();
        const phone = (s.customer_phone || '').toLowerCase();
        const mode = (s.payment_mode || '').toLowerCase();
        if (!inv.includes(q) && !name.includes(q) && !phone.includes(q) && !mode.includes(q)) {
          return false;
        }
      }

      // 2. Date Filtering
      if (dateFilter === 'all') return true;

      const saleDate = parseSaleDate(s.created_at, s.invoice_no);
      if (!saleDate || isNaN(saleDate.getTime())) return false;

      if (dateFilter === 'today') {
        return (
          saleDate.getDate() === todayDay &&
          saleDate.getMonth() === todayMonth &&
          saleDate.getFullYear() === todayYear
        );
      }

      if (dateFilter === 'yesterday') {
        return (
          saleDate.getDate() === yestDay &&
          saleDate.getMonth() === yestMonth &&
          saleDate.getFullYear() === yestYear
        );
      }

      if (dateFilter === 'this_month') {
        return (
          saleDate.getMonth() === todayMonth &&
          saleDate.getFullYear() === todayYear
        );
      }

      if (dateFilter === 'custom') {
        if (customStartDate) {
          const [sY, sM, sD] = customStartDate.split('-').map(Number);
          const start = new Date(sY, sM - 1, sD, 0, 0, 0, 0);
          if (saleDate < start) return false;
        }
        if (customEndDate) {
          const [eY, eM, eD] = customEndDate.split('-').map(Number);
          const end = new Date(eY, eM - 1, eD, 23, 59, 59, 999);
          if (saleDate > end) return false;
        }
        return true;
      }

      return true;
    });
  }, [sales, query, dateFilter, customStartDate, customEndDate]);

  // Reset page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [query, dateFilter, customStartDate, customEndDate]);

  // Total summary metrics
  const totalRevenue = useMemo(() => {
    return filtered.reduce((acc, s) => acc + (Number(s.grand_total) || 0), 0);
  }, [filtered]);

  const todayCount = useMemo(() => {
    const now = new Date();
    const tDay = now.getDate();
    const tMon = now.getMonth();
    const tYr = now.getFullYear();
    return sales.filter((s) => {
      const d = parseSaleDate(s.created_at, s.invoice_no);
      return d && d.getDate() === tDay && d.getMonth() === tMon && d.getFullYear() === tYr;
    }).length;
  }, [sales]);

  // Pagination calculation
  const totalPages = Math.ceil(filtered.length / pageSize) || 1;
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = (safeCurrentPage - 1) * pageSize;
  const paginatedSales = filtered.slice(startIndex, startIndex + pageSize);

  // View Receipt Handler
  async function handleViewReceipt(saleId: number) {
    try {
      setLoadingReceiptId(saleId);
      const full = await fetchSaleDetails(saleId);
      if (full) {
        setReceiptSale(full);
      }
    } catch (err: any) {
      console.error('Failed to load receipt details:', err);
      alert('Failed to load sale receipt: ' + (err?.message || String(err)));
    } finally {
      setLoadingReceiptId(null);
    }
  }

  // Export Filtered Sales to CSV
  function handleExportCsv() {
    if (filtered.length === 0) return;

    const exportRows = filtered.map((s) => ({
      'Invoice #': s.invoice_no,
      'Counter ID': s.counter_id || 'C1',
      'Date & Time': s.formatted_date || s.created_at || '',
      'Customer Name': s.customer_name || 'Walk-in Customer',
      'Customer Phone': s.customer_phone || '',
      'Item Count': s.item_count ?? 0,
      'Payment Mode': s.payment_mode || 'Cash',
      Subtotal: (Number(s.total_amount) || 0).toFixed(2),
      Discount: (Number(s.discount) || 0).toFixed(2),
      'Tax Amount': (Number(s.tax_amount) || 0).toFixed(2),
      'Grand Total': (Number(s.grand_total) || 0).toFixed(2),
    }));

    // Compute local calendar date string (YYYY-MM-DD) avoiding UTC shifts
    const now = new Date();
    const localDateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    let filenameSuffix = localDateStr;
    if (dateFilter === 'custom' && customStartDate && customEndDate) {
      filenameSuffix = `${customStartDate}_to_${customEndDate}`;
    } else if (dateFilter === 'today') {
      filenameSuffix = `${localDateStr}_today`;
    } else if (dateFilter === 'yesterday') {
      filenameSuffix = `${localDateStr}_yesterday`;
    } else if (dateFilter === 'this_month') {
      filenameSuffix = `${localDateStr}_this_month`;
    }

    const filename = `sales_log_${filenameSuffix}`;
    exportToCSV(exportRows, filename);
    setExportMessage(`Exported ${exportRows.length} sales invoice(s) to ${filename}.csv`);
    if (exportTimerRef.current) {
      clearTimeout(exportTimerRef.current);
    }
    exportTimerRef.current = setTimeout(() => setExportMessage(null), 5000);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {/* Metrics Banner */}
      <div className="stats-grid">
        <div className="stat-card">
          <span className="stat-label">Total Invoices</span>
          <span className="stat-value">{filtered.length}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Total Revenue</span>
          <span className="stat-value" style={{ color: '#055e37' }}>
            ₹{totalRevenue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Today's Invoices</span>
          <span className="stat-value" style={{ color: '#2563eb' }}>
            {todayCount}
          </span>
        </div>
        <div className="stat-card">
          <span className="stat-label">Avg. Ticket Size</span>
          <span className="stat-value">
            ₹{filtered.length > 0 ? (totalRevenue / filtered.length).toFixed(2) : "0.00"}
          </span>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="card list-card" style={{ flex: 1, padding: 14, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        {/* Error Alert */}
        {error && (
          <div className="alert-error" style={{ marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 }}>
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700 }}>✕</button>
          </div>
        )}

        {/* Toolbar & Filters */}
        <div className="list-header" style={{ flexWrap: 'wrap', gap: '8px', marginBottom: 12 }}>
          <div className="list-actions" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', flex: 1 }}>
            {/* Search Input */}
            <div style={{ position: 'relative', minWidth: '240px', flex: 1, maxWidth: '380px' }}>
              <input
                type="text"
                className="search-input"
                placeholder="Search Invoice #, Customer, Phone..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                style={{ width: '100%', paddingLeft: '28px' }}
              />
              <Search size={14} style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
            </div>

            {/* Quick Date Filter Buttons */}
            <div style={{ display: 'flex', gap: '4px', background: '#e2e8f0', padding: '2px', borderRadius: '4px' }}>
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'today', label: `Today (${todayCount})` },
                  { id: 'yesterday', label: 'Yesterday' },
                  { id: 'this_month', label: 'This Month' },
                  { id: 'custom', label: 'Custom' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDateFilter(tab.id)}
                  style={{
                    padding: '4px 10px',
                    fontSize: '0.8rem',
                    fontWeight: dateFilter === tab.id ? 700 : 500,
                    borderRadius: '3px',
                    border: 'none',
                    background: dateFilter === tab.id ? '#ffffff' : 'transparent',
                    color: dateFilter === tab.id ? '#1e293b' : '#64748b',
                    boxShadow: dateFilter === tab.id ? '0 1px 2px rgba(0,0,0,0.1)' : 'none',
                    cursor: 'pointer',
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Custom Date Range Picker */}
            {dateFilter === 'custom' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <input
                  type="date"
                  className="search-input"
                  style={{ padding: '3px 8px', fontSize: '0.8rem', width: '135px' }}
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  title="Start Date"
                />
                <span style={{ fontSize: '0.8rem', color: '#64748b' }}>to</span>
                <input
                  type="date"
                  className="search-input"
                  style={{ padding: '3px 8px', fontSize: '0.8rem', width: '135px' }}
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  title="End Date"
                />
              </div>
            )}
          </div>

          {/* Right Toolbar Action Buttons */}
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <button
              type="button"
              className="btn secondary-btn"
              onClick={loadSales}
              title="Refresh Sales"
              disabled={loading}
              style={{ padding: '5px 10px', display: 'flex', alignItems: 'center', gap: '4px' }}
            >
              <RefreshCw size={13} className={loading ? 'spin' : ''} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              className="btn secondary-btn"
              onClick={handleExportCsv}
              title={
                loading
                  ? 'Loading sales records...'
                  : filtered.length === 0
                  ? 'No sales records to export'
                  : 'Export filtered records to CSV'
              }
              disabled={loading || filtered.length === 0}
              style={{
                padding: '5px 12px',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                opacity: loading || filtered.length === 0 ? 0.6 : 1,
                cursor: loading || filtered.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              <Download size={14} />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Export Confirmation */}
        {exportMessage && (
          <div
            style={{
              marginBottom: 10,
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

        {/* Sales Table */}
        <div className="table-responsive" style={{ flex: 1, overflowY: 'auto' }}>
          <table className="product-table">
            <thead>
              <tr>
                <th style={{ width: '150px' }}>Invoice #</th>
                <th style={{ width: '160px' }}>Date & Time</th>
                <th>Customer</th>
                <th style={{ width: '80px', textAlign: 'center' }}>Items</th>
                <th style={{ width: '130px' }}>Payment Mode</th>
                <th style={{ width: '120px', textAlign: 'right' }}>Total Amount</th>
                <th style={{ width: '90px', textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && sales.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '32px', color: '#64748b' }}>
                    Loading sales records...
                  </td>
                </tr>
              ) : paginatedSales.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '36px', color: '#64748b' }}>
                    {query || dateFilter !== 'all' ? (
                      <div>
                        <p style={{ fontWeight: 600, color: '#334155', marginBottom: 4 }}>No sales match the selected filters.</p>
                        <button
                          type="button"
                          className="btn secondary-btn"
                          style={{ marginTop: 6, fontSize: '0.8rem', padding: '4px 10px' }}
                          onClick={() => {
                            setQuery('');
                            setDateFilter('all');
                          }}
                        >
                          Clear Filters
                        </button>
                      </div>
                    ) : (
                      <p style={{ fontWeight: 500 }}>No sales recorded yet. Invoices completed from Billing will appear here.</p>
                    )}
                  </td>
                </tr>
              ) : (
                paginatedSales.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <span className="barcode-tag font-semibold" style={{ letterSpacing: '0.3px' }}>
                        {s.invoice_no}
                      </span>
                    </td>
                    <td style={{ fontSize: '0.82rem', color: '#475569' }}>
                      {s.formatted_date || s.created_at || '—'}
                    </td>
                    <td>
                      <div className="font-semibold" style={{ color: '#0f172a' }}>
                        {s.customer_name || 'Walk-in Customer'}
                      </div>
                      {s.customer_phone && (
                        <div style={{ fontSize: '0.76rem', color: '#64748b' }}>
                          {s.customer_phone}
                        </div>
                      )}
                    </td>
                    <td style={{ textAlign: 'center', fontWeight: 600 }}>
                      {s.item_count ?? 0}
                    </td>
                    <td>
                      <span
                        className="stock-status-badge old-stock"
                        style={{
                          fontSize: '0.74rem',
                          background: s.payment_mode?.toLowerCase().includes('upi')
                            ? '#0284c7'
                            : s.payment_mode?.toLowerCase().includes('due')
                            ? '#dc2626'
                            : '#16a34a',
                          color: '#ffffff',
                          padding: '2px 8px',
                          borderRadius: '12px',
                        }}
                      >
                        {s.payment_mode || 'Cash'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }} className="price-tag">
                      ₹{(Number(s.grand_total) || 0).toFixed(2)}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <div style={{ display: 'inline-flex', gap: '4px', alignItems: 'center' }}>
                        <button
                          type="button"
                          className="btn-icon edit-btn"
                          title="View / Print Receipt"
                          disabled={loadingReceiptId === s.id}
                          onClick={() => handleViewReceipt(s.id)}
                          style={{ cursor: 'pointer' }}
                        >
                          <FileText size={14} />
                        </button>
                        <button
                          type="button"
                          className="btn-icon edit-btn"
                          title="Edit Sale Details"
                          onClick={() => setEditingSale(s)}
                          style={{ cursor: 'pointer', color: '#2563eb' }}
                        >
                          <Edit2 size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn-icon delete-btn"
                          title="Delete Sale (Restores Stock)"
                          onClick={() => setDeletingSale(s)}
                          style={{ cursor: 'pointer', color: '#dc2626' }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        <div style={{ marginTop: 'auto', paddingTop: 8 }}>
          <Pagination
            currentPage={safeCurrentPage}
            totalPages={totalPages}
            pageSize={pageSize}
            totalItems={filtered.length}
            onPageChange={setCurrentPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setCurrentPage(1);
            }}
            pageSizeOptions={[25, 50, 100, 200]}
          />
        </div>
      </div>

      {/* View & Print Receipt Modal */}
      {receiptSale && (
        <ReceiptModal
          sale={receiptSale}
          onClose={() => setReceiptSale(null)}
          autoPrint={false}
        />
      )}

      {/* Delete Sale Modal */}
      {deletingSale && (
        <DeleteSaleModal
          isOpen={Boolean(deletingSale)}
          sale={deletingSale}
          onClose={() => setDeletingSale(null)}
          onSaleDeleted={loadSales}
        />
      )}

      {/* Edit Sale Modal */}
      {editingSale && (
        <EditSaleModal
          isOpen={Boolean(editingSale)}
          sale={editingSale}
          onClose={() => setEditingSale(null)}
          onSaleUpdated={loadSales}
        />
      )}
    </div>
  );
}
