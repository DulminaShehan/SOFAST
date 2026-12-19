import React, { useState, useEffect, useMemo, useCallback, Fragment } from 'react';
import api from '../../services/api';
import './GrnGrenCombinedReportView.css';

/**
 * GRN & G.R.E.N. Combined Report
 * One register of goods received from suppliers (GRN) and goods returned to suppliers (G.R.E.N.),
 * in date order, with purchases, returns and net purchases.
 * Uses the existing /reports/grn and /reports/goods-return-notes endpoints (read only).
 */

const todayIso = () => new Date().toISOString().split('T')[0];
const firstOfMonthIso = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1, 12).toISOString().split('T')[0];
};

const money = (n) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyFmt = (n) => {
  const v = Math.round(Number(n || 0) * 100) / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
};
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
// "14/12/2026" -> "2026-12-14" (rawDate is used when present)
const toIsoDate = (raw, display) => {
  if (raw && /^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const m = String(display || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
};
const showDate = (iso) => {
  if (!iso) return '-';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};

function GrnGrenCombinedReportView({ refreshKey }) {
  const [startDate, setStartDate] = useState(firstOfMonthIso);
  const [endDate, setEndDate] = useState(todayIso);
  const [supplier, setSupplier] = useState('All');
  const [docType, setDocType] = useState('All');
  const [search, setSearch] = useState('');
  const [showItems, setShowItems] = useState(false);
  const [includeDrafts, setIncludeDrafts] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [grnDocs, setGrnDocs] = useState([]);
  const [grenDocs, setGrenDocs] = useState([]);
  const [expanded, setExpanded] = useState({});

  const fetchData = useCallback(async () => {
    if (startDate && endDate && startDate > endDate) {
      setError('From Date cannot be later than To Date.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const params = { startDate, endDate };
      const [grnRes, grenRes] = await Promise.all([
        api.get('/reports/grn', { params: { ...params, limit: 0, page: 1 } }),
        api.get('/reports/goods-return-notes', { params: { ...params, limit: 0 } }),
      ]);
      setGrnDocs(grnRes.data?.data || []);
      setGrenDocs(grenRes.data?.notes || grenRes.data?.data || []);
    } catch (err) {
      console.error('Failed to load GRN / G.R.E.N. report:', err);
      setError(err.response?.data?.message || 'Could not load the report from the server.');
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate]);

  useEffect(() => {
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDate, endDate, refreshKey]);

  // Normalise both document types into one row shape
  const allRows = useMemo(() => {
    const grnRows = grnDocs
      .filter((g) => !['cancelled', 'deleted', 'reversed'].includes(String(g.status || '').toLowerCase()))
      .map((g) => {
        const lines = (g.lineItems || []).map((li) => ({
          code: li.code || li.itemCode || '',
          description: li.description || '',
          qty: num(li.quantity ?? li.receivedQuantity),
          price: num(li.unitPrice ?? li.purchasePrice ?? li.rate),
          discount: num(li.discount),
          value: num(li.totalValue ?? li.lineValue ?? li.value),
        }));
        return {
          key: `GRN-${g._id || g.grnNumber}`,
          type: 'GRN',
          docNo: String(g.grnNumber ?? g.no ?? ''),
          date: toIsoDate(g.rawDate, g.date),
          supplierCode: g.supplierCode || '',
          supplierName: g.supplierName || g.supplier || '',
          invoiceNo: g.supplierInvoiceNo || g.invoice || '',
          refGrn: '',
          itemsCount: num(g.itemsCount) || lines.length,
          qty: num(g.totalQuantity) || lines.reduce((a, l) => a + l.qty, 0),
          value: num(g.totalValue ?? g.grandTotal),
          note: g.note || g.remark || '',
          isDraft: g.isPosted === false,
          lines,
        };
      });

    const grenRows = grenDocs
      .filter((n) => !['cancelled', 'deleted', 'reversed'].includes(String(n.status || '').toLowerCase()))
      .map((n) => {
        const lines = (n.lineItems || n.items || []).map((li) => ({
          code: li.code || li.itemCode || '',
          description: li.description || '',
          qty: num(li.qtyReturn ?? li.returnQuantity ?? li.quantity),
          price: num(li.unitPrice ?? li.purchasePrice ?? li.rate),
          discount: num(li.discount),
          value: num(li.returnValue ?? li.totalValue ?? li.value),
        }));
        return {
          key: `GREN-${n._id || n.grenNumber}`,
          type: 'GREN',
          docNo: String(n.grenNumber ?? n.returnNumber ?? n.no ?? ''),
          date: toIsoDate(n.rawDate, n.date),
          supplierCode: n.supplierCode || '',
          supplierName: n.supplierName || n.supplier || '',
          invoiceNo: n.supplierInvoiceNo || n.invoice || '',
          refGrn: n.originalGrnNumber || n.grnReference || '',
          itemsCount: num(n.totalItems) || lines.length,
          qty: num(n.totalReturnedQuantity ?? n.totalQuantity) || lines.reduce((a, l) => a + l.qty, 0),
          value: num(n.totalReturnValue ?? n.returnTotal ?? n.subTotal),
          note: n.note || n.remarks || '',
          isDraft: false,
          lines,
        };
      });

    // Date order; on the same day the GRN comes before its returns
    return [...grnRows, ...grenRows].sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.type !== b.type) return a.type === 'GRN' ? -1 : 1;
      return (parseInt(a.docNo.replace(/\D/g, ''), 10) || 0) - (parseInt(b.docNo.replace(/\D/g, ''), 10) || 0);
    });
  }, [grnDocs, grenDocs]);

  const supplierOptions = useMemo(() => {
    const map = new Map();
    allRows.forEach((r) => {
      const name = r.supplierName || r.supplierCode;
      if (name && !map.has(name)) map.set(name, r.supplierCode);
    });
    return [...map.keys()].sort((a, b) => a.localeCompare(b));
  }, [allRows]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRows.filter((r) => {
      if (!includeDrafts && r.isDraft) return false;
      if (docType !== 'All' && r.type !== docType) return false;
      if (supplier !== 'All' && (r.supplierName || r.supplierCode) !== supplier) return false;
      if (!q) return true;
      const hay = [
        r.docNo,
        r.refGrn,
        r.invoiceNo,
        r.supplierName,
        r.supplierCode,
        r.note,
        ...r.lines.map((l) => `${l.code} ${l.description}`),
      ]
        .join(' ')
        .toLowerCase();
      return q.split(/\s+/).every((part) => hay.includes(part));
    });
  }, [allRows, includeDrafts, docType, supplier, search]);

  const totals = useMemo(() => {
    const t = { grnCount: 0, grenCount: 0, grnQty: 0, grenQty: 0, grnValue: 0, grenValue: 0 };
    rows.forEach((r) => {
      if (r.type === 'GRN') {
        t.grnCount += 1;
        t.grnQty += r.qty;
        t.grnValue += r.value;
      } else {
        t.grenCount += 1;
        t.grenQty += r.qty;
        t.grenValue += r.value;
      }
    });
    t.netValue = t.grnValue - t.grenValue;
    t.netQty = t.grnQty - t.grenQty;
    t.returnRate = t.grnValue > 0 ? (t.grenValue / t.grnValue) * 100 : 0;
    return t;
  }, [rows]);

  // Running net balance down the register
  const rowsWithBalance = useMemo(() => {
    let bal = 0;
    return rows.map((r) => {
      bal += r.type === 'GRN' ? r.value : -r.value;
      return { ...r, balance: bal };
    });
  }, [rows]);

  const toggleRow = (key) => setExpanded((e) => ({ ...e, [key]: !e[key] }));
  const isOpen = (key) => showItems || !!expanded[key];

  const clearFilters = () => {
    setStartDate(firstOfMonthIso());
    setEndDate(todayIso());
    setSupplier('All');
    setDocType('All');
    setSearch('');
    setIncludeDrafts(false);
    setExpanded({});
  };

  const setQuickRange = (range) => {
    const now = new Date();
    if (range === 'today') {
      setStartDate(todayIso());
      setEndDate(todayIso());
    } else if (range === 'month') {
      setStartDate(firstOfMonthIso());
      setEndDate(todayIso());
    } else if (range === 'year') {
      setStartDate(`${now.getFullYear()}-01-01`);
      setEndDate(todayIso());
    } else {
      setStartDate('');
      setEndDate('');
    }
  };

  const exportCsv = () => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const out = [
      ['Date', 'Type', 'Doc No', 'Ref GRN', 'Supplier Code', 'Supplier', 'Supplier Invoice', 'Items', 'Qty', 'GRN Value', 'Return Value', 'Net Balance'].map(esc).join(','),
    ];
    rowsWithBalance.forEach((r) => {
      out.push(
        [
          showDate(r.date),
          r.type === 'GRN' ? 'GRN' : 'G.R.E.N.',
          r.docNo,
          r.refGrn,
          r.supplierCode,
          r.supplierName,
          r.invoiceNo,
          r.itemsCount,
          r.type === 'GRN' ? r.qty : -r.qty,
          r.type === 'GRN' ? r.value.toFixed(2) : '',
          r.type === 'GREN' ? r.value.toFixed(2) : '',
          r.balance.toFixed(2),
        ]
          .map(esc)
          .join(',')
      );
      if (showItems) {
        r.lines.forEach((l) => {
          out.push(['', '', '', '', l.code, l.description, '', '', l.qty, r.type === 'GRN' ? l.value.toFixed(2) : '', r.type === 'GREN' ? l.value.toFixed(2) : '', ''].map(esc).join(','));
        });
      }
    });
    out.push('');
    out.push(['', '', '', '', '', 'TOTAL', '', '', totals.netQty, totals.grnValue.toFixed(2), totals.grenValue.toFixed(2), totals.netValue.toFixed(2)].map(esc).join(','));
    const blob = new Blob([out.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `GRN_GREN_Report_${startDate || 'all'}_${endDate || 'all'}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const periodText =
    startDate || endDate ? `${startDate ? showDate(startDate) : 'Beginning'}  to  ${endDate ? showDate(endDate) : 'Today'}` : 'All dates';

  return (
    <div className="gg-report">
      {/* Filters */}
      <div className="gg-filters no-print">
        <div className="gg-filter">
          <label>From</label>
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div className="gg-filter">
          <label>To</label>
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </div>
        <div className="gg-filter">
          <label>Type</label>
          <select value={docType} onChange={(e) => setDocType(e.target.value)}>
            <option value="All">GRN + G.R.E.N.</option>
            <option value="GRN">GRN only</option>
            <option value="GREN">G.R.E.N. only</option>
          </select>
        </div>
        <div className="gg-filter">
          <label>Supplier</label>
          <select value={supplier} onChange={(e) => setSupplier(e.target.value)}>
            <option value="All">All Suppliers</option>
            {supplierOptions.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div className="gg-filter gg-filter-grow">
          <label>Search</label>
          <input
            type="text"
            placeholder="Doc no / GRN no / invoice no / supplier / item code..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="gg-filter-actions">
          <button type="button" className="gg-btn" onClick={clearFilters}>Clear</button>
          <button type="button" className="gg-btn" onClick={exportCsv} disabled={rows.length === 0}>Export CSV</button>
          <button type="button" className="gg-btn gg-btn-primary" onClick={() => window.print()} disabled={rows.length === 0}>
            Print
          </button>
        </div>
      </div>

      <div className="gg-subfilters no-print">
        <div className="gg-pills">
          <button type="button" className="gg-pill" onClick={() => setQuickRange('today')}>Today</button>
          <button type="button" className="gg-pill" onClick={() => setQuickRange('month')}>This Month</button>
          <button type="button" className="gg-pill" onClick={() => setQuickRange('year')}>This Year</button>
          <button type="button" className="gg-pill" onClick={() => setQuickRange('all')}>All Dates</button>
        </div>
        <label className="gg-check">
          <input type="checkbox" checked={showItems} onChange={(e) => setShowItems(e.target.checked)} />
          Show item lines
        </label>
        <label className="gg-check">
          <input type="checkbox" checked={includeDrafts} onChange={(e) => setIncludeDrafts(e.target.checked)} />
          Include draft GRNs (not posted to stock)
        </label>
        {loading && <span className="gg-loading">Loading…</span>}
      </div>

      {error && <div className="gg-error no-print">{error}</div>}

      {/* Summary */}
      <div className="gg-kpis">
        <div className="gg-kpi gg-kpi-grn">
          <span className="gg-kpi-label">Goods Received (GRN)</span>
          <span className="gg-kpi-value">Rs. {money(totals.grnValue)}</span>
          <span className="gg-kpi-sub">{totals.grnCount} GRN(s) &middot; {qtyFmt(totals.grnQty)} units</span>
        </div>
        <div className="gg-kpi gg-kpi-gren">
          <span className="gg-kpi-label">Returned to Supplier (G.R.E.N.)</span>
          <span className="gg-kpi-value">Rs. {money(totals.grenValue)}</span>
          <span className="gg-kpi-sub">{totals.grenCount} return(s) &middot; {qtyFmt(totals.grenQty)} units</span>
        </div>
        <div className="gg-kpi gg-kpi-net">
          <span className="gg-kpi-label">Net Purchases</span>
          <span className="gg-kpi-value">Rs. {money(totals.netValue)}</span>
          <span className="gg-kpi-sub">{qtyFmt(totals.netQty)} net units</span>
        </div>
        <div className="gg-kpi">
          <span className="gg-kpi-label">Return Rate</span>
          <span className="gg-kpi-value">{totals.returnRate.toFixed(2)}%</span>
          <span className="gg-kpi-sub">of GRN value returned</span>
        </div>
      </div>

      {/* The one combined report */}
      <div className="gg-sheet" id="printable-grn-gren-report">
        <div className="gg-sheet-head">
          <div>
            <div className="gg-company">SOFAST (PVT) LTD</div>
            <div className="gg-title">GRN &amp; G.R.E.N. Combined Report</div>
          </div>
          <div className="gg-sheet-meta">
            <div>Period: <strong>{periodText}</strong></div>
            <div>
              Type: <strong>{docType === 'All' ? 'GRN + G.R.E.N.' : docType === 'GRN' ? 'GRN only' : 'G.R.E.N. only'}</strong>
              {supplier !== 'All' && (
                <>
                  {' '}&middot; Supplier: <strong>{supplier}</strong>
                </>
              )}
            </div>
            <div>Printed: {new Date().toLocaleString()}</div>
          </div>
        </div>

        <div className="gg-table-wrap">
          <table className="gg-table">
            <thead>
              <tr>
                <th className="gg-col-toggle no-print"></th>
                <th>Date</th>
                <th>Type</th>
                <th>Doc No</th>
                <th>Ref GRN</th>
                <th>Supplier</th>
                <th>Supplier Inv No</th>
                <th>Note</th>
                <th className="r">Items</th>
                <th className="r">Qty</th>
                <th className="r">GRN Value</th>
                <th className="r">Return Value</th>
                <th className="r">Net Balance</th>
              </tr>
            </thead>
            <tbody>
              {rowsWithBalance.length === 0 ? (
                <tr>
                  <td colSpan={13} className="gg-empty">
                    {loading ? 'Loading…' : 'No GRN or G.R.E.N. found for the selected filters.'}
                  </td>
                </tr>
              ) : (
                rowsWithBalance.map((r) => {
                  const open = isOpen(r.key);
                  return (
                    <Fragment key={r.key}>
                      <tr className={`gg-doc ${r.type === 'GRN' ? 'is-grn' : 'is-gren'} ${r.isDraft ? 'is-draft' : ''}`} onClick={() => toggleRow(r.key)}>
                        <td className="gg-col-toggle no-print">{open ? '▾' : '▸'}</td>
                        <td>{showDate(r.date)}</td>
                        <td>
                          <span className={`gg-badge ${r.type === 'GRN' ? 'grn' : 'gren'}`}>
                            {r.type === 'GRN' ? 'GRN' : 'G.R.E.N.'}
                          </span>
                          {r.isDraft && <span className="gg-badge draft">Draft</span>}
                        </td>
                        <td className="b">{r.docNo}</td>
                        <td>{r.refGrn || '-'}</td>
                        <td title={r.supplierCode}>{r.supplierName || r.supplierCode || '-'}</td>
                        <td>{r.invoiceNo || '-'}</td>
                        <td title={r.note || ''}>{r.note || '-'}</td>
                        <td className="r">{r.itemsCount}</td>
                        <td className="r">{r.type === 'GRN' ? qtyFmt(r.qty) : `-${qtyFmt(r.qty)}`}</td>
                        <td className="r">{r.type === 'GRN' ? money(r.value) : ''}</td>
                        <td className="r gg-neg">{r.type === 'GREN' ? `(${money(r.value)})` : ''}</td>
                        <td className="r b">{money(r.balance)}</td>
                      </tr>
                      {open &&
                        r.lines.map((l, i) => (
                          <tr key={`${r.key}-l${i}`} className="gg-line">
                            <td className="gg-col-toggle no-print"></td>
                            <td></td>
                            <td colSpan={2} className="gg-line-code">{l.code}</td>
                            <td colSpan={4} className="gg-line-desc">{l.description}</td>
                            <td className="r gg-line-meta">
                              {money(l.price)}
                              {l.discount ? ` −${l.discount}%` : ''}
                            </td>
                            <td className="r">{r.type === 'GRN' ? qtyFmt(l.qty) : `-${qtyFmt(l.qty)}`}</td>
                            <td className="r">{r.type === 'GRN' ? money(l.value) : ''}</td>
                            <td className="r gg-neg">{r.type === 'GREN' ? `(${money(l.value)})` : ''}</td>
                            <td></td>
                          </tr>
                        ))}
                    </Fragment>
                  );
                })
              )}
            </tbody>
            {rowsWithBalance.length > 0 && (
              <tfoot>
                <tr>
                  <td className="gg-col-toggle no-print"></td>
                  <td colSpan={7}>
                    TOTAL &mdash; {totals.grnCount} GRN, {totals.grenCount} G.R.E.N.
                  </td>
                  <td className="r"></td>
                  <td className="r">{qtyFmt(totals.netQty)}</td>
                  <td className="r">{money(totals.grnValue)}</td>
                  <td className="r gg-neg">({money(totals.grenValue)})</td>
                  <td className="r">{money(totals.netValue)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <div className="gg-note">
          GRN = goods received from supplier (adds stock). G.R.E.N. = goods returned to supplier (removes stock).
          Net Balance = GRN value − returned value, running in date order. Cancelled / deleted documents are not included.
        </div>
      </div>
    </div>
  );
}

export default GrnGrenCombinedReportView;
