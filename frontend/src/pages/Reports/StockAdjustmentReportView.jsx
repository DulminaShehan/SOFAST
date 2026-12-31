import React, { useState, useEffect, useCallback } from 'react';
import api from '../../services/api';

function StockAdjustmentReportView() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reportData, setReportData] = useState({
    company: { name: 'SOFAST (PVT) LTD', address: '7E, MADDEGODA ROAD, MATHUGAMA', phones: '034-2210680, 074-0295088' },
    adjustments: [],
    flatItems: [],
    adjustTypes: [],
    summary: {
      totalAdjustments: 0,
      totalItemsCount: 0,
      totalAddedQty: 0,
      totalRemovedQty: 0,
      netQtyChange: 0,
    },
  });

  // Filters
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [adjustType, setAdjustType] = useState('All');
  const [direction, setDirection] = useState('All');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('date_desc');
  const [viewMode, setViewMode] = useState('items'); // 'items' | 'summary'

  const fetchReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (startDate) params.append('startDate', startDate);
      if (endDate) params.append('endDate', endDate);
      if (adjustType !== 'All') params.append('adjustType', adjustType);
      if (direction !== 'All') params.append('direction', direction);
      if (search.trim()) params.append('search', search.trim());
      if (sortBy) params.append('sortBy', sortBy);

      const res = await api.get(`/reports/stock-adjustments?${params.toString()}`);
      if (res.data?.success) {
        setReportData(res.data);
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load Stock Adjustment Report');
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, adjustType, direction, search, sortBy]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  useEffect(() => {
    const handleDbUpdate = () => fetchReport();
    window.addEventListener('sofast:database-updated', handleDbUpdate);
    return () => window.removeEventListener('sofast:database-updated', handleDbUpdate);
  }, [fetchReport]);

  const handleExportCsv = () => {
    const rows = reportData.flatItems || [];
    if (rows.length === 0) return;
    const headers = [
      'Adjustment No',
      'Date',
      'Adjust Type',
      'Action',
      'Item Code',
      'Description',
      'Bar Code',
      'Category',
      'Rack / Bin',
      'Previous Stock',
      'Adjust Qty',
      'New Stock',
      'User',
      'Remarks',
    ];
    const csvRows = rows.map((r) => [
      `"${r.adjustmentNumber || ''}"`,
      `"${r.date || ''}"`,
      `"${(r.adjustType || '').replace(/"/g, '""')}"`,
      `"${r.adjustDirection === 'deduct' ? 'Remove (-)' : 'Add (+)'}"`,
      `"${r.code || ''}"`,
      `"${(r.description || '').replace(/"/g, '""')}"`,
      `"${r.barcode || ''}"`,
      `"${(r.category || '').replace(/"/g, '""')}"`,
      `"${(r.rackBin || '').replace(/"/g, '""')}"`,
      r.previousStock ?? 0,
      r.adjustDirection === 'deduct' ? -Number(r.quantity || 0) : Number(r.quantity || 0),
      r.newStock ?? 0,
      `"${r.createdBy || ''}"`,
      `"${(r.remark || '').replace(/"/g, '""')}"`,
    ]);
    const csv = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...csvRows.map((x) => x.join(','))].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csv));
    link.setAttribute('download', `SOFAST_Stock_Adjustment_Report_${new Date().toLocaleDateString('en-CA')}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleClearFilters = () => {
    setStartDate('');
    setEndDate('');
    setAdjustType('All');
    setDirection('All');
    setSearch('');
    setSortBy('date_desc');
  };

  const { summary, flatItems, adjustments, adjustTypes, company } = reportData;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '10px' }}>
      {/* Filter Toolbar (hidden on print) */}
      <div
        className="no-print"
        style={{
          background: '#ffffff',
          border: '1px solid #cbd5e1',
          borderRadius: '4px',
          padding: '10px 12px',
          display: 'flex',
          flexWrap: 'wrap',
          gap: '10px',
          alignItems: 'flex-end',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
          <label style={{ fontSize: '11px', fontWeight: 700, color: '#0f2a4a' }}>From Date</label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            style={{ height: '28px', padding: '2px 6px', fontSize: '12px', border: '1px solid #94a3b8', borderRadius: '2px' }}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
          <label style={{ fontSize: '11px', fontWeight: 700, color: '#0f2a4a' }}>To Date</label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            style={{ height: '28px', padding: '2px 6px', fontSize: '12px', border: '1px solid #94a3b8', borderRadius: '2px' }}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '170px' }}>
          <label style={{ fontSize: '11px', fontWeight: 700, color: '#0f2a4a' }}>Adjust Type</label>
          <select
            value={adjustType}
            onChange={(e) => setAdjustType(e.target.value)}
            style={{ height: '28px', padding: '2px 6px', fontSize: '12px', border: '1px solid #94a3b8', borderRadius: '2px' }}
          >
            <option value="All">All Types</option>
            {adjustTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '140px' }}>
          <label style={{ fontSize: '11px', fontWeight: 700, color: '#0f2a4a' }}>Action</label>
          <select
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
            style={{ height: '28px', padding: '2px 6px', fontSize: '12px', border: '1px solid #94a3b8', borderRadius: '2px' }}
          >
            <option value="All">All (Add &amp; Remove)</option>
            <option value="add">+ Add Stock Only</option>
            <option value="deduct">− Remove Stock Only</option>
          </select>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', flex: 1, minWidth: '190px' }}>
          <label style={{ fontSize: '11px', fontWeight: 700, color: '#0f2a4a' }}>Search</label>
          <input
            type="text"
            placeholder="Adj No, Item Code, Description, Barcode, Rack/Bin..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ height: '28px', padding: '2px 8px', fontSize: '12px', border: '1px solid #94a3b8', borderRadius: '2px' }}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
          <label style={{ fontSize: '11px', fontWeight: 700, color: '#0f2a4a' }}>View Mode</label>
          <select
            value={viewMode}
            onChange={(e) => setViewMode(e.target.value)}
            style={{ height: '28px', padding: '2px 6px', fontSize: '12px', border: '1px solid #94a3b8', borderRadius: '2px' }}
          >
            <option value="items">Detailed Item Movements</option>
            <option value="summary">Adjustment Notes Summary</option>
          </select>
        </div>

        <div style={{ display: 'flex', gap: '6px' }}>
          <button
            type="button"
            onClick={handleClearFilters}
            style={{ height: '28px', padding: '0 10px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', background: '#f1f5f9', border: '1px solid #94a3b8', borderRadius: '3px' }}
          >
            Reset
          </button>
          <button
            type="button"
            onClick={fetchReport}
            style={{ height: '28px', padding: '0 10px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', background: '#1f5fae', color: '#fff', border: '1px solid #174a8b', borderRadius: '3px' }}
          >
            {loading ? 'Loading...' : 'Refresh'}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            style={{ height: '28px', padding: '0 10px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', background: '#15803d', color: '#fff', border: '1px solid #166534', borderRadius: '3px' }}
          >
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            style={{ height: '28px', padding: '0 10px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', background: '#0f2a4a', color: '#fff', border: '1px solid #091d34', borderRadius: '3px' }}
          >
            Print
          </button>
        </div>
      </div>

      {error && (
        <div style={{ padding: '8px 12px', background: '#fee2e2', border: '1px solid #fca5a5', color: '#991b1b', borderRadius: '3px', fontSize: '12px' }}>
          {error}
        </div>
      )}

      {/* Summary KPI Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(140px, 1fr))', gap: '8px' }}>
        <div style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '4px', padding: '8px 12px' }}>
          <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Total Adjustments</div>
          <div style={{ fontSize: '18px', fontWeight: 800, color: '#0f2a4a' }}>{summary.totalAdjustments}</div>
        </div>
        <div style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '4px', padding: '8px 12px' }}>
          <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Adjusted Item Lines</div>
          <div style={{ fontSize: '18px', fontWeight: 800, color: '#1f5fae' }}>{summary.totalItemsCount}</div>
        </div>
        <div style={{ background: '#f0fdf4', border: '1px solid #86efac', borderRadius: '4px', padding: '8px 12px' }}>
          <div style={{ fontSize: '11px', color: '#166534', fontWeight: 600 }}>Total Stock Added (+)</div>
          <div style={{ fontSize: '18px', fontWeight: 800, color: '#15803d' }}>+{summary.totalAddedQty}</div>
        </div>
        <div style={{ background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: '4px', padding: '8px 12px' }}>
          <div style={{ fontSize: '11px', color: '#991b1b', fontWeight: 600 }}>Total Stock Removed (−)</div>
          <div style={{ fontSize: '18px', fontWeight: 800, color: '#b91c1c' }}>−{summary.totalRemovedQty}</div>
        </div>
        <div style={{ background: '#eff6ff', border: '1px solid #93c5fd', borderRadius: '4px', padding: '8px 12px' }}>
          <div style={{ fontSize: '11px', color: '#1e40af', fontWeight: 600 }}>Net Stock Change</div>
          <div style={{ fontSize: '18px', fontWeight: 800, color: summary.netQtyChange >= 0 ? '#15803d' : '#b91c1c' }}>
            {summary.netQtyChange >= 0 ? `+${summary.netQtyChange}` : summary.netQtyChange}
          </div>
        </div>
      </div>

      {/* Printable Report Sheet */}
      <div style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '4px', padding: '12px' }}>
        <div style={{ textAlign: 'center', marginBottom: '10px', borderBottom: '2px solid #0f2a4a', paddingBottom: '8px' }}>
          <div style={{ fontSize: '16px', fontWeight: 800, color: '#0f2a4a' }}>{company?.name || 'SOFAST (PVT) LTD'}</div>
          <div style={{ fontSize: '11px', color: '#475569' }}>
            {company?.address} | Tel: {company?.phones}
          </div>
          <div style={{ fontSize: '13px', fontWeight: 800, marginTop: '4px', color: '#1f5fae', letterSpacing: '0.5px' }}>
            STOCK ADJUSTMENT REPORT ({viewMode === 'items' ? 'DETAILED ITEM MOVEMENTS' : 'ADJUSTMENT NOTES SUMMARY'})
          </div>
          {(startDate || endDate || adjustType !== 'All' || direction !== 'All') && (
            <div style={{ fontSize: '11px', color: '#334155', marginTop: '2px' }}>
              Filters: {startDate || 'Start'} to {endDate || 'Today'} | Type: {adjustType} | Action: {direction === 'All' ? 'Add & Remove' : direction === 'add' ? 'Add (+)' : 'Remove (-)'}
            </div>
          )}
        </div>

        <div style={{ overflowX: 'auto' }}>
          {viewMode === 'items' ? (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
              <thead>
                <tr style={{ background: '#dce8f8', color: '#0f2a4a' }}>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>#</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Adj. No</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Date</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Adjust Type</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Item Code</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Description</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Bar Code</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Category</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Rack/Bin</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'right' }}>Prev. Stock</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'right' }}>Adjust Qty</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'right' }}>New Stock</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>User</th>
                </tr>
              </thead>
              <tbody>
                {flatItems.length === 0 ? (
                  <tr>
                    <td colSpan={13} style={{ textAlign: 'center', padding: '28px', color: '#64748b' }}>
                      No stock adjustment records found for the selected filters.
                    </td>
                  </tr>
                ) : (
                  flatItems.map((row, idx) => (
                    <tr key={`${row.adjustmentNumber}-${row.code}-${idx}`} style={{ background: idx % 2 === 1 ? '#f8fafc' : '#ffffff' }}>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0' }}>{idx + 1}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0', fontWeight: 700 }}>{row.adjustmentNumber}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>{row.date}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0' }}>{row.adjustType}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0', fontWeight: 700 }}>{row.code}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0' }}>{row.description}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0' }}>{row.barcode || '-'}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0' }}>{row.category || '-'}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0' }}>{row.rackBin || '-'}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0', textAlign: 'right' }}>{row.previousStock}</td>
                      <td
                        style={{
                          padding: '5px 8px',
                          border: '1px solid #e2e8f0',
                          textAlign: 'right',
                          fontWeight: 700,
                          color: row.adjustDirection === 'deduct' ? '#b91c1c' : '#15803d',
                        }}
                      >
                        {row.adjustDirection === 'deduct' ? `-${row.quantity}` : `+${row.quantity}`}
                      </td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0', textAlign: 'right', fontWeight: 700 }}>
                        {row.newStock}
                      </td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0' }}>{row.createdBy || 'admin'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
              <thead>
                <tr style={{ background: '#dce8f8', color: '#0f2a4a' }}>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>#</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Adjustment No</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Date</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Adjust Type</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Action</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'right' }}>Items</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'right' }}>Total Qty</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Remarks</th>
                  <th style={{ padding: '6px 8px', border: '1px solid #cbd5e1', textAlign: 'left' }}>User</th>
                </tr>
              </thead>
              <tbody>
                {adjustments.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: '28px', color: '#64748b' }}>
                      No stock adjustment notes found.
                    </td>
                  </tr>
                ) : (
                  adjustments.map((adj, idx) => (
                    <tr key={adj._id || adj.adjustmentNumber} style={{ background: idx % 2 === 1 ? '#f8fafc' : '#ffffff' }}>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0' }}>{idx + 1}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0', fontWeight: 700 }}>{adj.adjustmentNumber}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0' }}>{adj.date}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0' }}>{adj.adjustType}</td>
                      <td
                        style={{
                          padding: '5px 8px',
                          border: '1px solid #e2e8f0',
                          fontWeight: 700,
                          color: adj.adjustDirection === 'deduct' ? '#b91c1c' : '#15803d',
                        }}
                      >
                        {adj.adjustDirection === 'deduct' ? '− Remove Stock' : '+ Add Stock'}
                      </td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0', textAlign: 'right' }}>
                        {(adj.lineItems || []).length}
                      </td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0', textAlign: 'right', fontWeight: 700 }}>
                        {adj.adjustDirection === 'deduct' ? `-${adj.totalQuantity}` : `+${adj.totalQuantity}`}
                      </td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0' }}>{adj.remark || '-'}</td>
                      <td style={{ padding: '5px 8px', border: '1px solid #e2e8f0' }}>{adj.createdBy || 'admin'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

export default StockAdjustmentReportView;
