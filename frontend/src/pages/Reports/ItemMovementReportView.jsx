import React, { useState, useEffect, useCallback, Fragment } from 'react';
import api from '../../services/api';

// Bin Card: per item an Opening Balance, every bill that moved it, and the running Balance.
// INV = invoice sale, GRN = goods received, RET = customer return,
// GREN = supplier return, ADJ = stock adjustment.

const pad = (n) => String(n).padStart(2, '0');
const toYmd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const firstOfMonth = () => {
  const d = new Date();
  return toYmd(new Date(d.getFullYear(), d.getMonth(), 1));
};
const fmt2 = (v) =>
  (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const showDate = (ymd) => (ymd ? ymd.split('-').reverse().join('/') : '');

const inputStyle = { height: '28px', padding: '2px 6px', fontSize: '12px', border: '1px solid #94a3b8', borderRadius: '2px' };
const labelStyle = { fontSize: '11px', fontWeight: 700, color: '#0f2a4a' };
const btn = (bg, color, border) => ({
  height: '28px',
  padding: '0 10px',
  fontSize: '12px',
  fontWeight: 600,
  cursor: 'pointer',
  background: bg,
  color,
  border: `1px solid ${border}`,
  borderRadius: '3px',
});

const EMPTY = {
  company: { name: 'SOFAST (PVT) LTD', address: '7E, MADDEGODA ROAD, MATHUGAMA', phones: '034-2210680, 074-0295088' },
  summary: {
    itemCount: 0, movementCount: 0, totalIn: 0, totalOut: 0, grnQty: 0, returnQty: 0, invoiceQty: 0,
    supplierReturnQty: 0, adjustInQty: 0, adjustOutQty: 0, net: 0, inValue: 0, outValue: 0,
    grnCount: 0, returnCount: 0, invoiceCount: 0, supplierReturnCount: 0, adjustmentCount: 0,
  },
  items: [],
};

// Printed bin card look: thin black grid, Arial, numbers right aligned
const BIN_CARD_CSS = `
.bincard-sheet { font-family: Arial, Helvetica, sans-serif; color: #000; }
.bincard-head-name { font-size: 13px; }
.bincard-head-line { font-size: 10px; line-height: 1.35; }
.bincard-title { font-size: 11px; font-weight: 700; margin: 8px 0 6px; }
.bincard-title span { margin-left: 18px; }
.bincard-table { width: 100%; border-collapse: collapse; font-size: 11px; }
.bincard-table th, .bincard-table td { border: 1px solid #000; padding: 1px 5px; white-space: nowrap; }
.bincard-table th { font-weight: 400; text-align: center; padding: 3px 5px; }
.bincard-table td.r { text-align: right; }
.bincard-table td.c { text-align: center; }
.bincard-table tr.bincard-item td { border-top: 1.5px solid #000; padding: 3px 5px; }
.bincard-table tr.bincard-close td { font-weight: 700; }
.bincard-table td.bincard-doc-type { width: 38px; }
.bincard-note { font-size: 9px; color: #444; margin-left: 4px; }
.bincard-table tbody tr.bincard-row:hover td { background: #f1f5f9; }
@media print {
  @page { size: A4 portrait; margin: 10mm; }
  .bincard-sheet-wrap { border: none !important; padding: 0 !important; }
  .bincard-table { font-size: 10px; }
  .bincard-table thead { display: table-header-group; }
  .bincard-table tr { page-break-inside: avoid; }
}
`;

const DIRECTION_TEXT = {
  IN: 'In only (GRN + Return + Adj. add)',
  OUT: 'Out only (Invoice + Supplier Return + Adj. deduct)',
};

function ItemMovementReportView() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState(EMPTY);

  const [startDate, setStartDate] = useState(firstOfMonth());
  const [endDate, setEndDate] = useState(toYmd(new Date()));
  const [direction, setDirection] = useState('All');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState('detail'); // 'detail' | 'summary'

  // Wait until typing stops before asking the server
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 400);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (startDate) params.append('startDate', startDate);
      if (endDate) params.append('endDate', endDate);
      if (direction !== 'All') params.append('type', direction);
      if (search) params.append('search', search);
      const res = await api.get(`/reports/item-movement?${params.toString()}`);
      if (res.data?.success) setData(res.data);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load Bin Card');
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, direction, search]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  useEffect(() => {
    const onDbUpdate = () => fetchReport();
    window.addEventListener('sofast:database-updated', onDbUpdate);
    return () => window.removeEventListener('sofast:database-updated', onDbUpdate);
  }, [fetchReport]);

  const handleReset = () => {
    setStartDate(firstOfMonth());
    setEndDate(toYmd(new Date()));
    setDirection('All');
    setSearchInput('');
    setSearch('');
    setViewMode('detail');
  };

  const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const handleExportCsv = () => {
    const items = data.items || [];
    if (items.length === 0) return;
    let lines;
    if (viewMode === 'summary') {
      lines = [
        [
          'Item Code', 'Description', 'Opening Balance', 'GRN In', 'Return In', 'Adj. In',
          'Invoice Out', 'Supplier Return Out', 'Adj. Out', 'Closing Balance', 'Current Stock',
        ].join(','),
        ...items.map((g) =>
          [
            csvCell(g.code), csvCell(g.description), g.openingBalance, g.grnQty, g.returnQty, g.adjustInQty,
            g.invoiceQty, g.supplierReturnQty, g.adjustOutQty, g.closingBalance, g.currentStock ?? '',
          ].join(',')
        ),
      ];
    } else {
      lines = [
        ['Item Code', 'Description', 'Type', 'Doc. No', 'Date', 'Qty', 'Discount', 'Rate', 'Value', 'Balance', 'Customer / Supplier', 'Reference', 'Note'].join(','),
      ];
      items.forEach((g) => {
        lines.push([csvCell(g.code), csvCell(g.description), 'OPENING', '', '', '', '', '', '', g.openingBalance, '', '', ''].join(','));
        g.movements.forEach((m) =>
          lines.push(
            [
              csvCell(g.code), csvCell(g.description), m.docType, csvCell(m.billNo), csvCell(showDate(m.date)),
              m.qty, m.discount, m.rate, m.value, m.balance, csvCell(m.party), csvCell(m.reference), csvCell(m.note),
            ].join(',')
          )
        );
      });
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `SOFAST_Bin_Card_${startDate || 'all'}_to_${endDate || 'all'}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const { summary, items, company } = data;
  const adjNet = (summary.adjustInQty || 0) - (summary.adjustOutQty || 0);

  const Kpi = ({ title, value, sub, color, bg = '#ffffff', border = '#cbd5e1' }) => (
    <div style={{ background: bg, border: `1px solid ${border}`, borderRadius: '4px', padding: '8px 12px' }}>
      <div style={{ fontSize: '11px', color: '#475569', fontWeight: 600 }}>{title}</div>
      <div style={{ fontSize: '18px', fontWeight: 800, color }}>{value}</div>
      {sub && <div style={{ fontSize: '10px', color: '#64748b' }}>{sub}</div>}
    </div>
  );

  const emptyText = loading ? 'Loading...' : 'No item movements found for the selected filters.';

  return (
    <div className="item-movement-report" style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '10px' }}>
      <style>{BIN_CARD_CSS}</style>

      {/* Filters (not printed) */}
      <div
        className="no-print"
        style={{
          background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '4px', padding: '10px 12px',
          display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-end',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
          <label style={labelStyle} htmlFor="imr-from">From Date</label>
          <input id="imr-from" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} style={inputStyle} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
          <label style={labelStyle} htmlFor="imr-to">To Date</label>
          <input id="imr-to" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} style={inputStyle} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '170px' }}>
          <label style={labelStyle} htmlFor="imr-type">In / Out</label>
          <select id="imr-type" value={direction} onChange={(e) => setDirection(e.target.value)} style={inputStyle}>
            <option value="All">All (In &amp; Out)</option>
            <option value="IN">{DIRECTION_TEXT.IN}</option>
            <option value="OUT">{DIRECTION_TEXT.OUT}</option>
          </select>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', flex: 1, minWidth: '220px' }}>
          <label style={labelStyle} htmlFor="imr-search">Item Search</label>
          <input
            id="imr-search"
            type="text"
            placeholder="Item Code or Description..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') setSearch(searchInput.trim());
            }}
            style={{ ...inputStyle, padding: '2px 8px' }}
          />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
          <label style={labelStyle} htmlFor="imr-view">View</label>
          <select id="imr-view" value={viewMode} onChange={(e) => setViewMode(e.target.value)} style={inputStyle}>
            <option value="detail">Bin Card (bill wise with balance)</option>
            <option value="summary">Item Totals Only</option>
          </select>
        </div>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button type="button" onClick={handleReset} style={btn('#f1f5f9', '#0f172a', '#94a3b8')}>Reset</button>
          <button type="button" onClick={fetchReport} style={btn('#1f5fae', '#fff', '#174a8b')}>{loading ? 'Loading...' : 'Refresh'}</button>
          <button type="button" onClick={handleExportCsv} style={btn('#15803d', '#fff', '#166534')}>Export CSV</button>
          <button type="button" onClick={() => window.print()} style={btn('#0f2a4a', '#fff', '#091d34')}>Print</button>
        </div>
      </div>

      {error && (
        <div className="no-print" style={{ padding: '8px 12px', background: '#fee2e2', border: '1px solid #fca5a5', color: '#991b1b', borderRadius: '3px', fontSize: '12px' }}>
          {error}
        </div>
      )}

      {/* Totals (not printed) */}
      <div className="no-print" style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(140px, 1fr))', gap: '8px' }}>
        <Kpi title="Items" value={summary.itemCount} sub={`${summary.movementCount} bill lines`} color="#0f2a4a" />
        <Kpi title="IN — GRN" value={`+${fmt2(summary.grnQty)}`} sub={`${summary.grnCount} GRN(s)`} color="#15803d" bg="#f0fdf4" border="#86efac" />
        <Kpi title="IN — Customer Return" value={`+${fmt2(summary.returnQty)}`} sub={`${summary.returnCount} return(s)`} color="#0369a1" bg="#f0f9ff" border="#7dd3fc" />
        <Kpi title="OUT — Invoice Sales" value={`−${fmt2(summary.invoiceQty)}`} sub={`${summary.invoiceCount} invoice(s)`} color="#b91c1c" bg="#fef2f2" border="#fca5a5" />
        <Kpi
          title="Supplier Return / Adjustment"
          value={`−${fmt2(summary.supplierReturnQty)} / ${adjNet >= 0 ? '+' : '−'}${fmt2(Math.abs(adjNet))}`}
          sub={`${summary.supplierReturnCount} GREN, ${summary.adjustmentCount} ADJ`}
          color="#7c2d12"
          bg="#fff7ed"
          border="#fdba74"
        />
      </div>

      {/* Printable bin card */}
      <div className="bincard-sheet-wrap" style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '4px', padding: '14px 16px' }}>
        <div className="bincard-sheet">
          <div className="bincard-head-name">{company?.name || 'SOFAST (PVT) LTD'}</div>
          <div className="bincard-head-line">{company?.address}</div>
          <div className="bincard-head-line">{company?.phones}</div>
          <div className="bincard-title">
            {viewMode === 'summary' ? 'BINCARD SUMMARY' : 'BINCARD REPORT'}
            <span>From {startDate ? showDate(startDate) : 'Beginning'}</span>
            <span>To {endDate ? showDate(endDate) : 'Today'}</span>
            {direction !== 'All' && <span>{DIRECTION_TEXT[direction]}</span>}
            {search && <span>Search: {search}</span>}
          </div>

          <div style={{ overflowX: 'auto' }}>
            {viewMode === 'summary' ? (
              <table className="bincard-table">
                <thead>
                  <tr>
                    <th>Item Code</th>
                    <th>Description</th>
                    <th>Opening</th>
                    <th>GRN In</th>
                    <th>Return In</th>
                    <th>Adj. In</th>
                    <th>Invoice Out</th>
                    <th>Sup. Return</th>
                    <th>Adj. Out</th>
                    <th>Closing</th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="c" style={{ padding: '24px' }}>{emptyText}</td>
                    </tr>
                  ) : (
                    items.map((g) => (
                      <tr key={g.code} className="bincard-row">
                        <td>{g.code}</td>
                        <td style={{ whiteSpace: 'normal' }}>{g.description}</td>
                        <td className="r">{fmt2(g.openingBalance)}</td>
                        <td className="r">{g.grnQty ? fmt2(g.grnQty) : ''}</td>
                        <td className="r">{g.returnQty ? fmt2(g.returnQty) : ''}</td>
                        <td className="r">{g.adjustInQty ? fmt2(g.adjustInQty) : ''}</td>
                        <td className="r">{g.invoiceQty ? fmt2(-g.invoiceQty) : ''}</td>
                        <td className="r">{g.supplierReturnQty ? fmt2(-g.supplierReturnQty) : ''}</td>
                        <td className="r">{g.adjustOutQty ? fmt2(-g.adjustOutQty) : ''}</td>
                        <td className="r" style={{ fontWeight: 700 }}>{fmt2(g.closingBalance)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            ) : (
              <table className="bincard-table">
                <thead>
                  <tr>
                    <th></th>
                    <th>Doc. No</th>
                    <th>Date</th>
                    <th style={{ textAlign: 'right' }}>Qty</th>
                    <th style={{ textAlign: 'right' }}>Discount</th>
                    <th style={{ textAlign: 'right' }}>Rate</th>
                    <th style={{ textAlign: 'right' }}>Value</th>
                    <th>Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="c" style={{ padding: '24px' }}>{emptyText}</td>
                    </tr>
                  ) : (
                    items.map((g) => (
                      <Fragment key={g.code}>
                        <tr className="bincard-item">
                          <td>Item:</td>
                          <td colSpan={5} style={{ whiteSpace: 'normal' }}>
                            {g.code}
                            {g.description ? <span style={{ marginLeft: '14px' }}>{g.description}</span> : null}
                          </td>
                          <td className="r">Opening Balance</td>
                          <td className="r">{fmt2(g.openingBalance)}</td>
                        </tr>
                        {g.movements.map((m, i) => (
                          <tr
                            key={`${g.code}-${m.type}-${m.billNo}-${i}`}
                            className="bincard-row"
                            title={[m.party, m.reference, m.note].filter(Boolean).join(' | ')}
                          >
                            <td className="bincard-doc-type">{m.docType}</td>
                            <td className="r">
                              {m.billNo}
                              {m.note === 'Damaged' && <span className="bincard-note">(Damaged)</span>}
                            </td>
                            <td>{showDate(m.date)}</td>
                            <td className="r">{fmt2(m.qty)}</td>
                            <td className="r">{fmt2(m.discount)}</td>
                            <td className="r">{fmt2(m.rate)}</td>
                            <td className="r">{fmt2(m.value)}</td>
                            <td className="r">{fmt2(m.balance)}</td>
                          </tr>
                        ))}
                        <tr className="bincard-close">
                          <td></td>
                          <td colSpan={5} className="r" style={{ fontWeight: 400 }}>
                            In {fmt2(g.totalIn)} &nbsp; Out {fmt2(-g.totalOut)}
                          </td>
                          <td className="r">Closing Balance</td>
                          <td className="r">{fmt2(g.closingBalance)}</td>
                        </tr>
                      </Fragment>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default ItemMovementReportView;
