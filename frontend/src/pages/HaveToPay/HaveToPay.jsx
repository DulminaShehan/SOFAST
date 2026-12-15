import { useState, useEffect, useCallback, useRef } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import api from '../../services/api';
import './HaveToPay.css';

const fmtMoney = (n) =>
  `Rs. ${Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const fmtDate = (d) => {
  if (!d) return '-';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return '-';
  return dt.toISOString().split('T')[0];
};

const statusBadgeClass = (status) => {
  switch (status) {
    case 'Fully Paid':
      return 'fully-paid';
    case 'Partially Paid':
      return 'partially-paid';
    case 'Reminder Due':
      return 'reminder-due';
    case 'Due Today':
      return 'due-today';
    case 'Overdue':
      return 'overdue';
    default:
      return 'upcoming';
  }
};

function HaveToPay() {
  const todayStr = new Date().toISOString().split('T')[0];

  const [rows, setRows] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [summary, setSummary] = useState({
    totalSupplierPayables: 0,
    totalRemainingAmount: 0,
    paymentsDueWithin5Days: 0,
    paymentsDueWithin5DaysAmount: 0,
    overduePayments: 0,
    overdueAmount: 0,
    fullyPaidGrns: 0,
  });
  const [loading, setLoading] = useState(false);
  const [savingPayment, setSavingPayment] = useState(false);
  const isSubmittingRef = useRef(false);
  const payAmountInputRef = useRef(null);
  const idempotencyKeyRef = useRef('');
  const [notification, setNotification] = useState(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState('all');
  const [supplierFilter, setSupplierFilter] = useState('');
  const [grnFilter, setGrnFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Selected GRN Details
  const [selectedGrn, setSelectedGrn] = useState(null);
  const [selectedDetails, setSelectedDetails] = useState(null);

  // Record Payment Form
  const [paymentForm, setPaymentForm] = useState({
    paymentDate: todayStr,
    amount: '',
    paymentMethod: 'Cash',
    chequeNumber: '',
    chequeDate: '',
    bankName: '',
    paymentReference: '',
    remarks: '',
  });

  // Payment History Modal
  const [historyModal, setHistoryModal] = useState({
    isOpen: false,
    grnNumber: '',
    records: [],
    loading: false,
  });

  const showNotice = (message, type = 'info') => {
    setNotification({ message, type });
    setTimeout(() => {
      setNotification((prev) => (prev?.message === message ? null : prev));
    }, 5000);
  };

  const fetchPayables = useCallback(async () => {
    try {
      setLoading(true);
      const params = {
        status: statusFilter,
      };
      if (supplierFilter.trim()) params.supplierName = supplierFilter.trim();
      if (grnFilter.trim()) params.grnNumber = grnFilter.trim();
      if (dateFrom) params.dateFrom = dateFrom;
      if (dateTo) params.dateTo = dateTo;

      const res = await api.get('/have-to-pay', { params });
      if (res.data?.success) {
        const list = res.data.data || [];
        setRows(list);
        if (res.data.summary) setSummary(res.data.summary);
        if (res.data.reminders) {
          // Deduplicate reminders by grnNumber to ensure no duplicate alerts on refresh
          const uniqueMap = new Map();
          for (const rem of res.data.reminders) {
            if (!uniqueMap.has(rem.grnNumber)) {
              uniqueMap.set(rem.grnNumber, rem);
            }
          }
          setReminders(Array.from(uniqueMap.values()));
        }
        if (res.data.suppliers) setSuppliers(res.data.suppliers);

        if (selectedGrn) {
          const updated = list.find((r) => r.grnNumber === selectedGrn.grnNumber);
          if (updated) {
            setSelectedGrn(updated);
          }
        }
      }
    } catch (err) {
      showNotice(err.response?.data?.message || 'Failed to load supplier payables', 'error');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, supplierFilter, grnFilter, dateFrom, dateTo]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    fetchPayables();
  }, [fetchPayables]);

  const loadGrnDetails = async (row, focusPayInput = false) => {
    idempotencyKeyRef.current = `HTP-${row.grnNumber}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setSelectedGrn(row);
    setPaymentForm((prev) => ({
      ...prev,
      paymentDate: todayStr,
      amount: row.remainingAmount > 0 ? String(row.remainingAmount.toFixed(2)) : '',
      paymentMethod: 'Cash',
      chequeNumber: '',
      chequeDate: '',
      bankName: '',
      paymentReference: '',
      remarks: '',
    }));

    if (focusPayInput) {
      setTimeout(() => {
        payAmountInputRef.current?.focus();
        payAmountInputRef.current?.select();
      }, 50);
    }

    try {
      const res = await api.get(`/have-to-pay/grn/${encodeURIComponent(row.grnNumber)}`);
      if (res.data?.success) {
        setSelectedDetails(res.data.data);
      }
    } catch {
      setSelectedDetails(null);
    }
  };

  const handleClearPaymentForm = () => {
    setPaymentForm({
      paymentDate: todayStr,
      amount: selectedGrn && selectedGrn.remainingAmount > 0 ? String(selectedGrn.remainingAmount.toFixed(2)) : '',
      paymentMethod: 'Cash',
      chequeNumber: '',
      chequeDate: '',
      bankName: '',
      paymentReference: '',
      remarks: '',
    });
  };

  const handleNewSelection = () => {
    setSelectedGrn(null);
    setSelectedDetails(null);
    setPaymentForm({
      paymentDate: todayStr,
      amount: '',
      paymentMethod: 'Cash',
      chequeNumber: '',
      chequeDate: '',
      bankName: '',
      paymentReference: '',
      remarks: '',
    });
  };

  const handleSavePayment = async (e) => {
    e.preventDefault();
    if (isSubmittingRef.current || savingPayment) return;
    if (!selectedGrn) {
      showNotice('Please select a GRN from the table first.', 'error');
      return;
    }

    const amt = Number(paymentForm.amount);
    if (isNaN(amt) || amt <= 0) {
      showNotice('Pay Amount must be greater than 0.', 'error');
      return;
    }

    if (amt > Number(selectedGrn.remainingAmount) + 0.005) {
      showNotice(
        `Pay Amount (${fmtMoney(amt)}) cannot exceed Remaining Payable Amount (${fmtMoney(selectedGrn.remainingAmount)}).`,
        'error'
      );
      return;
    }

    try {
      isSubmittingRef.current = true;
      setSavingPayment(true);
      const res = await api.post('/have-to-pay/pay', {
        grnNumber: selectedGrn.grnNumber,
        paymentDate: paymentForm.paymentDate,
        amount: amt,
        paymentMethod: paymentForm.paymentMethod,
        chequeNumber: paymentForm.chequeNumber,
        chequeDate: paymentForm.chequeDate || null,
        bankName: paymentForm.bankName,
        paymentReference: paymentForm.paymentReference,
        remarks: paymentForm.remarks,
        idempotencyKey: idempotencyKeyRef.current || undefined,
      });

      if (res.data?.success) {
        idempotencyKeyRef.current = `HTP-${selectedGrn.grnNumber}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        showNotice(res.data.message || 'Supplier payment recorded successfully.', 'success');
        window.dispatchEvent(new CustomEvent('sofast:supplier-reminders-updated'));
        await fetchPayables();
        const detRes = await api.get(`/have-to-pay/grn/${encodeURIComponent(selectedGrn.grnNumber)}`);
        if (detRes.data?.success) {
          setSelectedDetails(detRes.data.data);
          const updatedGrn = detRes.data.data.grn;
          setSelectedGrn((prev) =>
            prev
              ? {
                  ...prev,
                  amountPaid: updatedGrn.amountPaid,
                  remainingAmount: updatedGrn.remainingAmount,
                  paymentStatus: updatedGrn.paymentStatus,
                  isOverdue: updatedGrn.isOverdue,
                }
              : prev
          );
          setPaymentForm((prev) => ({
            ...prev,
            amount:
              updatedGrn.remainingAmount > 0 ? String(updatedGrn.remainingAmount.toFixed(2)) : '',
            chequeNumber: '',
            chequeDate: '',
            bankName: '',
            paymentReference: '',
            remarks: '',
          }));
        }
      }
    } catch (err) {
      showNotice(err.response?.data?.message || 'Failed to record supplier payment', 'error');
    } finally {
      isSubmittingRef.current = false;
      setSavingPayment(false);
    }
  };

  const openPaymentHistory = async (grnNumberFilter = '') => {
    setHistoryModal({
      isOpen: true,
      grnNumber: grnNumberFilter,
      records: [],
      loading: true,
    });
    try {
      const params = {};
      if (grnNumberFilter) params.grnNumber = grnNumberFilter;
      const res = await api.get('/have-to-pay/history', { params });
      setHistoryModal({
        isOpen: true,
        grnNumber: grnNumberFilter,
        records: res.data?.data || [],
        loading: false,
      });
    } catch {
      setHistoryModal((prev) => ({ ...prev, loading: false }));
      showNotice('Failed to load payment history', 'error');
    }
  };

  const resetFilters = () => {
    setStatusFilter('all');
    setSupplierFilter('');
    setGrnFilter('');
    setDateFrom('');
    setDateTo('');
  };

  const handleDownloadPdf = () => {
    if (!rows || rows.length === 0) {
      showNotice('No GRN payable records to export to PDF.', 'error');
      return;
    }

    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const nowStr = new Date().toLocaleString();

    doc.setFontSize(14);
    doc.setTextColor(11, 58, 117);
    doc.text('SOFAST POS — HAVE TO PAY (SUPPLIER GRN PAYABLES) REPORT', 14, 14);

    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(`Generated: ${nowStr}   |   Filter Status: ${statusFilter.toUpperCase()}   |   Records: ${rows.length}`, 14, 20);
    doc.text(
      `Total Payables: ${fmtMoney(summary.totalSupplierPayables)}   |   Total Paid: ${fmtMoney(
        summary.totalAmountPaid ?? Math.max(0, summary.totalSupplierPayables - summary.totalRemainingAmount)
      )}   |   Total Outstanding: ${fmtMoney(summary.totalRemainingAmount)}   |   Overdue: ${summary.overduePayments} (${fmtMoney(summary.overdueAmount)})`,
      14,
      25
    );

    const filteredTotal = rows.reduce((s, r) => s + Number(r.grnTotalAmount || 0), 0);
    const filteredPaid = rows.reduce((s, r) => s + Number(r.amountPaid || 0), 0);
    const filteredRem = rows.reduce((s, r) => s + Number(r.remainingAmount || 0), 0);

    const body = rows.map((r) => [
      r.grnNumber || '',
      fmtDate(r.grnDate),
      r.supplierName || '',
      r.supplierInvoiceNo || '-',
      Number(r.grnTotalAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      Number(r.amountPaid || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      Number(r.remainingAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      fmtDate(r.supplierPaymentDueDate || r.payDate),
      fmtDate(r.reminderDate),
      r.paymentStatus || '',
    ]);

    body.push([
      'TOTAL',
      '',
      '',
      `${rows.length} GRN(s)`,
      filteredTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      filteredPaid.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      filteredRem.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      '',
      '',
      '',
    ]);

    autoTable(doc, {
      startY: 29,
      head: [[
        'GRN No',
        'GRN Date',
        'Supplier Name',
        'Supplier Inv No',
        'GRN Total (Rs.)',
        'Amount Paid (Rs.)',
        'Remaining (Rs.)',
        'Due Date',
        'Reminder Date',
        'Status',
      ]],
      body,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [27, 95, 168], textColor: 255, fontStyle: 'bold' },
      columnStyles: {
        4: { halign: 'right' },
        5: { halign: 'right' },
        6: { halign: 'right' },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.index === body.length - 1) {
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fillColor = [226, 232, 240];
        }
      },
      didDrawPage: () => {
        const pageCount = doc.internal.getNumberOfPages();
        const pageNum = doc.internal.getCurrentPageInfo().pageNumber;
        doc.setFontSize(8);
        doc.setTextColor(100);
        doc.text(
          `Page ${pageNum} of ${pageCount}`,
          doc.internal.pageSize.getWidth() - 28,
          doc.internal.pageSize.getHeight() - 7
        );
      },
    });

    doc.save(`Have_To_Pay_Supplier_Payables_${todayStr}.pdf`);
    showNotice('Have to Pay PDF report downloaded.', 'success');
  };

  const handleExportExcel = () => {
    if (!rows || rows.length === 0) {
      showNotice('No GRN payable records to export to Excel.', 'error');
      return;
    }

    const filteredTotal = rows.reduce((s, r) => s + Number(r.grnTotalAmount || 0), 0);
    const filteredPaid = rows.reduce((s, r) => s + Number(r.amountPaid || 0), 0);
    const filteredRem = rows.reduce((s, r) => s + Number(r.remainingAmount || 0), 0);

    const sheetRows = rows.map((r) => ({
      'GRN Number': r.grnNumber || '',
      'GRN Date': fmtDate(r.grnDate),
      'Supplier Code': r.supplierCode || '',
      'Supplier Name': r.supplierName || '',
      'Supplier Telephone': r.supplierTelephone || '',
      'Supplier Invoice Number': r.supplierInvoiceNo || '',
      'GRN Total Amount (Rs.)': Number(r.grnTotalAmount || 0),
      'Amount Paid (Rs.)': Number(r.amountPaid || 0),
      'Remaining Amount (Rs.)': Number(r.remainingAmount || 0),
      'Supplier Payment Due Date': fmtDate(r.supplierPaymentDueDate || r.payDate),
      'Reminder Date': fmtDate(r.reminderDate),
      'Payment Status': r.paymentStatus || '',
    }));

    sheetRows.push({
      'GRN Number': 'TOTAL',
      'GRN Date': '',
      'Supplier Code': '',
      'Supplier Name': '',
      'Supplier Telephone': '',
      'Supplier Invoice Number': `${rows.length} GRN(s)`,
      'GRN Total Amount (Rs.)': Number(filteredTotal.toFixed(2)),
      'Amount Paid (Rs.)': Number(filteredPaid.toFixed(2)),
      'Remaining Amount (Rs.)': Number(filteredRem.toFixed(2)),
      'Supplier Payment Due Date': '',
      'Reminder Date': '',
      'Payment Status': '',
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    ws['!cols'] = [
      { wch: 14 },
      { wch: 12 },
      { wch: 14 },
      { wch: 28 },
      { wch: 16 },
      { wch: 20 },
      { wch: 18 },
      { wch: 16 },
      { wch: 18 },
      { wch: 18 },
      { wch: 14 },
      { wch: 15 },
    ];
    ws['!autofilter'] = { ref: `A1:L${rows.length + 1}` };
    XLSX.utils.book_append_sheet(wb, ws, 'Have to Pay Report');

    const summaryRows = [
      { Metric: 'Report Generated', Value: new Date().toLocaleString() },
      { Metric: 'Filter Status', Value: statusFilter },
      { Metric: 'Total Supplier Payables (Rs.)', Value: Number(summary.totalSupplierPayables || 0) },
      { Metric: 'Total Outstanding Amount (Rs.)', Value: Number(summary.totalRemainingAmount || 0) },
      { Metric: 'Payments Due Within 5 Days (Count)', Value: Number(summary.paymentsDueWithin5Days || 0) },
      { Metric: 'Payments Due Within 5 Days (Rs.)', Value: Number(summary.paymentsDueWithin5DaysAmount || 0) },
      { Metric: 'Overdue Payments (Count)', Value: Number(summary.overduePayments || 0) },
      { Metric: 'Overdue Payments (Rs.)', Value: Number(summary.overdueAmount || 0) },
      { Metric: 'Fully Paid GRNs', Value: Number(summary.fullyPaidGrns || 0) },
    ];
    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
    wsSummary['!cols'] = [{ wch: 36 }, { wch: 24 }];
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

    XLSX.writeFile(wb, `Have_To_Pay_Supplier_Payables_${todayStr}.xlsx`);
    showNotice('Have to Pay Excel report exported.', 'success');
  };

  return (
    <div className="htp-page">
      <ClassicNavbar activeMenu="accounting" />

      <div className="htp-shell">
        <div className="htp-title-bar">
          <div className="htp-title-left">
            <h1>ACCOUNTING — HAVE TO PAY (SUPPLIER GRN PAYABLES)</h1>
            <span className="htp-subtitle">
              Supplier Payment Due Dates, Automatic 5-Day Reminders &amp; Payment Recording
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" className="htp-btn htp-btn-primary" onClick={handleDownloadPdf}>
              Download PDF
            </button>
            <button type="button" className="htp-btn htp-btn-success" onClick={handleExportExcel}>
              Export Excel
            </button>
            <button type="button" className="htp-btn" onClick={() => openPaymentHistory('')}>
              All Payment History
            </button>
            <button type="button" className="htp-btn" onClick={fetchPayables} disabled={loading}>
              {loading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
        </div>

        {notification && (
          <div className={`htp-banner ${notification.type}`}>
            <span>{notification.message}</span>
            <button
              type="button"
              onClick={() => setNotification(null)}
              style={{ background: 'none', border: 'none', fontWeight: 'bold', cursor: 'pointer' }}
            >
              ✕
            </button>
          </div>
        )}

        {/* 5-Day Supplier Payment Reminders */}
        {reminders.length > 0 && (
          <div className="htp-reminder-panel" role="region" aria-label="Supplier Payment Reminder">
            <div className="htp-reminder-header">
              <span>🔔 Supplier Payment Reminder ({reminders.length} Active)</span>
              <span style={{ fontWeight: 400, fontSize: '11px' }}>
                Auto-triggered 5 calendar days before Supplier Payment Due Date
              </span>
            </div>
            <div className="htp-reminder-list">
              {reminders.map((rem) => (
                <div
                  key={rem.id}
                  className={`htp-reminder-item ${rem.isOverdue ? 'overdue' : ''}`}
                >
                  <div>
                    <div className="htp-reminder-msg">{rem.message}</div>
                    <div className="htp-reminder-meta">
                      <span>Supplier: <strong>{rem.supplierName}</strong></span>
                      <span>GRN No: <strong>{rem.grnNumber}</strong></span>
                      <span>Remaining: <strong>{fmtMoney(rem.remainingAmount)}</strong></span>
                      <span>Due Date: <strong>{rem.supplierPaymentDueDate}</strong></span>
                      <span>
                        Days Remaining:{' '}
                        <strong>
                          {rem.daysRemaining < 0
                            ? `${Math.abs(rem.daysRemaining)} day(s) overdue`
                            : rem.daysRemaining === 0
                            ? 'Due Today'
                            : `${rem.daysRemaining} day(s)`}
                        </strong>
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`htp-btn htp-btn-sm ${rem.isOverdue ? 'htp-btn-primary' : 'htp-btn-orange'}`}
                    onClick={() => {
                      const match = rows.find((r) => r.grnNumber === rem.grnNumber);
                      if (match) loadGrnDetails(match);
                    }}
                  >
                    Pay Now
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Accounting Dashboard Summary Cards */}
        <div className="htp-summary-grid">
          <div className="htp-summary-card upcoming">
            <div className="htp-summary-label">Total Supplier Payables</div>
            <div className="htp-summary-value">{fmtMoney(summary.totalSupplierPayables)}</div>
          </div>
          <div className="htp-summary-card remaining">
            <div className="htp-summary-label">Total Outstanding Amount</div>
            <div className="htp-summary-value">{fmtMoney(summary.totalRemainingAmount)}</div>
          </div>
          <div className="htp-summary-card reminder">
            <div className="htp-summary-label">Payments Due Within 5 Days</div>
            <div className="htp-summary-value">
              {summary.paymentsDueWithin5Days} ({fmtMoney(summary.paymentsDueWithin5DaysAmount)})
            </div>
          </div>
          <div className="htp-summary-card overdue">
            <div className="htp-summary-label">Overdue Payments</div>
            <div className="htp-summary-value">
              {summary.overduePayments} ({fmtMoney(summary.overdueAmount)})
            </div>
          </div>
          <div className="htp-summary-card paid">
            <div className="htp-summary-label">Fully Paid GRNs</div>
            <div className="htp-summary-value">{summary.fullyPaidGrns}</div>
          </div>
        </div>

        {/* Filters */}
        <div className="htp-card">
          <div className="htp-card-header">
            <span>Filters &amp; Search</span>
            <span>Showing {rows.length} GRN record(s)</span>
          </div>
          <div className="htp-card-body">
            <div className="htp-filter-bar">
              <div className="htp-filter-group">
                <label>Payment Status</label>
                <div className="htp-status-pills">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'upcoming', label: 'Upcoming' },
                    { id: 'reminder_due', label: 'Reminder Due', cls: 'reminder-pill' },
                    { id: 'due_today', label: 'Due Today', cls: 'reminder-pill' },
                    { id: 'overdue', label: 'Overdue', cls: 'overdue-pill' },
                    { id: 'partially_paid', label: 'Partially Paid' },
                    { id: 'fully_paid', label: 'Fully Paid', cls: 'paid-pill' },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      className={`htp-pill-btn ${st.cls || ''} ${statusFilter === st.id ? 'active' : ''}`}
                      onClick={() => setStatusFilter(st.id)}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="htp-filter-group">
                <label>Supplier Name</label>
                <input
                  type="text"
                  list="htp-supplier-list"
                  className="htp-input"
                  style={{ width: '175px' }}
                  placeholder="Filter by supplier..."
                  value={supplierFilter}
                  onChange={(e) => setSupplierFilter(e.target.value)}
                />
                <datalist id="htp-supplier-list">
                  {suppliers.map((s) => (
                    <option key={s._id || s.code} value={s.name} />
                  ))}
                </datalist>
              </div>

              <div className="htp-filter-group">
                <label>GRN Number</label>
                <input
                  type="text"
                  className="htp-input"
                  style={{ width: '110px' }}
                  placeholder="GRN No..."
                  value={grnFilter}
                  onChange={(e) => setGrnFilter(e.target.value)}
                />
              </div>

              <div className="htp-filter-group">
                <label>From Date</label>
                <input
                  type="date"
                  className="htp-input"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                />
              </div>

              <div className="htp-filter-group">
                <label>To Date</label>
                <input
                  type="date"
                  className="htp-input"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                />
              </div>

              <button type="button" className="htp-btn" onClick={resetFilters}>
                Clear Filters
              </button>
            </div>
          </div>
        </div>

        {/* GRN Payables Table (11 Columns) */}
        <div className="htp-card">
          <div className="htp-card-header">
            <span>Outstanding &amp; Paid Supplier GRNs</span>
            <span style={{ fontWeight: 400, fontSize: '11px' }}>
              Click any row to view Supplier Details and record a payment
            </span>
          </div>
          <div className="htp-table-wrap">
            <table className="htp-table">
              <thead>
                <tr>
                  <th>GRN Number</th>
                  <th>GRN Date</th>
                  <th>Supplier Name</th>
                  <th>Supplier Invoice Number</th>
                  <th className="num">GRN Total Amount</th>
                  <th className="num">Amount Paid</th>
                  <th className="num">Remaining Amount</th>
                  <th>Supplier Payment Due Date</th>
                  <th>Reminder Date</th>
                  <th>Payment Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={11} style={{ textAlign: 'center', padding: '18px', color: '#64748b' }}>
                      {loading ? 'Loading GRN payables...' : 'No GRNs match the selected filters.'}
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => {
                    const isSelected = selectedGrn?.grnNumber === row.grnNumber;
                    const isRemRow =
                      !row.isOverdue &&
                      (row.paymentStatus === 'Reminder Due' || row.paymentStatus === 'Due Today');
                    return (
                      <tr
                        key={row._id || row.grnNumber}
                        className={`${row.isOverdue ? 'overdue-row' : isRemRow ? 'reminder-row' : ''} ${
                          isSelected ? 'selected-row' : ''
                        }`}
                        onClick={() => loadGrnDetails(row)}
                      >
                        <td style={{ fontWeight: 700, color: '#0b3a75' }}>{row.grnNumber}</td>
                        <td>{fmtDate(row.grnDate)}</td>
                        <td>{row.supplierName}</td>
                        <td>{row.supplierInvoiceNo || '-'}</td>
                        <td className="num">{fmtMoney(row.grnTotalAmount)}</td>
                        <td className="num" style={{ color: '#15803d', fontWeight: 600 }}>
                          {fmtMoney(row.amountPaid)}
                        </td>
                        <td
                          className="num"
                          style={{
                            color: row.remainingAmount > 0 ? '#b91c1c' : '#15803d',
                            fontWeight: 700,
                          }}
                        >
                          {fmtMoney(row.remainingAmount)}
                        </td>
                        <td
                          style={{
                            color: row.isOverdue ? '#b91c1c' : isRemRow ? '#c2410c' : 'inherit',
                            fontWeight: row.isOverdue || isRemRow ? 700 : 400,
                          }}
                        >
                          {fmtDate(row.supplierPaymentDueDate || row.payDate)}
                        </td>
                        <td style={{ color: isRemRow ? '#c2410c' : '#475569', fontWeight: isRemRow ? 700 : 400 }}>
                          {fmtDate(row.reminderDate)}
                        </td>
                        <td>
                          <span className={`htp-status-badge ${statusBadgeClass(row.paymentStatus)}`}>
                            {row.paymentStatus}
                          </span>
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div style={{ display: 'flex', gap: '4px' }}>
                            {row.remainingAmount > 0 ? (
                              <button
                                type="button"
                                className="htp-btn htp-btn-success htp-btn-sm"
                                onClick={() => loadGrnDetails(row, true)}
                              >
                                Pay Supplier
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="htp-btn htp-btn-primary htp-btn-sm"
                                onClick={() => loadGrnDetails(row, false)}
                              >
                                View Details
                              </button>
                            )}
                            <button
                              type="button"
                              className="htp-btn htp-btn-sm"
                              onClick={() => openPaymentHistory(row.grnNumber)}
                            >
                              History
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

        {/* Bottom Split: Supplier Details + Record Supplier Payment */}
        <div className="htp-bottom-split">
          {/* Left: Supplier & GRN Details */}
          <div className="htp-card">
            <div className="htp-card-header">
              <span>Supplier &amp; GRN Details</span>
              {selectedGrn && (
                <span className={`htp-status-badge ${statusBadgeClass(selectedGrn.paymentStatus)}`}>
                  {selectedGrn.paymentStatus}
                </span>
              )}
            </div>
            <div className="htp-card-body">
              {!selectedGrn ? (
                <div style={{ padding: '24px 10px', textAlign: 'center', color: '#64748b', fontSize: '12px' }}>
                  Select a GRN row above to view supplier information, reminder date, and outstanding balance.
                </div>
              ) : (
                <div className="htp-details-grid">
                  <div className="htp-detail-item">
                    <span className="htp-detail-label">Supplier Code</span>
                    <span className="htp-detail-val">
                      {selectedDetails?.supplier?.code || selectedGrn.supplierCode || '-'}
                    </span>
                  </div>
                  <div className="htp-detail-item">
                    <span className="htp-detail-label">Supplier Name</span>
                    <span className="htp-detail-val">
                      {selectedDetails?.supplier?.name || selectedGrn.supplierName || '-'}
                    </span>
                  </div>
                  <div className="htp-detail-item" style={{ gridColumn: 'span 2' }}>
                    <span className="htp-detail-label">Supplier Address</span>
                    <span className="htp-detail-val">
                      {selectedDetails?.supplier?.address || selectedGrn.supplierAddress || '-'}
                    </span>
                  </div>
                  <div className="htp-detail-item">
                    <span className="htp-detail-label">Supplier Telephone</span>
                    <span className="htp-detail-val">
                      {selectedDetails?.supplier?.telephone || selectedGrn.supplierTelephone || '-'}
                    </span>
                  </div>
                  <div className="htp-detail-item">
                    <span className="htp-detail-label">GRN Number</span>
                    <span className="htp-detail-val">{selectedGrn.grnNumber}</span>
                  </div>
                  <div className="htp-detail-item">
                    <span className="htp-detail-label">Supplier Invoice Number</span>
                    <span className="htp-detail-val">{selectedGrn.supplierInvoiceNo || '-'}</span>
                  </div>
                  <div className="htp-detail-item">
                    <span className="htp-detail-label">GRN Date</span>
                    <span className="htp-detail-val">{fmtDate(selectedGrn.grnDate)}</span>
                  </div>
                  <div className="htp-detail-item">
                    <span className="htp-detail-label">Supplier Payment Due Date</span>
                    <span className={`htp-detail-val ${selectedGrn.isOverdue ? 'danger' : ''}`}>
                      {fmtDate(selectedGrn.supplierPaymentDueDate || selectedGrn.payDate)}
                    </span>
                  </div>
                  <div className="htp-detail-item">
                    <span className="htp-detail-label">5-Day Reminder Date</span>
                    <span
                      className={`htp-detail-val ${
                        selectedGrn.paymentStatus === 'Reminder Due' || selectedGrn.paymentStatus === 'Due Today'
                          ? 'orange'
                          : ''
                      }`}
                    >
                      {fmtDate(selectedGrn.reminderDate)}
                    </span>
                  </div>
                  <div className="htp-detail-item">
                    <span className="htp-detail-label">GRN Total Amount</span>
                    <span className="htp-detail-val">{fmtMoney(selectedGrn.grnTotalAmount)}</span>
                  </div>
                  <div className="htp-detail-item">
                    <span className="htp-detail-label">Previously Paid Amount</span>
                    <span className="htp-detail-val success">{fmtMoney(selectedGrn.amountPaid)}</span>
                  </div>
                  <div className="htp-detail-item" style={{ gridColumn: 'span 2' }}>
                    <span className="htp-detail-label">Remaining Amount</span>
                    <span className={`htp-detail-val ${selectedGrn.remainingAmount > 0 ? 'danger' : 'success'}`}>
                      {fmtMoney(selectedGrn.remainingAmount)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Record Supplier Payment */}
          <div className="htp-card">
            <div className="htp-card-header">
              <span>Record Supplier Payment</span>
              {selectedGrn && (
                <span>
                  GRN #{selectedGrn.grnNumber} — Remaining: {fmtMoney(selectedGrn.remainingAmount)}
                </span>
              )}
            </div>
            <div className="htp-card-body">
              {selectedGrn && (
                <div
                  style={{
                    marginBottom: '10px',
                    padding: '7px 10px',
                    background: '#e8f1fb',
                    border: '1px solid #9ab4d4',
                    borderRadius: '2px',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, minmax(110px, 1fr))',
                    gap: '6px 10px',
                    fontSize: '11px',
                  }}
                >
                  <div>
                    <div style={{ color: '#475569', fontWeight: 700 }}>GRN Number</div>
                    <div style={{ fontWeight: 700, color: '#0b3a75' }}>{selectedGrn.grnNumber}</div>
                  </div>
                  <div>
                    <div style={{ color: '#475569', fontWeight: 700 }}>Supplier Name</div>
                    <div style={{ fontWeight: 700 }}>{selectedGrn.supplierName || '-'}</div>
                  </div>
                  <div>
                    <div style={{ color: '#475569', fontWeight: 700 }}>Supplier Invoice No</div>
                    <div style={{ fontWeight: 600 }}>{selectedGrn.supplierInvoiceNo || '-'}</div>
                  </div>
                  <div>
                    <div style={{ color: '#475569', fontWeight: 700 }}>Supplier Payment Due Date</div>
                    <div style={{ fontWeight: 700, color: selectedGrn.isOverdue ? '#b91c1c' : '#0f172a' }}>
                      {fmtDate(selectedGrn.supplierPaymentDueDate || selectedGrn.payDate)}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: '#475569', fontWeight: 700 }}>GRN Total Amount</div>
                    <div style={{ fontWeight: 700 }}>{fmtMoney(selectedGrn.grnTotalAmount)}</div>
                  </div>
                  <div>
                    <div style={{ color: '#475569', fontWeight: 700 }}>Previously Paid Amount</div>
                    <div style={{ fontWeight: 700, color: '#15803d' }}>{fmtMoney(selectedGrn.amountPaid)}</div>
                  </div>
                  <div style={{ gridColumn: 'span 2' }}>
                    <div style={{ color: '#475569', fontWeight: 700 }}>Remaining Payable Balance</div>
                    <div style={{ fontWeight: 700, color: selectedGrn.remainingAmount > 0 ? '#b91c1c' : '#15803d' }}>
                      {fmtMoney(selectedGrn.remainingAmount)}
                    </div>
                  </div>
                </div>
              )}
              <form onSubmit={handleSavePayment}>
                <div className="htp-pay-form-grid">
                  <div className="htp-form-field span-2">
                    <label>Supplier Name</label>
                    <input
                      type="text"
                      className="htp-input"
                      value={selectedGrn?.supplierName || ''}
                      readOnly
                      placeholder="Select a GRN..."
                    />
                  </div>

                  <div className="htp-form-field">
                    <label>GRN Number</label>
                    <input
                      type="text"
                      className="htp-input"
                      value={selectedGrn?.grnNumber || ''}
                      readOnly
                      placeholder="GRN No."
                    />
                  </div>

                  <div className="htp-form-field">
                    <label>Payment Date</label>
                    <input
                      type="date"
                      className="htp-input"
                      value={paymentForm.paymentDate}
                      onChange={(e) => setPaymentForm((p) => ({ ...p, paymentDate: e.target.value }))}
                      required
                    />
                  </div>

                  <div className="htp-form-field">
                    <label>Shop Pay Amount (Rs.)</label>
                    <input
                      ref={payAmountInputRef}
                      type="number"
                      step="0.01"
                      min="0.01"
                      max={selectedGrn?.remainingAmount || undefined}
                      className="htp-input"
                      placeholder="0.00"
                      value={paymentForm.amount}
                      onChange={(e) => setPaymentForm((p) => ({ ...p, amount: e.target.value }))}
                      disabled={!selectedGrn || selectedGrn.remainingAmount <= 0}
                    />
                  </div>

                  <div className="htp-form-field">
                    <label>Payment Method</label>
                    <select
                      className="htp-select"
                      value={paymentForm.paymentMethod}
                      onChange={(e) => setPaymentForm((p) => ({ ...p, paymentMethod: e.target.value }))}
                    >
                      <option value="Cash">Cash</option>
                      <option value="Bank Transfer">Bank Transfer</option>
                      <option value="Cheque">Cheque</option>
                      <option value="Card">Card</option>
                    </select>
                  </div>

                  <div className="htp-form-field">
                    <label>Cheque Date</label>
                    <input
                      type="date"
                      className="htp-input"
                      value={paymentForm.chequeDate}
                      disabled={paymentForm.paymentMethod !== 'Cheque'}
                      onChange={(e) =>
                        setPaymentForm((p) => ({ ...p, chequeDate: e.target.value }))
                      }
                    />
                  </div>

                  <div className="htp-form-field">
                    <label>Bank Name</label>
                    <input
                      type="text"
                      className="htp-input"
                      placeholder="Bank name..."
                      value={paymentForm.bankName}
                      onChange={(e) =>
                        setPaymentForm((p) => ({ ...p, bankName: e.target.value }))
                      }
                    />
                  </div>

                  <div className="htp-form-field">
                    <label>Payment Reference</label>
                    <input
                      type="text"
                      className="htp-input"
                      placeholder="Voucher / Ref No."
                      value={paymentForm.paymentReference}
                      onChange={(e) =>
                        setPaymentForm((p) => ({ ...p, paymentReference: e.target.value }))
                      }
                    />
                  </div>

                  <div className="htp-form-field span-2">
                    <label>Remarks</label>
                    <input
                      type="text"
                      className="htp-input"
                      placeholder="Optional payment notes..."
                      value={paymentForm.remarks}
                      onChange={(e) => setPaymentForm((p) => ({ ...p, remarks: e.target.value }))}
                    />
                  </div>
                </div>

                {selectedGrn && (
                  <div
                    style={{
                      marginTop: '8px',
                      padding: '7px 10px',
                      background: '#ffffff',
                      border: '1px solid #9ab4d4',
                      borderRadius: '2px',
                      display: 'grid',
                      gridTemplateColumns: 'repeat(5, 1fr)',
                      gap: '8px',
                      fontSize: '11px',
                    }}
                  >
                    <div>
                      <div style={{ color: '#64748b', fontWeight: 700 }}>GRN Total Amount</div>
                      <div style={{ fontWeight: 700 }}>{fmtMoney(selectedGrn.grnTotalAmount)}</div>
                    </div>
                    <div>
                      <div style={{ color: '#64748b', fontWeight: 700 }}>Previously Paid</div>
                      <div style={{ fontWeight: 700, color: '#15803d' }}>
                        {fmtMoney(selectedGrn.amountPaid)}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: '#64748b', fontWeight: 700 }}>Previous Remaining Balance</div>
                      <div style={{ fontWeight: 700 }}>{fmtMoney(selectedGrn.remainingAmount)}</div>
                    </div>
                    <div>
                      <div style={{ color: '#64748b', fontWeight: 700 }}>Shop Pay Amount (Now)</div>
                      <div style={{ fontWeight: 700, color: '#1d4ed8' }}>
                        {fmtMoney(Math.max(0, Number(paymentForm.amount) || 0))}
                      </div>
                    </div>
                    <div>
                      <div style={{ color: '#64748b', fontWeight: 700 }}>New Remaining Balance</div>
                      <div
                        style={{
                          fontWeight: 700,
                          color:
                            Math.max(0, selectedGrn.remainingAmount - (Number(paymentForm.amount) || 0)) <= 0.005
                              ? '#15803d'
                              : '#b91c1c',
                        }}
                      >
                        {fmtMoney(
                          Math.max(0, selectedGrn.remainingAmount - (Number(paymentForm.amount) || 0))
                        )}
                      </div>
                    </div>
                  </div>
                )}

                <div className="htp-form-actions">
                  <button
                    type="submit"
                    className="htp-btn htp-btn-success"
                    disabled={savingPayment || !selectedGrn || selectedGrn.remainingAmount <= 0}
                  >
                    {savingPayment ? 'Saving...' : 'Save Payment'}
                  </button>
                  <button type="button" className="htp-btn" onClick={handleNewSelection}>
                    New
                  </button>
                  <button type="button" className="htp-btn" onClick={handleClearPaymentForm}>
                    Clear
                  </button>
                  <button
                    type="button"
                    className="htp-btn htp-btn-primary"
                    onClick={() => openPaymentHistory(selectedGrn?.grnNumber || '')}
                  >
                    View Payment History
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>

      {/* Payment History Modal */}
      {historyModal.isOpen && (
        <div
          className="htp-modal-backdrop"
          onClick={() => setHistoryModal((p) => ({ ...p, isOpen: false }))}
        >
          <div className="htp-modal" onClick={(e) => e.stopPropagation()}>
            <div className="htp-card-header">
              <span>
                Supplier Payment History
                {historyModal.grnNumber ? ` — GRN #${historyModal.grnNumber}` : ' (All GRNs)'}
              </span>
              <button
                type="button"
                className="htp-btn htp-btn-sm"
                onClick={() => setHistoryModal((p) => ({ ...p, isOpen: false }))}
              >
                Close
              </button>
            </div>
            <div className="htp-modal-body">
              <div className="htp-table-wrap" style={{ maxHeight: '60vh' }}>
                <table className="htp-table">
                  <thead>
                    <tr>
                      <th>Payment Number</th>
                      <th>GRN Number</th>
                      <th>Supplier Name</th>
                      <th>Payment Date</th>
                      <th className="num">Payment Amount</th>
                      <th>Payment Method</th>
                      <th>Cheque Number</th>
                      <th>Bank Name</th>
                      <th>Recorded By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyModal.loading ? (
                      <tr>
                        <td colSpan={9} style={{ textAlign: 'center', padding: '16px' }}>
                          Loading payment history...
                        </td>
                      </tr>
                    ) : historyModal.records.length === 0 ? (
                      <tr>
                        <td colSpan={9} style={{ textAlign: 'center', padding: '16px', color: '#64748b' }}>
                          No payment records found.
                        </td>
                      </tr>
                    ) : (
                      historyModal.records.map((p) => (
                        <tr key={p._id || p.paymentNumber}>
                          <td style={{ fontWeight: 700, color: '#0b3a75' }}>{p.paymentNumber}</td>
                          <td>{p.grnNumber}</td>
                          <td>{p.supplierName}</td>
                          <td>{fmtDate(p.paymentDate)}</td>
                          <td className="num" style={{ fontWeight: 700, color: '#15803d' }}>
                            {fmtMoney(p.amount)}
                          </td>
                          <td>{p.paymentMethod}</td>
                          <td>{p.chequeNumber || '-'}</td>
                          <td>{p.bankName || '-'}</td>
                          <td>{p.recordedBy || '-'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default HaveToPay;
