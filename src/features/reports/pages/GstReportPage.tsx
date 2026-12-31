import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  FileText,
  Download,
  Calendar,
  RefreshCw,
  FileJson,
  Printer,
  AlertCircle,
  Search,
  Eye,
  Building2,
  ReceiptText,
  X,
} from 'lucide-react';
import { GstPeriodMode, GstReportSummary, InvoiceGstRow } from '../../../types/reports';
import { PurchaseOrder } from '../../../types/purchase';
import {
  fetchGstReport,
  getCurrentYearMonth,
  getIndianFyQuarterOptions,
  getCurrentFyQuarterValue,
  exportGstr1Json,
  exportGstBreakdownCsv,
  exportHsnSummaryCsv,
  exportInvoicesGstCsv,
  exportPurchaseItcCsv,
} from '../services/reportService';
import { cleanupReceiptPrintSnapshot } from '../../../utils/receiptPrint';
import { fetchSaleDetails, fetchSaleByInvoice } from '../../billing/services/billingService';
import { fetchPurchaseById } from '../../purchases/services/purchaseService';
import { Sale } from '../../billing/types';
import { ReceiptModal } from '../../billing/components/ReceiptModal';
import { PurchaseDetailsModal } from '../../purchases/components/PurchaseDetailsModal';
import { InvoiceGstDrilldownModal } from '../components/InvoiceGstDrilldownModal';
import { Pagination } from '../../../components/common/Pagination';
import { useDbRefresh } from '../../../hooks/useDbRefresh';

type ReportTab = 'slabs' | 'hsn' | 'invoices' | 'itc';

function formatInr(amount: number): string {
  return Number(amount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function GstReportPage() {
  const [periodMode, setPeriodMode] = useState<GstPeriodMode>('month');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentYearMonth());
  const [selectedQuarter, setSelectedQuarter] = useState<string>(() => getCurrentFyQuarterValue());
  const [customStartDate, setCustomStartDate] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [customEndDate, setCustomEndDate] = useState<string>(() => {
    return new Date().toISOString().split('T')[0];
  });

  const [activeTab, setActiveTab] = useState<ReportTab>('slabs');
  const [summary, setSummary] = useState<GstReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);

  // Invoice register search, drill-down filters & pagination
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [slabFilter, setSlabFilter] = useState<number | null>(null);
  const [hsnFilter, setHsnFilter] = useState<{ hsnCode: string; gstRate: number } | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Drill-down & receipt modals
  const [drilldownInvoice, setDrilldownInvoice] = useState<InvoiceGstRow | null>(null);
  const [drilldownPurchase, setDrilldownPurchase] = useState<PurchaseOrder | null>(null);
  const [loadingPurchaseId, setLoadingPurchaseId] = useState<number | string | null>(null);
  const [viewingSale, setViewingSale] = useState<Sale | null>(null);
  const [loadingSaleId, setLoadingSaleId] = useState<number | null>(null);

  const quarterOptions = useMemo(() => getIndianFyQuarterOptions(), []);

  const showNotice = useCallback((type: 'success' | 'info' | 'error', text: string) => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const loadReport = useCallback(async () => {
    try {
      setError(null);
      const result = await fetchGstReport({
        mode: periodMode,
        month: selectedMonth,
        quarter: selectedQuarter,
        startDate: customStartDate,
        endDate: customEndDate,
      });
      setSummary(result);
    } catch (err: any) {
      console.error('[GstReportPage] Failed to generate GST summary:', err);
      setError(err?.message || 'Failed to compute GST summary from SQLite database.');
    } finally {
      setLoading(false);
    }
  }, [periodMode, selectedMonth, selectedQuarter, customStartDate, customEndDate]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  useDbRefresh(loadReport, 3000);

  // Filtered invoices for B2C Register tab (supports search + slab/HSN drill-down filter)
  const filteredInvoices = useMemo(() => {
    const list = summary?.invoices || [];
    const q = invoiceSearch.trim().toLowerCase();
    return list.filter((inv) => {
      if (slabFilter !== null && !inv.gstRates.includes(slabFilter)) {
        return false;
      }
      if (
        hsnFilter &&
        !inv.lineItems.some(
          (li) => li.hsnCode === hsnFilter.hsnCode && li.gstRate === hsnFilter.gstRate
        )
      ) {
        return false;
      }
      if (!q) return true;
      return (
        inv.invoiceNo.toLowerCase().includes(q) ||
        inv.customerName.toLowerCase().includes(q) ||
        inv.customerPhone.toLowerCase().includes(q) ||
        inv.paymentMode.toLowerCase().includes(q) ||
        inv.lineItems.some(
          (li) =>
            li.productName.toLowerCase().includes(q) ||
            li.barcode.toLowerCase().includes(q) ||
            li.hsnCode.toLowerCase().includes(q)
        )
      );
    });
  }, [summary, invoiceSearch, slabFilter, hsnFilter]);

  useEffect(() => {
    setCurrentPage(1);
  }, [invoiceSearch, slabFilter, hsnFilter, periodMode, selectedMonth, selectedQuarter, customStartDate, customEndDate]);

  useEffect(() => {
    setSlabFilter(null);
    setHsnFilter(null);
  }, [periodMode, selectedMonth, selectedQuarter, customStartDate, customEndDate]);

  const totalInvPages = Math.ceil(filteredInvoices.length / pageSize) || 1;
  const safePage = Math.min(currentPage, totalInvPages);
  const paginatedInvoices = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredInvoices.slice(start, start + pageSize);
  }, [filteredInvoices, safePage, pageSize]);

  const unspecifiedHsnCount = useMemo(() => {
    if (!summary) return 0;
    return summary.hsnSummary.filter((h) => h.hsnCode === 'UNSPECIFIED').length;
  }, [summary]);

  const handleExportCsv = () => {
    if (!summary) return;
    if (activeTab === 'slabs') {
      if (summary.breakdown.length === 0) {
        showNotice('info', 'No GST slab rows found in this period to export.');
        return;
      }
      exportGstBreakdownCsv(summary);
      showNotice(
        'success',
        `Exported ${summary.breakdown.length} GST slab row(s) to GST_Slab_Summary_${summary.periodMonth}.csv`
      );
    } else if (activeTab === 'hsn') {
      if (summary.hsnSummary.length === 0) {
        showNotice('info', 'No HSN records found in this period to export.');
        return;
      }
      exportHsnSummaryCsv(summary);
      showNotice(
        'success',
        `Exported ${summary.hsnSummary.length} HSN summary row(s) to GSTR1_HSN_Summary_${summary.periodMonth}.csv`
      );
    } else if (activeTab === 'invoices') {
      if (filteredInvoices.length === 0) {
        showNotice('info', 'No matching sales invoices in this period to export.');
        return;
      }
      exportInvoicesGstCsv(summary, filteredInvoices);
      showNotice(
        'success',
        `Exported ${filteredInvoices.length} invoice tax record(s) to GST_Invoice_Register_${summary.periodMonth}.csv`
      );
    } else if (activeTab === 'itc') {
      if (summary.purchaseItc.length === 0) {
        showNotice('info', 'No inward purchase bills in this period to export.');
        return;
      }
      exportPurchaseItcCsv(summary);
      showNotice(
        'success',
        `Exported ${summary.purchaseItc.length} purchase ITC bill(s) to GSTR3B_Purchase_ITC_${summary.periodMonth}.csv`
      );
    }
  };

  const handleExportGstr1Json = () => {
    if (!summary) return;
    if (summary.invoiceCount === 0) {
      showNotice('info', 'No taxable sales found in the selected period to export GSTR-1 JSON.');
      return;
    }
    exportGstr1Json(summary);
    showNotice(
      'success',
      `Downloaded GSTR1_${summary.storeGstin || 'STORE'}_${summary.periodMonth}.json`
    );
  };

  const handleViewInvoice = async (saleId: number, invoiceNo?: string): Promise<boolean> => {
    try {
      setLoadingSaleId(saleId);
      let sale = await fetchSaleDetails(saleId);
      if (!sale && invoiceNo) {
        sale = await fetchSaleByInvoice(invoiceNo);
      }
      if (sale) {
        setViewingSale(sale);
        return true;
      }
      showNotice('error', 'Sale invoice record could not be loaded.');
      return false;
    } catch (err: any) {
      showNotice('error', err?.message || 'Failed to load invoice details.');
      return false;
    } finally {
      setLoadingSaleId(null);
    }
  };

  const handleDrilldownSlab = (rateValue: number) => {
    setSlabFilter(rateValue);
    setHsnFilter(null);
    setActiveTab('invoices');
  };

  const handleDrilldownHsn = (hsnCode: string, gstRate: number) => {
    setHsnFilter({ hsnCode, gstRate });
    setSlabFilter(null);
    setActiveTab('invoices');
  };

  const handleViewPurchase = async (purchaseId: number | string) => {
    try {
      setLoadingPurchaseId(purchaseId);
      const order = await fetchPurchaseById(purchaseId);
      if (order) {
        setDrilldownPurchase(order);
      } else {
        showNotice('error', 'Purchase bill details could not be loaded.');
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Failed to load purchase bill details.');
    } finally {
      setLoadingPurchaseId(null);
    }
  };

  const hasPeriodActivity = Boolean(
    summary && (summary.invoiceCount > 0 || summary.purchaseBillCount > 0)
  );

  return (
    <div className="gst-report-container" style={{ padding: 16 }}>
      {/* Top Header & Export Controls */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          marginBottom: 14,
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div>
          <h2 style={{ fontSize: '1.2rem', color: '#154273', fontWeight: 700, margin: 0 }}>
            GST Filing & Tax Summary (GSTR-1 & GSTR-3B)
          </h2>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 10,
              marginTop: 4,
              fontSize: '0.8rem',
              color: '#4d5c6d',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600, color: '#0f3e6d' }}>
              <Building2 size={14} />
              {summary?.storeName || 'Loading store...'}
            </span>
            <span>•</span>
            <span>
              GSTIN:{' '}
              {summary?.storeGstin ? (
                <span className="barcode-tag" style={{ padding: '1px 6px', fontWeight: 700 }}>
                  {summary.storeGstin}
                </span>
              ) : (
                <span style={{ color: '#b45309', fontWeight: 600 }}>Not Set (Configure in Settings)</span>
              )}
            </span>
            {summary && (
              <>
                <span>•</span>
                <span>
                  Period: <strong>{summary.periodLabel}</strong> ({summary.invoiceCount} sales,{' '}
                  {summary.purchaseBillCount} purchases)
                </span>
              </>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn secondary-btn"
            onClick={loadReport}
            title="Recalculate GST summary from database"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            <RefreshCw size={14} />
            Refresh
          </button>

          <button
            type="button"
            className="btn secondary-btn"
            onClick={() => {
              cleanupReceiptPrintSnapshot();
              window.print();
            }}
            title="Print Tax Summary"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            <Printer size={14} />
            Print
          </button>

          <button
            type="button"
            className="btn secondary-btn"
            onClick={handleExportCsv}
            disabled={!summary}
            title="Export active report table to Excel CSV"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
          >
            <Download size={14} />
            Export CSV
          </button>

          <button
            type="button"
            className="btn primary-btn add-product-btn"
            onClick={handleExportGstr1Json}
            disabled={!summary}
            title="Download official GSTR-1 JSON return format"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <FileJson size={14} />
            Export GSTR-1 JSON
          </button>
        </div>
      </div>

      {/* Period Mode & Date Controls Bar */}
      <div
        className="card"
        style={{
          border: '1px solid #cbd5e1',
          padding: '10px 14px',
          marginBottom: 14,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          backgroundColor: '#f8fafc',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Calendar size={16} color="#154273" />
          <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#334155' }}>Filing Period:</span>

          <div style={{ display: 'flex', gap: 4, background: '#e2e8f0', padding: 2, borderRadius: 4 }}>
            {(
              [
                { id: 'month', label: 'Monthly' },
                { id: 'quarter', label: 'Quarterly (FY)' },
                { id: 'custom', label: 'Custom Range' },
                { id: 'all', label: 'All Time' },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setPeriodMode(mode.id)}
                style={{
                  padding: '4px 10px',
                  fontSize: '0.78rem',
                  fontWeight: periodMode === mode.id ? 700 : 500,
                  borderRadius: 3,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: periodMode === mode.id ? '#ffffff' : 'transparent',
                  color: periodMode === mode.id ? '#0f172a' : '#64748b',
                  boxShadow: periodMode === mode.id ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                }}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {periodMode === 'month' && (
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="search-input"
              style={{ minWidth: 160, height: 32 }}
            />
          )}

          {periodMode === 'quarter' && (
            <select
              value={selectedQuarter}
              onChange={(e) => setSelectedQuarter(e.target.value)}
              className="search-input"
              style={{ minWidth: 250, height: 32 }}
            >
              {quarterOptions.map((q) => (
                <option key={q.value} value={q.value}>
                  {q.label}
                </option>
              ))}
            </select>
          )}

          {periodMode === 'custom' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="search-input"
                style={{ height: 32 }}
              />
              <span style={{ fontSize: '0.8rem', color: '#64748b' }}>to</span>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                className="search-input"
                style={{ height: 32 }}
              />
            </div>
          )}

          {periodMode === 'all' && (
            <span style={{ fontSize: '0.8rem', color: '#0f3e6d', fontWeight: 600 }}>
              Showing all recorded sales & inward purchase bills
            </span>
          )}
        </div>
      </div>

      {/* Feedback / Error Banners */}
      {notice && (
        <div
          style={{
            marginBottom: 12,
            padding: '8px 12px',
            borderRadius: 4,
            fontSize: '0.84rem',
            fontWeight: 600,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            backgroundColor:
              notice.type === 'error' ? '#fee2e2' : notice.type === 'info' ? '#eff6ff' : '#ecfdf5',
            color:
              notice.type === 'error' ? '#991b1b' : notice.type === 'info' ? '#1e40af' : '#065f46',
            border: `1px solid ${
              notice.type === 'error' ? '#fca5a5' : notice.type === 'info' ? '#bfdbfe' : '#6ee7b7'
            }`,
          }}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700, color: 'inherit' }}
          >
            ✕
          </button>
        </div>
      )}

      {error && (
        <div className="error-banner" style={{ marginBottom: 12 }}>
          <AlertCircle size={15} />
          <span>{error}</span>
        </div>
      )}

      {/* Helpful Quick-Switch if Selected Month has 0 Transactions */}
      {!loading && summary && !hasPeriodActivity && periodMode !== 'all' && (
        <div
          style={{
            marginBottom: 14,
            padding: '10px 14px',
            borderRadius: 4,
            backgroundColor: '#fffbeb',
            border: '1px solid #fde68a',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            fontSize: '0.84rem',
            color: '#92400e',
          }}
        >
          <span>
            No sales or inward purchase bills recorded in <strong>{summary.periodLabel}</strong>.
          </span>
          <button
            type="button"
            className="btn secondary-btn"
            onClick={() => setPeriodMode('all')}
            style={{ padding: '4px 10px', fontSize: '0.78rem' }}
          >
            Show All Recorded Periods
          </button>
        </div>
      )}

      {/* Stats Summary Cards */}
      <div className="stats-grid" style={{ marginBottom: 14 }}>
        <div className="stat-card">
          <span className="stat-label">Total Taxable Turnover</span>
          <span className="stat-value">₹{formatInr(summary?.totalTaxableValue || 0)}</span>
          <span style={{ fontSize: '0.74rem', color: '#64748b' }}>
            Gross Sales: ₹{formatInr(summary?.totalGrossSales || 0)} ({summary?.invoiceCount || 0} bills)
          </span>
        </div>

        <div className="stat-card">
          <span className="stat-label">Output CGST / SGST Split</span>
          <span className="stat-value" style={{ color: '#055e37', fontSize: '1.05rem' }}>
            ₹{formatInr(summary?.totalCgst || 0)} / ₹{formatInr(summary?.totalSgst || 0)}
          </span>
          <span style={{ fontSize: '0.74rem', color: '#64748b' }}>
            Total Output GST: ₹{formatInr(summary?.totalTaxLiability || 0)}
          </span>
        </div>

        <div className="stat-card">
          <span className="stat-label">Input Tax Credit (GSTR-3B ITC)</span>
          <span className="stat-value" style={{ color: '#7c3aed' }}>
            ₹{formatInr(summary?.totalItcAvailable || 0)}
          </span>
          <span style={{ fontSize: '0.74rem', color: '#64748b' }}>
            From {summary?.purchaseBillCount || 0} received purchase bills
          </span>
        </div>

        <div
          className="stat-card"
          style={{
            borderLeft: `3px solid ${(summary?.netTaxPayable || 0) <= 0 ? '#16a34a' : '#1d4ed8'}`,
          }}
        >
          <span className="stat-label">
            {(summary?.netTaxPayable || 0) < 0
              ? 'Net Excess ITC Credit'
              : 'Net Tax Liability (Output - ITC)'}
          </span>
          <span
            className="stat-value"
            style={{ color: (summary?.netTaxPayable || 0) <= 0 ? '#15803d' : '#1d4ed8' }}
          >
            ₹{formatInr(Math.abs(summary?.netTaxPayable || 0))}
          </span>
          <span style={{ fontSize: '0.74rem', color: '#64748b' }}>
            {(summary?.netTaxPayable || 0) < 0
              ? 'Credit carries forward to next period'
              : 'Estimated GSTR-3B net cash payable'}
          </span>
        </div>
      </div>

      {/* Interactive Report View Tabs & Content Card */}
      <div className="card" style={{ border: '1px solid #7092be', padding: 14 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
            marginBottom: 12,
          }}
        >
          <div style={{ display: 'flex', gap: 4, background: '#e2e8f0', padding: 2, borderRadius: 4, flexWrap: 'wrap' }}>
            {[
              { id: 'slabs', label: 'Rate-wise Summary (GSTR-1 / 3B)' },
              { id: 'hsn', label: `HSN Summary (${summary?.hsnSummary.length || 0})` },
              { id: 'invoices', label: `B2C Invoice Register (${summary?.invoices.length || 0})` },
              { id: 'itc', label: `Purchase ITC (${summary?.purchaseItc.length || 0})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as ReportTab)}
                style={{
                  padding: '5px 12px',
                  fontSize: '0.8rem',
                  fontWeight: activeTab === tab.id ? 700 : 500,
                  borderRadius: 3,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: activeTab === tab.id ? '#ffffff' : 'transparent',
                  color: activeTab === tab.id ? '#0f172a' : '#64748b',
                  boxShadow: activeTab === tab.id ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === 'invoices' && (
            <div style={{ position: 'relative', width: '260px', maxWidth: '100%' }}>
              <Search
                size={14}
                style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }}
              />
              <input
                type="text"
                className="search-input"
                placeholder="Filter invoice, customer, mode..."
                value={invoiceSearch}
                onChange={(e) => setInvoiceSearch(e.target.value)}
                style={{ paddingLeft: 28, height: 30, width: '100%' }}
              />
            </div>
          )}
        </div>

        {loading && !summary ? (
          <div style={{ textAlign: 'center', padding: '40px', color: '#64748b' }}>
            Calculating tax breakdown from SQLite records...
          </div>
        ) : (
          <>
            {/* TAB 1: RATE-WISE SUMMARY */}
            {activeTab === 'slabs' && summary && (
              <>
                <h3
                  style={{
                    fontSize: '0.92rem',
                    color: '#103c6b',
                    margin: '0 0 10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 8,
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <FileText size={15} /> Rate-wise Outward GST Breakdown (GSTR-1 B2CS)
                  </span>
                  <span style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 500 }}>
                    Click any active GST slab row to inspect matching invoices
                  </span>
                </h3>

                <div className="table-responsive">
                  <table className="product-table">
                    <thead>
                      <tr>
                        <th>GST Rate Tier</th>
                        <th style={{ textAlign: 'center' }}>Units Sold</th>
                        <th style={{ textAlign: 'right' }}>Gross Sales (₹)</th>
                        <th style={{ textAlign: 'right' }}>Taxable Value (₹)</th>
                        <th style={{ textAlign: 'right' }}>CGST (₹)</th>
                        <th style={{ textAlign: 'right' }}>SGST (₹)</th>
                        <th style={{ textAlign: 'right' }}>Total Tax (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.breakdown.map((row) => {
                        const hasRows = row.grossAmount > 0;
                        return (
                          <tr
                            key={row.rateValue}
                            onClick={hasRows ? () => handleDrilldownSlab(row.rateValue) : undefined}
                            title={hasRows ? `Click to inspect invoices for ${row.rate}` : undefined}
                            style={{
                              opacity: hasRows ? 1 : 0.6,
                              cursor: hasRows ? 'pointer' : 'default',
                            }}
                          >
                            <td className="font-semibold">
                              {row.rate}
                              {hasRows && (
                                <span
                                  style={{
                                    marginLeft: 8,
                                    fontSize: '0.72rem',
                                    color: '#2563eb',
                                    fontWeight: 600,
                                  }}
                                >
                                  Inspect Invoices →
                                </span>
                              )}
                            </td>
                            <td style={{ textAlign: 'center' }}>{row.itemCount}</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(row.grossAmount)}</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(row.taxableValue)}</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(row.cgst)}</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(row.sgst)}</td>
                            <td style={{ textAlign: 'right' }} className="price-tag">
                              ₹{formatInr(row.totalTax)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr style={{ background: '#eef4fb', fontWeight: 700 }}>
                        <td>Total Output Summary:</td>
                        <td style={{ textAlign: 'center' }}>
                          {summary.breakdown.reduce((s, r) => s + r.itemCount, 0)}
                        </td>
                        <td style={{ textAlign: 'right' }}>₹{formatInr(summary.totalGrossSales)}</td>
                        <td style={{ textAlign: 'right' }}>₹{formatInr(summary.totalTaxableValue)}</td>
                        <td style={{ textAlign: 'right' }}>₹{formatInr(summary.totalCgst)}</td>
                        <td style={{ textAlign: 'right' }}>₹{formatInr(summary.totalSgst)}</td>
                        <td style={{ textAlign: 'right', color: '#055e37' }}>
                          ₹{formatInr(summary.totalTaxLiability)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* GSTR-3B Offset Summary Box */}
                <div
                  style={{
                    marginTop: 14,
                    padding: '10px 14px',
                    backgroundColor: '#f8fafc',
                    border: '1px solid #cbd5e1',
                    borderRadius: 4,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 12,
                    fontSize: '0.84rem',
                  }}
                >
                  <div>
                    <strong>GSTR-3B Tax Reconciliation:</strong> Output GST (₹{formatInr(summary.totalTaxLiability)}) −
                    Purchase ITC (₹{formatInr(summary.totalItcAvailable)})
                  </div>
                  <div
                    style={{
                      fontWeight: 800,
                      fontSize: '0.95rem',
                      color: summary.netTaxPayable <= 0 ? '#15803d' : '#1d4ed8',
                    }}
                  >
                    {summary.netTaxPayable < 0
                      ? `Excess Input Credit Carried Forward: ₹${formatInr(Math.abs(summary.netTaxPayable))}`
                      : `Net GST Cash Payable: ₹${formatInr(summary.netTaxPayable)}`}
                  </div>
                </div>
              </>
            )}

            {/* TAB 2: HSN-WISE SUMMARY (TABLE 12) */}
            {activeTab === 'hsn' && summary && (
              <>
                {unspecifiedHsnCount > 0 && (
                  <div
                    style={{
                      marginBottom: 10,
                      padding: '8px 12px',
                      backgroundColor: '#fffbeb',
                      border: '1px solid #fde68a',
                      borderRadius: 4,
                      fontSize: '0.8rem',
                      color: '#92400e',
                    }}
                  >
                    Note: {unspecifiedHsnCount} HSN group(s) are marked <strong>UNSPECIFIED</strong> because those
                    inventory products do not have an HSN code assigned yet. Add HSN codes in Inventory for GSTR-1 Table 12.
                  </div>
                )}

                <div className="table-responsive">
                  <table className="product-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>HSN / SAC</th>
                        <th>Description</th>
                        <th style={{ textAlign: 'center' }}>UQC</th>
                        <th style={{ textAlign: 'center' }}>Qty</th>
                        <th style={{ textAlign: 'center' }}>Rate</th>
                        <th style={{ textAlign: 'right' }}>Total Value (₹)</th>
                        <th style={{ textAlign: 'right' }}>Taxable (₹)</th>
                        <th style={{ textAlign: 'right' }}>CGST (₹)</th>
                        <th style={{ textAlign: 'right' }}>SGST (₹)</th>
                        <th style={{ textAlign: 'right' }}>Total Tax (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.hsnSummary.length === 0 ? (
                        <tr>
                          <td colSpan={11} style={{ textAlign: 'center', padding: '28px', color: '#64748b' }}>
                            No HSN sales records in this period.
                          </td>
                        </tr>
                      ) : (
                        summary.hsnSummary.map((h, i) => (
                          <tr
                            key={`${h.hsnCode}-${h.gstRate}-${i}`}
                            onClick={() => handleDrilldownHsn(h.hsnCode, h.gstRate)}
                            title={`Click to inspect invoices selling HSN ${h.hsnCode}`}
                            style={{ cursor: 'pointer' }}
                          >
                            <td style={{ color: '#94a3b8' }}>{i + 1}</td>
                            <td>
                              <span className="barcode-tag">{h.hsnCode}</span>
                            </td>
                            <td className="font-semibold">
                              {h.description}
                              <span style={{ marginLeft: 8, fontSize: '0.72rem', color: '#2563eb' }}>
                                Invoices →
                              </span>
                            </td>
                            <td style={{ textAlign: 'center', fontSize: '0.78rem' }}>{h.uqc}</td>
                            <td style={{ textAlign: 'center', fontWeight: 600 }}>{h.totalQuantity}</td>
                            <td style={{ textAlign: 'center' }}>{h.gstRate}%</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(h.totalValue)}</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(h.taxableValue)}</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(h.cgst)}</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(h.sgst)}</td>
                            <td style={{ textAlign: 'right' }} className="price-tag">
                              ₹{formatInr(h.totalTax)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {/* TAB 3: B2C INVOICE REGISTER */}
            {activeTab === 'invoices' && summary && (
              <>
                {(slabFilter !== null || hsnFilter !== null) && (
                  <div
                    style={{
                      marginBottom: 10,
                      padding: '8px 12px',
                      backgroundColor: '#eff6ff',
                      border: '1px solid #bfdbfe',
                      borderRadius: 4,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: '0.82rem',
                      color: '#1e40af',
                    }}
                  >
                    <span>
                      <strong>Drill-Down Active:</strong> Showing {filteredInvoices.length} invoice(s) matching{' '}
                      {slabFilter !== null
                        ? `GST Slab ${slabFilter}%`
                        : `HSN ${hsnFilter?.hsnCode} (${hsnFilter?.gstRate}%)`}
                    </span>
                    <button
                      type="button"
                      className="btn secondary-btn"
                      onClick={() => {
                        setSlabFilter(null);
                        setHsnFilter(null);
                      }}
                      style={{
                        padding: '2px 8px',
                        fontSize: '0.76rem',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <X size={12} /> Clear Filter
                    </button>
                  </div>
                )}

                <div className="table-responsive">
                  <table className="product-table">
                    <thead>
                      <tr>
                        <th>Invoice No</th>
                        <th>Date & Time</th>
                        <th>Customer</th>
                        <th style={{ textAlign: 'center' }}>Units</th>
                        <th style={{ textAlign: 'right' }}>Taxable (₹)</th>
                        <th style={{ textAlign: 'right' }}>CGST (₹)</th>
                        <th style={{ textAlign: 'right' }}>SGST (₹)</th>
                        <th style={{ textAlign: 'right' }}>Total GST (₹)</th>
                        <th style={{ textAlign: 'right' }}>Bill Total (₹)</th>
                        <th style={{ textAlign: 'center', width: '170px' }}>Drill-Down</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedInvoices.length === 0 ? (
                        <tr>
                          <td colSpan={10} style={{ textAlign: 'center', padding: '28px', color: '#64748b' }}>
                            {invoiceSearch || slabFilter !== null || hsnFilter !== null
                              ? 'No invoices match your filter.'
                              : 'No sales invoices in this period.'}
                          </td>
                        </tr>
                      ) : (
                        paginatedInvoices.map((inv) => (
                          <tr
                            key={inv.saleId}
                            onClick={() => setDrilldownInvoice(inv)}
                            title="Click to inspect itemized HSN & GST breakdown for this invoice"
                            style={{ cursor: 'pointer' }}
                          >
                            <td>
                              <span className="barcode-tag font-semibold">{inv.invoiceNo}</span>
                            </td>
                            <td style={{ fontSize: '0.8rem' }}>{inv.dateStr}</td>
                            <td>
                              <div className="font-semibold">{inv.customerName}</div>
                              {inv.customerPhone && (
                                <div style={{ fontSize: '0.74rem', color: '#64748b' }}>{inv.customerPhone}</div>
                              )}
                            </td>
                            <td style={{ textAlign: 'center' }}>{inv.itemCount}</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(inv.taxableValue)}</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(inv.cgst)}</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(inv.sgst)}</td>
                            <td style={{ textAlign: 'right', color: '#055e37', fontWeight: 600 }}>
                              ₹{formatInr(inv.totalTax)}
                            </td>
                            <td style={{ textAlign: 'right' }} className="price-tag">
                              ₹{formatInr(inv.grossTotal)}
                            </td>
                            <td style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                              <div style={{ display: 'inline-flex', gap: 4 }}>
                                <button
                                  type="button"
                                  className="btn-icon"
                                  onClick={() => setDrilldownInvoice(inv)}
                                  title="Inspect itemized tax breakdown"
                                  style={{
                                    padding: '3px 7px',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    color: '#1d4ed8',
                                    borderColor: '#bfdbfe',
                                    background: '#eff6ff',
                                  }}
                                >
                                  <ReceiptText size={13} />
                                  Tax
                                </button>
                                <button
                                  type="button"
                                  className="btn-icon"
                                  disabled={loadingSaleId === inv.saleId}
                                  onClick={() => handleViewInvoice(inv.saleId, inv.invoiceNo)}
                                  title="Inspect or reprint thermal receipt"
                                  style={{ padding: '3px 7px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                                >
                                  <Eye size={13} />
                                  {loadingSaleId === inv.saleId ? '...' : 'Receipt'}
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <Pagination
                  currentPage={safePage}
                  totalPages={totalInvPages}
                  pageSize={pageSize}
                  totalItems={filteredInvoices.length}
                  onPageChange={setCurrentPage}
                  onPageSizeChange={(newSize) => {
                    setPageSize(newSize);
                    setCurrentPage(1);
                  }}
                />
              </>
            )}

            {/* TAB 4: PURCHASE INPUT TAX CREDIT (GSTR-3B) */}
            {activeTab === 'itc' && summary && (
              <>
                <div className="table-responsive">
                  <table className="product-table">
                    <thead>
                      <tr>
                        <th>Vendor Invoice No</th>
                        <th>Supplier</th>
                        <th>Supplier GSTIN</th>
                        <th>Date</th>
                        <th style={{ textAlign: 'center' }}>Units</th>
                        <th style={{ textAlign: 'right' }}>Taxable Cost (₹)</th>
                        <th style={{ textAlign: 'right' }}>Input CGST (₹)</th>
                        <th style={{ textAlign: 'right' }}>Input SGST (₹)</th>
                        <th style={{ textAlign: 'right' }}>Eligible ITC (₹)</th>
                        <th style={{ textAlign: 'right' }}>Bill Amount (₹)</th>
                        <th style={{ textAlign: 'center' }}>Drill-Down</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.purchaseItc.length === 0 ? (
                        <tr>
                          <td colSpan={11} style={{ textAlign: 'center', padding: '28px', color: '#64748b' }}>
                            No received purchase bills found in this period.
                          </td>
                        </tr>
                      ) : (
                        summary.purchaseItc.map((p) => (
                          <tr
                            key={p.purchaseId}
                            onClick={() => handleViewPurchase(p.purchaseId)}
                            title="Click to inspect line items on this supplier purchase invoice"
                            style={{ cursor: 'pointer' }}
                          >
                            <td>
                              <span className="barcode-tag font-semibold">{p.invoiceNo}</span>
                            </td>
                            <td className="font-semibold">{p.supplierName}</td>
                            <td>
                              {p.supplierGstin ? (
                                <span className="barcode-tag">{p.supplierGstin}</span>
                              ) : (
                                <span style={{ color: '#94a3b8', fontSize: '0.78rem' }}>Unregistered</span>
                              )}
                            </td>
                            <td>{p.purchaseDate}</td>
                            <td style={{ textAlign: 'center' }}>{p.itemCount}</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(p.taxableValue)}</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(p.cgst)}</td>
                            <td style={{ textAlign: 'right' }}>₹{formatInr(p.sgst)}</td>
                            <td style={{ textAlign: 'right', color: '#7c3aed', fontWeight: 700 }}>
                              ₹{formatInr(p.totalItc)}
                            </td>
                            <td style={{ textAlign: 'right' }} className="price-tag">
                              ₹{formatInr(p.totalAmount)}
                            </td>
                            <td style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                className="btn-icon"
                                disabled={loadingPurchaseId === p.purchaseId}
                                onClick={() => handleViewPurchase(p.purchaseId)}
                                title="Inspect supplier bill line items"
                                style={{ padding: '3px 7px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                              >
                                <Eye size={13} />
                                {loadingPurchaseId === p.purchaseId ? '...' : 'Items'}
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {summary.purchaseItc.length > 0 && (
                      <tfoot>
                        <tr style={{ background: '#f5f3ff', fontWeight: 700 }}>
                          <td colSpan={4}>Total Purchase Input Credit:</td>
                          <td style={{ textAlign: 'center' }}>
                            {summary.purchaseItc.reduce((s, p) => s + p.itemCount, 0)}
                          </td>
                          <td style={{ textAlign: 'right' }}>₹{formatInr(summary.totalItcTaxable)}</td>
                          <td style={{ textAlign: 'right' }}>₹{formatInr(summary.totalItcCgst)}</td>
                          <td style={{ textAlign: 'right' }}>₹{formatInr(summary.totalItcSgst)}</td>
                          <td style={{ textAlign: 'right', color: '#7c3aed' }}>
                            ₹{formatInr(summary.totalItcAvailable)}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            ₹{formatInr(summary.purchaseItc.reduce((s, p) => s + p.totalAmount, 0))}
                          </td>
                          <td></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* Invoice Item-Level GST Audit Drill-Down Modal */}
      <InvoiceGstDrilldownModal
        invoice={drilldownInvoice}
        onClose={() => setDrilldownInvoice(null)}
        loadingReceipt={loadingSaleId !== null}
        onOpenReceipt={async (saleId, invoiceNo) => {
          const ok = await handleViewInvoice(saleId, invoiceNo);
          if (ok) {
            setDrilldownInvoice(null);
          }
          return ok;
        }}
      />

      {/* Supplier Purchase Bill Drill-Down Modal */}
      <PurchaseDetailsModal
        order={drilldownPurchase}
        onClose={() => setDrilldownPurchase(null)}
      />

      {/* Receipt Inspection Modal */}
      {viewingSale && (
        <ReceiptModal
          sale={viewingSale}
          onClose={() => setViewingSale(null)}
        />
      )}
    </div>
  );
}

export default GstReportPage;
