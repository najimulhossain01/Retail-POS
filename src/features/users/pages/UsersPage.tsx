import { useState, useEffect, useMemo, useRef } from 'react';
import { Plus, Search, RefreshCw, Download, CheckCircle2 } from 'lucide-react';
import { StaffInput, StaffMember, StaffSummaryStats } from '../types';
import {
  fetchStaffs,
  createStaff,
  updateStaff,
  deleteStaff,
} from '../services/staffService';
import { UserStats } from '../components/UserStats';
import { UserTable } from '../components/UserTable';
import { UserModal } from '../components/UserModal';
import { DeleteUserModal } from '../components/DeleteUserModal';
import { useDbRefresh } from '../../../hooks/useDbRefresh';
import { exportToCSV } from '../../../utils/exportUtils';

export function UsersPage() {
  const [staffs, setStaffs] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const exportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Search
  const [search, setSearch] = useState('');

  // Modal States
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [deletingStaff, setDeletingStaff] = useState<StaffMember | null>(null);

  async function loadStaffs() {
    try {
      setError(null);
      const data = await fetchStaffs();
      setStaffs(data);
    } catch (err: any) {
      console.error('Failed to load staffs from SQLite:', err);
      setError(typeof err === 'string' ? err : err?.message || 'Failed to load staff records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadStaffs();
    return () => {
      if (exportTimerRef.current) {
        clearTimeout(exportTimerRef.current);
      }
    };
  }, []);

  useDbRefresh(loadStaffs, 2500);

  const stats: StaffSummaryStats = useMemo(() => {
    let totalMonthlySalary = 0;
    for (const s of staffs) {
      totalMonthlySalary += Number(s.salary) || 0;
    }
    const totalStaffs = staffs.length;
    return {
      totalStaffs,
      totalMonthlySalary,
      averageSalary: totalStaffs > 0 ? totalMonthlySalary / totalStaffs : 0,
    };
  }, [staffs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return staffs;

    return staffs.filter((s) => {
      const name = (s.name || '').toLowerCase();
      const phone = (s.phone || '').toLowerCase();
      const address = (s.address || '').toLowerCase();
      return name.includes(q) || phone.includes(q) || address.includes(q);
    });
  }, [staffs, search]);

  async function handleSaveStaff(payload: StaffInput) {
    if (editingStaff) {
      await updateStaff(editingStaff.id, payload);
    } else {
      await createStaff(payload);
    }
    setIsModalOpen(false);
    setEditingStaff(null);
    await loadStaffs();
  }

  async function handleConfirmDelete() {
    if (!deletingStaff) return;
    await deleteStaff(deletingStaff.id);
    setDeletingStaff(null);
    await loadStaffs();
  }

  function handleExportCsv() {
    if (filtered.length === 0) return;

    const exportRows = filtered.map((s) => ({
      'Staff ID': s.id,
      Name: s.name,
      'Phone Number': s.phone || '',
      Address: s.address || '',
      'Salary (₹)': (Number(s.salary) || 0).toFixed(2),
    }));

    const now = new Date();
    const localDateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const filename = `staffs_${localDateStr}`;
    exportToCSV(exportRows, filename);
    setExportMessage(`Exported ${exportRows.length} staff record(s) to ${filename}.csv`);
    if (exportTimerRef.current) {
      clearTimeout(exportTimerRef.current);
    }
    exportTimerRef.current = setTimeout(() => setExportMessage(null), 5000);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {/* Metrics Banner */}
      <UserStats stats={stats} />

      {/* Main Content Area */}
      <div
        className="card list-card"
        style={{ flex: 1, padding: 14, display: 'flex', flexDirection: 'column', minHeight: 0 }}
      >
        {/* Error Alert */}
        {error && (
          <div
            className="alert-error"
            style={{ marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700 }}
            >
              ✕
            </button>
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

        {/* Toolbar & Search */}
        <div className="list-header" style={{ flexWrap: 'wrap', gap: '8px', marginBottom: 12 }}>
          <div
            className="list-actions"
            style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', flex: 1 }}
          >
            <div style={{ position: 'relative', minWidth: '240px', flex: 1, maxWidth: '360px' }}>
              <input
                type="text"
                className="search-input"
                placeholder="Search by name, phone, address..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ width: '100%', paddingLeft: '28px' }}
              />
              <Search
                size={14}
                style={{
                  position: 'absolute',
                  left: 8,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: '#94a3b8',
                }}
              />
            </div>

            <button
              type="button"
              className="btn secondary-btn"
              onClick={loadStaffs}
              disabled={loading}
              title="Refresh staff directory from SQLite database"
              style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '5px 9px', fontSize: '0.8rem' }}
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
          </div>

          {/* Right Action Buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              className="btn secondary-btn"
              onClick={handleExportCsv}
              disabled={loading || filtered.length === 0}
              title="Export staff list to CSV"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: '0.82rem',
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
                setEditingStaff(null);
                setIsModalOpen(true);
              }}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Plus size={15} />
              <span>Add Staff</span>
            </button>
          </div>
        </div>

        {/* Staff Table */}
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <UserTable
            users={filtered}
            searchTerm={search}
            onEdit={(s) => {
              setEditingStaff(s);
              setIsModalOpen(true);
            }}
            onDelete={(s) => setDeletingStaff(s)}
          />
        </div>
      </div>

      {/* Add / Edit Staff Modal */}
      {isModalOpen && (
        <UserModal
          editingUser={editingStaff}
          onSave={handleSaveStaff}
          onClose={() => {
            setIsModalOpen(false);
            setEditingStaff(null);
          }}
        />
      )}

      {/* Delete Confirmation Modal */}
      {deletingStaff && (
        <DeleteUserModal
          user={deletingStaff}
          onConfirm={handleConfirmDelete}
          onClose={() => setDeletingStaff(null)}
        />
      )}
    </div>
  );
}

export default UsersPage;
