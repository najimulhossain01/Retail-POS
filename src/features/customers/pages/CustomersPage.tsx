import { useState, useEffect, useMemo, useRef } from 'react';
import { Plus, Search, RefreshCw, Download, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Customer, CustomerInput, CustomerStatsData } from '../types';
import {
  fetchCustomers,
  createCustomer,
  updateCustomer,
  deleteCustomer,
} from '../services/customerService';
import { CustomerStats } from '../components/CustomerStats';
import { CustomerTable } from '../components/CustomerTable';
import { CustomerModal } from '../components/CustomerModal';
import { CustomerPurchasesModal } from '../components/CustomerPurchasesModal';
import { useDbRefresh } from '../../../hooks/useDbRefresh';
import { exportToCSV } from '../../../utils/exportUtils';

type CustomerFilterTab = 'all' | 'with_points';

export function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const exportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Search & Filter
  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<CustomerFilterTab>('all');

  // Modal States
  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [viewingCustomer, setViewingCustomer] = useState<Customer | null>(null);
  const [deletingCustomer, setDeletingCustomer] = useState<Customer | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function loadCustomers() {
    try {
      setError(null);
      const data = await fetchCustomers();
      setCustomers(data);
    } catch (err: any) {
      console.error('Failed to load customers from SQLite:', err);
      setError(typeof err === 'string' ? err : err?.message || 'Failed to load customers.');
    } finally {
      setLoading(false);
    }
  }

  // Load on initial mount
  useEffect(() => {
    loadCustomers();
    return () => {
      if (exportTimerRef.current) {
        clearTimeout(exportTimerRef.current);
      }
    };
  }, []);

  // Live auto-refresh whenever SQLite customers or sales are modified
  useDbRefresh(loadCustomers, 2500);

  // Compute live statistics
  const stats: CustomerStatsData = useMemo(() => {
    const totalCustomers = customers.length;
    let totalLoyaltyPoints = 0;

    for (const c of customers) {
      totalLoyaltyPoints += Number(c.loyalty_points) || 0;
    }

    return {
      totalCustomers,
      totalLoyaltyPoints,
    };
  }, [customers]);

  // Filter customers by search text and filter tab
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();

    return customers.filter((c) => {
      // 1. Text filter (name, phone, address)
      if (q) {
        const name = (c.name || '').toLowerCase();
        const phone = (c.phone || '').toLowerCase();
        const address = (c.address || '').toLowerCase();
        if (!name.includes(q) && !phone.includes(q) && !address.includes(q)) {
          return false;
        }
      }

      // 2. Tab filter
      if (filterTab === 'with_points') {
        return (Number(c.loyalty_points) || 0) > 0;
      }

      return true;
    });
  }, [customers, search, filterTab]);

  // Add / Edit Customer Handler
  async function handleSaveCustomer(payload: CustomerInput) {
    if (editingCustomer) {
      await updateCustomer(editingCustomer.id, payload);
    } else {
      await createCustomer(payload);
    }
    setIsCustomerModalOpen(false);
    setEditingCustomer(null);
    await loadCustomers();
  }

  // Delete Customer Handler
  function handleDeleteClick(customerId: number) {
    const target = customers.find((c) => c.id === customerId);
    if (target) {
      setDeleteError(null);
      setDeletingCustomer(target);
    }
  }

  async function confirmDeleteCustomer() {
    if (!deletingCustomer) return;
    try {
      setIsDeleting(true);
      setDeleteError(null);
      await deleteCustomer(deletingCustomer.id);
      setDeletingCustomer(null);
      await loadCustomers();
    } catch (err: any) {
      console.error('Failed to delete customer:', err);
      setDeleteError(err?.message || 'Failed to delete customer.');
    } finally {
      setIsDeleting(false);
    }
  }

  // Export Filtered Customers to CSV
  function handleExportCsv() {
    if (filtered.length === 0) return;

    const exportRows = filtered.map((c) => ({
      'Customer ID': c.id,
      'Customer Name': c.name,
      'Phone Number': c.phone || '',
      Address: c.address || '',
      'Loyalty Points': c.loyalty_points || 0,
    }));

    const now = new Date();
    const localDateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const filename = `customers_${localDateStr}`;
    exportToCSV(exportRows, filename);
    setExportMessage(`Exported ${exportRows.length} customer record(s) to ${filename}.csv`);
    if (exportTimerRef.current) {
      clearTimeout(exportTimerRef.current);
    }
    exportTimerRef.current = setTimeout(() => setExportMessage(null), 5000);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {/* Metrics Banner */}
      <CustomerStats stats={stats} />

      {/* Main Content Area */}
      <div className="card list-card" style={{ flex: 1, padding: 14, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        {/* Error Alert */}
        {error && (
          <div className="alert-error" style={{ marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700 }}>✕</button>
          </div>
        )}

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

        {/* Toolbar & Filters */}
        <div className="list-header" style={{ flexWrap: 'wrap', gap: '8px', marginBottom: 12 }}>
          <div className="list-actions" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', flex: 1 }}>
            {/* Search Input */}
            <div style={{ position: 'relative', minWidth: '240px', flex: 1, maxWidth: '360px' }}>
              <input
                type="text"
                className="search-input"
                placeholder="Search by name, phone, address..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ width: '100%', paddingLeft: '28px' }}
              />
              <Search size={14} style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
            </div>

            {/* Quick Filter Tabs */}
            <div style={{ display: 'flex', gap: '4px', background: '#e2e8f0', padding: '2px', borderRadius: '4px' }}>
              {[
                { id: 'all', label: `All (${customers.length})` },
                { id: 'with_points', label: 'With Loyalty Points' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id as CustomerFilterTab)}
                  style={{
                    padding: '4px 10px',
                    fontSize: '0.8rem',
                    fontWeight: filterTab === tab.id ? 700 : 500,
                    borderRadius: '3px',
                    border: 'none',
                    background: filterTab === tab.id ? '#ffffff' : 'transparent',
                    color: filterTab === tab.id ? '#1e293b' : '#64748b',
                    boxShadow: filterTab === tab.id ? '0 1px 2px rgba(0,0,0,0.1)' : 'none',
                    cursor: 'pointer',
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Right Toolbar Action Buttons */}
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <button
              type="button"
              className="btn secondary-btn"
              onClick={loadCustomers}
              title="Refresh Customers"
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
                  ? 'Loading customer records...'
                  : filtered.length === 0
                  ? 'No customer records to export'
                  : 'Export filtered customer records to CSV'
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
            <button
              type="button"
              className="btn primary-btn add-product-btn"
              onClick={() => {
                setEditingCustomer(null);
                setIsCustomerModalOpen(true);
              }}
              style={{ display: 'flex', alignItems: 'center', gap: '4px', padding: '5px 14px' }}
            >
              <Plus size={15} />
              <span>Add Customer</span>
            </button>
          </div>
        </div>

        {/* Customer Table */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {loading && customers.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px', color: '#64748b' }}>
              Loading registered customers...
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px', color: '#64748b' }}>
              {search || filterTab !== 'all' ? (
                <div>
                  <p style={{ fontWeight: 600, color: '#334155', marginBottom: 4 }}>No customers match the selected filter.</p>
                  <button
                    type="button"
                    className="btn secondary-btn"
                    style={{ marginTop: 6, fontSize: '0.8rem', padding: '4px 10px' }}
                    onClick={() => {
                      setSearch('');
                      setFilterTab('all');
                    }}
                  >
                    Clear Filters
                  </button>
                </div>
              ) : (
                <p style={{ fontWeight: 500 }}>No customers registered yet. Click "Add Customer" to create one.</p>
              )}
            </div>
          ) : (
            <CustomerTable
              customers={filtered}
              searchTerm={search}
              onEdit={(c) => {
                setEditingCustomer(c);
                setIsCustomerModalOpen(true);
              }}
              onDelete={handleDeleteClick}
              onViewPurchases={(c) => setViewingCustomer(c)}
            />
          )}
        </div>
      </div>

      {/* Add / Edit Customer Modal */}
      {isCustomerModalOpen && (
        <CustomerModal
          editingCustomer={editingCustomer}
          onSave={handleSaveCustomer}
          onClose={() => {
            setIsCustomerModalOpen(false);
            setEditingCustomer(null);
          }}
        />
      )}

      {/* View Purchases Modal */}
      {viewingCustomer && (
        <CustomerPurchasesModal
          customer={viewingCustomer}
          isOpen={Boolean(viewingCustomer)}
          onClose={() => setViewingCustomer(null)}
        />
      )}

      {/* Delete Confirmation Modal */}
      {deletingCustomer && (
        <div className="modal-backdrop" onClick={() => setDeletingCustomer(null)}>
          <div
            className="modal-content"
            style={{ maxWidth: '460px', background: '#f0f4f9' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2>Delete Customer Profile</h2>
                <div className="hint-text">Customer #{deletingCustomer.id}</div>
              </div>
              <button
                type="button"
                className="close-btn"
                onClick={() => setDeletingCustomer(null)}
                disabled={isDeleting}
              >
                ✕
              </button>
            </div>

            <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {deleteError && <div className="alert-error" style={{ margin: 0 }}>{deleteError}</div>}

              {/* Warning Banner */}
              <div
                style={{
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  borderRadius: '4px',
                  padding: '12px 14px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                }}
              >
                <AlertTriangle size={20} style={{ color: '#dc2626', flexShrink: 0, marginTop: '2px' }} />
                <div>
                  <p style={{ margin: 0, fontSize: "0.9rem", color: "#991b1b", fontWeight: 600 }}>
                    Are you sure you want to delete customer <strong>{deletingCustomer.name}</strong>?
                  </p>
                  <p style={{ margin: "6px 0 0", fontSize: "0.82rem", color: "#7f1d1d" }}>
                    Phone: {deletingCustomer.phone || "No phone registered"}
                  </p>
                </div>
              </div>

              {/* Impact Card */}
              <div
                style={{
                  background: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '4px',
                  padding: '10px 14px',
                  fontSize: '0.84rem',
                  color: '#334155',
                  boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Loyalty Points:</span>
                  <strong style={{ color: '#1e40af' }}>{deletingCustomer.loyalty_points || 0} pts</strong>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="form-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                <button
                  type="button"
                  className="btn secondary-btn"
                  onClick={() => setDeletingCustomer(null)}
                  disabled={isDeleting}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn danger-btn"
                  style={{ backgroundColor: '#dc2626', color: '#ffffff', fontWeight: 600 }}
                  onClick={confirmDeleteCustomer}
                  disabled={isDeleting}
                >
                  {isDeleting ? 'Deleting...' : 'Confirm Delete'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
