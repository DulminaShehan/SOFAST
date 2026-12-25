import React, { useState, useEffect, useMemo, Fragment } from 'react';
import api from '../../services/api';

const fmtMoney = (n) =>
  Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Daily Sales Bills & Return Bills Section
 * Shown inside Reports -> Daily Sales & Profit Report.
 * Loads actual Sales Invoices and Invoice Returns for the selected date range (defaults to Today).
 */
function DailySalesBillsSection({ startDate, endDate, search = '', onOpenInvoiceReport }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [invoices, setInvoices] = useState([]);
  const [returns, setReturns] = useState([]);
  const [viewFilter, setViewFilter] = useState('all'); // 'all' | 'bills' | 'returns'
  const [expandedInvoiceId, setExpandedInvoiceId] = useState(null);

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const [invRes, retRes] = await Promise.allSettled([
        api.get('/reports/invoices', {
          params: {
            dateFrom: startDate || undefined,
            dateTo: endDate || undefined,
            search: search.trim() || undefined,
            limit: 500,
            sortBy: 'date_desc',
          },
        }),
        api.get('/reports/invoice-returns', {
          params: {
            startDate: startDate || undefined,
            endDate: endDate || undefined,
            search: search.trim() || undefined,
            limit: 0,
          },
        }),
      ]);

      if (invRes.status === 'fulfilled' && invRes.value.data?.success) {
        setInvoices(invRes.value.data.data || []);
      } else {
        setInvoices([]);
      }

      if (retRes.status === 'fulfilled' && retRes.value.data?.success) {
        setReturns(retRes.value.data.data || []);
      } else {
        setReturns([]);
      }

      if (invRes.status === 'rejected' && retRes.status === 'rejected') {
        setError('Failed to load today’s bills and return bills.');
      }
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to load daily bills and returns.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [startDate, endDate, search]);

  const stats = useMemo(() => {
    const grossSales = invoices.reduce((s, inv) => s + Number(inv.netTotal ?? inv.totalAmount ?? inv.grandTotal ?? 0), 0);
    const totalPaid = invoices.reduce((s, inv) => s + Number(inv.amountPaid ?? inv.paidAmount ?? 0), 0);
    const totalBalance = invoices.reduce((s, inv) => s + Number(inv.outstandingBalance ?? 0), 0);
    const totalDiscount = invoices.reduce((s, inv) => s + Number(inv.totalDiscount ?? inv.discountAmount ?? 0), 0);

    const uniqueReturnNos = new Set(returns.map((r) => r.returnNumber || r.returnId || r._id));
    const totalReturns = returns.reduce((s, r) => s + Math.abs(Number(r.refundAmount ?? r.value ?? 0)), 0);

    const byMethod = {};
    invoices.forEach((inv) => {
      const m = String(inv.paymentMethod || 'Cash').trim();
      byMethod[m] = (byMethod[m] || 0) + Number(inv.netTotal ?? inv.totalAmount ?? inv.grandTotal ?? 0);
    });

    return {
      invoiceCount: invoices.length,
      grossSales,
      totalPaid,
      totalBalance,
      totalDiscount,
      returnBillCount: uniqueReturnNos.size,
      returnLineCount: returns.length,
      totalReturns,
      netDailySales: grossSales - totalReturns,
      byMethod,
    };
  }, [invoices, returns]);

  const dateLabel =
    startDate && endDate
      ? startDate === endDate
        ? startDate
        : `${startDate} to ${endDate}`
      : 'All Dates';

  return (
    <div
      style={{
        background: '#ffffff',
        border: '1px solid #cbd5e1',
        borderRadius: '6px',
        padding: '14px 16px',
        marginBottom: '16px',
        boxShadow: '0 1px 3px rgba(15, 23, 42, 0.06)',
      }}
    >
      {/* Header Row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          marginBottom: '12px',
          borderBottom: '1px solid #e2e8f0',
          paddingBottom: '10px',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: '15px', color: '#0f2a4a', fontWeight: 700 }}>
            Bills &amp; Return Bills Summary — {dateLabel}
          </h2>
          <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
            All Sales Invoices and Sales Return Bills recorded for the selected date range
          </div>
        </div>

        <div className="no-print" style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`reports-pill ${viewFilter === 'all' ? 'active' : ''}`}
            onClick={() => setViewFilter('all')}
          >
            All ({stats.invoiceCount + stats.returnBillCount})
          </button>
          <button
            type="button"
            className={`reports-pill ${viewFilter === 'bills' ? 'active' : ''}`}
            onClick={() => setViewFilter('bills')}
          >
            Sales Bills ({stats.invoiceCount})
          </button>
          <button
            type="button"
            className={`reports-pill ${viewFilter === 'returns' ? 'active' : ''}`}
            onClick={() => setViewFilter('returns')}
          >
            Return Bills ({stats.returnBillCount})
          </button>
          <button
            type="button"
            className="reports-pill"
            onClick={loadData}
            disabled={loading}
          >
            {loading ? 'Loading...' : 'Refresh'}
          </button>
          {typeof onOpenInvoiceReport === 'function' && (
            <button
              type="button"
              className="reports-pill"
              onClick={onOpenInvoiceReport}
            >
              Open Full Invoice Report
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          style={{
            background: '#fee2e2',
            border: '1px solid #fca5a5',
            color: '#991b1b',
            padding: '8px 10px',
            borderRadius: '4px',
            fontSize: '12px',
            marginBottom: '10px',
          }}
        >
          {error}
        </div>
      )}

      {/* Summary Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
          gap: '10px',
          marginBottom: '12px',
        }}
      >
        <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '5px', padding: '8px 10px' }}>
          <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#1e40af' }}>SALES BILLS</div>
          <div style={{ fontSize: '16px', fontWeight: 800, color: '#0f2a4a' }}>
            Rs. {fmtMoney(stats.grossSales)}
          </div>
          <div style={{ fontSize: '11px', color: '#475569' }}>
            {stats.invoiceCount} bill(s) | Disc: Rs. {fmtMoney(stats.totalDiscount)}
          </div>
        </div>

        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '5px', padding: '8px 10px' }}>
          <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#b91c1c' }}>RETURN BILLS</div>
          <div style={{ fontSize: '16px', fontWeight: 800, color: '#991b1b' }}>
            -Rs. {fmtMoney(stats.totalReturns)}
          </div>
          <div style={{ fontSize: '11px', color: '#475569' }}>
            {stats.returnBillCount} return bill(s) ({stats.returnLineCount} item line(s))
          </div>
        </div>

        <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '5px', padding: '8px 10px' }}>
          <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#166534' }}>NET DAILY SALES</div>
          <div style={{ fontSize: '16px', fontWeight: 800, color: '#15803d' }}>
            Rs. {fmtMoney(stats.netDailySales)}
          </div>
          <div style={{ fontSize: '11px', color: '#475569' }}>Sales Bills − Return Bills</div>
        </div>

        <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '5px', padding: '8px 10px' }}>
          <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#334155' }}>COLLECTED / BALANCE</div>
          <div style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a' }}>
            Paid: Rs. {fmtMoney(stats.totalPaid)}
          </div>
          <div style={{ fontSize: '11px', color: stats.totalBalance > 0 ? '#b91c1c' : '#475569' }}>
            Balance: Rs. {fmtMoney(stats.totalBalance)}
          </div>
        </div>
      </div>

      {/* Payment Method Breakdown Pills */}
      {Object.keys(stats.byMethod).length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px', fontSize: '11.5px' }}>
          <span style={{ fontWeight: 700, color: '#334155', alignSelf: 'center' }}>By Payment:</span>
          {Object.entries(stats.byMethod).map(([method, amt]) => (
            <span
              key={method}
              style={{
                background: '#f1f5f9',
                border: '1px solid #cbd5e1',
                borderRadius: '12px',
                padding: '2px 9px',
                color: '#0f172a',
                fontWeight: 600,
              }}
            >
              {method}: Rs. {fmtMoney(amt)}
            </span>
          ))}
        </div>
      )}

      {/* Sales Bills Table */}
      {(viewFilter === 'all' || viewFilter === 'bills') && (
        <div style={{ marginBottom: viewFilter === 'all' ? '16px' : 0 }}>
          <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#1e3a8a', marginBottom: '6px' }}>
            Sales Bills / Invoices ({invoices.length})
          </div>
          <div style={{ overflowX: 'auto', border: '1px solid #cbd5e1', borderRadius: '4px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px' }}>
              <thead>
                <tr style={{ background: '#e2e8f0', color: '#0f172a', textAlign: 'left' }}>
                  <th style={{ padding: '6px 8px', width: '28px' }}></th>
                  <th style={{ padding: '6px 8px' }}>Invoice No</th>
                  <th style={{ padding: '6px 8px' }}>Date</th>
                  <th style={{ padding: '6px 8px' }}>Customer</th>
                  <th style={{ padding: '6px 8px' }}>Method</th>
                  <th style={{ padding: '6px 8px', textAlign: 'right' }}>Discount</th>
                  <th style={{ padding: '6px 8px', textAlign: 'right' }}>Net Total</th>
                  <th style={{ padding: '6px 8px', textAlign: 'right' }}>Paid</th>
                  <th style={{ padding: '6px 8px', textAlign: 'right' }}>Balance</th>
                  <th style={{ padding: '6px 8px' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {loading && invoices.length === 0 ? (
                  <tr>
                    <td colSpan={10} style={{ textAlign: 'center', padding: '14px', color: '#64748b' }}>
                      Loading sales bills...
                    </td>
                  </tr>
                ) : invoices.length === 0 ? (
                  <tr>
                    <td colSpan={10} style={{ textAlign: 'center', padding: '14px', color: '#64748b' }}>
                      No sales bills found for {dateLabel}.
                    </td>
                  </tr>
                ) : (
                  invoices.map((inv) => {
                    const key = inv._id || inv.invoiceNumber;
                    const isOpen = expandedInvoiceId === key;
                    const netVal = Number(inv.netTotal ?? inv.totalAmount ?? inv.grandTotal ?? 0);
                    const paidVal = Number(inv.amountPaid ?? inv.paidAmount ?? 0);
                    const balVal = Number(inv.outstandingBalance ?? 0);
                    const discVal = Number(inv.totalDiscount ?? inv.discountAmount ?? 0);
                    return (
                      <Fragment key={key}>
                        <tr
                          style={{
                            borderBottom: '1px solid #e2e8f0',
                            cursor: 'pointer',
                            background: isOpen ? '#eff6ff' : '#ffffff',
                          }}
                          onClick={() => setExpandedInvoiceId(isOpen ? null : key)}
                        >
                          <td style={{ padding: '5px 8px', color: '#475569' }}>{isOpen ? '▾' : '▸'}</td>
                          <td style={{ padding: '5px 8px', fontWeight: 700, fontFamily: 'Consolas, monospace' }}>
                            {inv.invoiceNumber}
                          </td>
                          <td style={{ padding: '5px 8px' }}>{inv.date || inv.invoiceDate || '-'}</td>
                          <td style={{ padding: '5px 8px' }}>{inv.customerName || 'Walk In Customer'}</td>
                          <td style={{ padding: '5px 8px' }}>{inv.paymentMethod || 'Cash'}</td>
                          <td style={{ padding: '5px 8px', textAlign: 'right' }}>{fmtMoney(discVal)}</td>
                          <td style={{ padding: '5px 8px', textAlign: 'right', fontWeight: 700 }}>
                            {fmtMoney(netVal)}
                          </td>
                          <td style={{ padding: '5px 8px', textAlign: 'right' }}>{fmtMoney(paidVal)}</td>
                          <td
                            style={{
                              padding: '5px 8px',
                              textAlign: 'right',
                              color: balVal > 0 ? '#b91c1c' : '#334155',
                              fontWeight: balVal > 0 ? 700 : 400,
                            }}
                          >
                            {fmtMoney(balVal)}
                          </td>
                          <td style={{ padding: '5px 8px' }}>
                            <span
                              style={{
                                fontSize: '10.5px',
                                fontWeight: 700,
                                padding: '2px 6px',
                                borderRadius: '10px',
                                background:
                                  String(inv.status || '').toLowerCase() === 'paid'
                                    ? '#dcfce7'
                                    : '#fef3c7',
                                color:
                                  String(inv.status || '').toLowerCase() === 'paid'
                                    ? '#166534'
                                    : '#92400e',
                              }}
                            >
                              {inv.status || 'Paid'}
                            </span>
                          </td>
                        </tr>
                        {isOpen && Array.isArray(inv.lineItems) && inv.lineItems.length > 0 && (
                          <tr style={{ background: '#f8fafc' }}>
                            <td colSpan={10} style={{ padding: '6px 16px 8px 34px' }}>
                              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px' }}>
                                <thead>
                                  <tr style={{ color: '#475569', borderBottom: '1px solid #cbd5e1', textAlign: 'left' }}>
                                    <th style={{ padding: '3px 6px' }}>Item Code</th>
                                    <th style={{ padding: '3px 6px' }}>Description</th>
                                    <th style={{ padding: '3px 6px', textAlign: 'right' }}>Qty</th>
                                    <th style={{ padding: '3px 6px', textAlign: 'right' }}>Price</th>
                                    <th style={{ padding: '3px 6px', textAlign: 'right' }}>Disc</th>
                                    <th style={{ padding: '3px 6px', textAlign: 'right' }}>Value</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {inv.lineItems.map((li, i) => (
                                    <tr key={`${key}-li-${i}`} style={{ borderBottom: '1px solid #e2e8f0' }}>
                                      <td style={{ padding: '3px 6px', fontFamily: 'Consolas, monospace', fontWeight: 600 }}>
                                        {li.itemCode || li.code}
                                      </td>
                                      <td style={{ padding: '3px 6px' }}>{li.description}</td>
                                      <td style={{ padding: '3px 6px', textAlign: 'right' }}>{li.quantity}</td>
                                      <td style={{ padding: '3px 6px', textAlign: 'right' }}>
                                        {fmtMoney(li.sellingPrice ?? li.rate)}
                                      </td>
                                      <td style={{ padding: '3px 6px', textAlign: 'right' }}>
                                        {fmtMoney(li.discountAmount)}
                                      </td>
                                      <td style={{ padding: '3px 6px', textAlign: 'right', fontWeight: 600 }}>
                                        {fmtMoney(li.lineValue)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Return Bills Table */}
      {(viewFilter === 'all' || viewFilter === 'returns') && (
        <div>
          <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#991b1b', marginBottom: '6px' }}>
            Return Bills ({stats.returnBillCount} Return Bill(s) / {returns.length} Item Line(s))
          </div>
          <div style={{ overflowX: 'auto', border: '1px solid #fecaca', borderRadius: '4px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px' }}>
              <thead>
                <tr style={{ background: '#fee2e2', color: '#7f1d1d', textAlign: 'left' }}>
                  <th style={{ padding: '6px 8px' }}>Return No</th>
                  <th style={{ padding: '6px 8px' }}>Original Inv No</th>
                  <th style={{ padding: '6px 8px' }}>Return Date</th>
                  <th style={{ padding: '6px 8px' }}>Customer</th>
                  <th style={{ padding: '6px 8px' }}>Item Code</th>
                  <th style={{ padding: '6px 8px' }}>Description</th>
                  <th style={{ padding: '6px 8px', textAlign: 'right' }}>Qty</th>
                  <th style={{ padding: '6px 8px', textAlign: 'right' }}>Refund Amount</th>
                  <th style={{ padding: '6px 8px' }}>Reason</th>
                </tr>
              </thead>
              <tbody>
                {loading && returns.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: '14px', color: '#64748b' }}>
                      Loading return bills...
                    </td>
                  </tr>
                ) : returns.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', padding: '14px', color: '#64748b' }}>
                      No return bills found for {dateLabel}.
                    </td>
                  </tr>
                ) : (
                  returns.map((r, idx) => (
                    <tr
                      key={r._id || `${r.returnNumber}-${idx}`}
                      style={{ borderBottom: '1px solid #fee2e2', background: '#ffffff' }}
                    >
                      <td style={{ padding: '5px 8px', fontWeight: 700, fontFamily: 'Consolas, monospace', color: '#991b1b' }}>
                        {r.returnNumber || r.returnId || '-'}
                      </td>
                      <td style={{ padding: '5px 8px', fontWeight: 700, fontFamily: 'Consolas, monospace' }}>
                        {r.invoiceNumber || '-'}
                      </td>
                      <td style={{ padding: '5px 8px' }}>{r.returnDate || r.rawDate || '-'}</td>
                      <td style={{ padding: '5px 8px' }}>{r.customerName || 'Walk In Customer'}</td>
                      <td style={{ padding: '5px 8px', fontFamily: 'Consolas, monospace' }}>{r.itemCode || '-'}</td>
                      <td style={{ padding: '5px 8px' }}>{r.description || '-'}</td>
                      <td style={{ padding: '5px 8px', textAlign: 'right' }}>
                        {Math.abs(Number(r.returnQuantity ?? r.quantity ?? 0))}
                      </td>
                      <td style={{ padding: '5px 8px', textAlign: 'right', fontWeight: 700, color: '#991b1b' }}>
                        -Rs. {fmtMoney(Math.abs(Number(r.refundAmount ?? r.value ?? 0)))}
                      </td>
                      <td style={{ padding: '5px 8px' }}>{r.reason || 'Customer Return'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export default DailySalesBillsSection;
