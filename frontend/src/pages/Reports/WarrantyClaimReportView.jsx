import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import api from '../../services/api';
import '../WarrantyClaim/WarrantyClaim.css';

/**
 * Warranty Claim Report (read only)
 * Totals: claims, approved, payments received, outstanding warranty credit, pending, fully paid.
 * PDF print (jsPDF) and Excel export (xlsx). Data: GET /warranty-claims (+ /warranty-claims/payments).
 */

const STATUSES = ['Draft', 'Submitted', 'Pending', 'Approved', 'Partially Paid', 'Fully Paid', 'Rejected'];
const money = (n) =>
  Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isoDay = (d) => {
  if (!d) return '';
  const x = new Date(d);
  return isNaN(x.getTime()) ? '' : x.toISOString().split('T')[0];
};
const showDate = (d) => {
  const s = isoDay(d);
  return s ? s.split('-').reverse().join('/') : '';
};
const firstOfYear = () => `${new Date().getFullYear()}-01-01`;
const todayIso = () => new Date().toISOString().split('T')[0];
const statusClass = (s) => `wc-status wc-status-${String(s || '').toLowerCase().replace(/\s+/g, '-')}`;

function WarrantyClaimReportView({ refreshKey }) {
  const [filters, setFilters] = useState({ from: firstOfYear(), to: todayIso(), company: '', customer: '', status: 'All' });
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState(null);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [company, setCompany] = useState({ name: 'SOFAST (PVT) LTD', address: '', phones: '' });

  useEffect(() => {
    api
      .get('/company-details')
      .then((res) => {
        const d = res.data?.data;
        if (d) {
          setCompany({
            name: d.companyName || 'SOFAST (PVT) LTD',
            address: [d.addressLine1, d.addressLine2, d.city].filter(Boolean).join(', '),
            phones: [d.telephone1, d.telephone2].filter(Boolean).join(' / '),
          });
        }
      })
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = {};
      if (filters.from) params.from = filters.from;
      if (filters.to) params.to = filters.to;
      if (filters.company.trim()) params.company = filters.company.trim();
      if (filters.customer.trim()) params.customer = filters.customer.trim();
      if (filters.status !== 'All') params.status = filters.status;
      const [cRes, pRes] = await Promise.all([
        api.get('/warranty-claims', { params }),
        api.get('/warranty-claims/payments', { params: { company: params.company } }),
      ]);
      const claims = cRes.data?.data || [];
      setRows(claims);
      setSummary(cRes.data?.summary || null);
      const ids = new Set(claims.map((c) => c._id));
      setPayments((pRes.data?.data || []).filter((p) => ids.has(p.claimId)));
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Could not load the report');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const companies = useMemo(() => [...new Set(rows.map((r) => r.warrantyCompany))].sort(), [rows]);
  const s = summary || {};
  const periodText = `${filters.from ? showDate(filters.from) : 'Beginning'} to ${filters.to ? showDate(filters.to) : 'Today'}`;

  const kpis = [
    { label: 'Total Warranty Claims', value: `${s.totalClaims || 0}`, sub: `Rs. ${money(s.totalClaimAmount)}` },
    { label: 'Total Approved Claims', value: `${s.approvedClaims || 0}`, sub: `Rs. ${money(s.totalApprovedAmount)}` },
    { label: 'Total Payments Received', value: `Rs. ${money(s.totalReceived)}`, sub: `Realized Rs. ${money(s.totalRealized)}` },
    { label: 'Outstanding Warranty Credit', value: `Rs. ${money(s.totalOutstanding)}`, sub: `${s.partiallyPaidClaims || 0} partially paid`, alert: true },
    { label: 'Pending Claims', value: `${s.pendingClaims || 0}`, sub: `Rs. ${money(s.pendingClaimAmount)}` },
    { label: 'Fully Paid Claims', value: `${s.fullyPaidClaims || 0}`, sub: `${s.rejectedClaims || 0} rejected` },
  ];

  const tableHead = ['Claim No', 'Date', 'Invoice No', 'Customer', 'Vehicle', 'Warranty Company', 'Claim Amount', 'Approved', 'Received', 'Outstanding', 'Status'];
  const tableBody = rows.map((r) => [
    r.claimNumber,
    showDate(r.date),
    r.invoiceNumber,
    `${r.customerName}${r.customerCode ? ` (${r.customerCode})` : ''}`,
    r.vehicleNumber || '',
    r.warrantyCompany,
    money(r.totalClaimAmount),
    ['Approved', 'Partially Paid', 'Fully Paid'].includes(r.status) ? money(r.approvedAmount) : '-',
    money(r.amountReceived),
    money(r.outstandingBalance),
    r.status,
  ]);

  const exportPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const now = new Date();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(15, 42, 74);
    doc.text(`${company.name} — WARRANTY CLAIM REPORT`, 14, 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(`${company.address}${company.phones ? ` | Tel: ${company.phones}` : ''}`, 14, 19);
    doc.text(
      `Period: ${periodText}${filters.company ? ` | Company: ${filters.company}` : ''}${filters.customer ? ` | Customer: ${filters.customer}` : ''}${filters.status !== 'All' ? ` | Status: ${filters.status}` : ''}`,
      14,
      24
    );
    doc.text(`Generated: ${now.toLocaleDateString()} ${now.toLocaleTimeString()}`, 230, 24);

    autoTable(doc, {
      startY: 28,
      head: [['Total Claims', 'Approved Claims', 'Payments Received', 'Outstanding Credit', 'Pending Claims', 'Fully Paid Claims']],
      body: [[
        `${s.totalClaims || 0}  (Rs. ${money(s.totalClaimAmount)})`,
        `${s.approvedClaims || 0}  (Rs. ${money(s.totalApprovedAmount)})`,
        `Rs. ${money(s.totalReceived)}`,
        `Rs. ${money(s.totalOutstanding)}`,
        `${s.pendingClaims || 0}  (Rs. ${money(s.pendingClaimAmount)})`,
        `${s.fullyPaidClaims || 0}`,
      ]],
      styles: { fontSize: 8.5, cellPadding: 2, halign: 'center' },
      headStyles: { fillColor: [31, 95, 174], textColor: 255, fontStyle: 'bold' },
      margin: { left: 10, right: 10 },
    });

    autoTable(doc, {
      startY: doc.lastAutoTable.finalY + 4,
      head: [tableHead],
      body: tableBody,
      foot: [['TOTAL', '', '', '', '', `${rows.length} claims`, money(s.totalClaimAmount), money(s.totalApprovedAmount), money(s.totalReceived), money(s.totalOutstanding), '']],
      styles: { fontSize: 7.5, cellPadding: 1.8, overflow: 'linebreak' },
      headStyles: { fillColor: [31, 95, 174], textColor: 255, fontStyle: 'bold' },
      footStyles: { fillColor: [227, 236, 248], textColor: [15, 42, 74], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [247, 250, 255] },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 20 },
        1: { cellWidth: 20 },
        2: { cellWidth: 18 },
        6: { halign: 'right' },
        7: { halign: 'right' },
        8: { halign: 'right' },
        9: { halign: 'right', fontStyle: 'bold' },
      },
      margin: { left: 10, right: 10, bottom: 12 },
      didParseCell: (data) => {
        if (data.section === 'foot' && data.column.index >= 6 && data.column.index <= 9) {
          data.cell.styles.halign = 'right';
        }
      },
      didDrawPage: () => {
        const pageCount = doc.internal.getNumberOfPages();
        doc.setFontSize(8);
        doc.setTextColor(100);
        doc.text(`Page ${doc.internal.getCurrentPageInfo().pageNumber} of ${pageCount}`, 270, 203);
      },
    });

    if (payments.length) {
      autoTable(doc, {
        startY: doc.lastAutoTable.finalY + 6,
        head: [['Payment No', 'Claim No', 'Warranty Company', 'Payment Date', 'Cheque No', 'Cheque Date', 'Bank', 'Amount', 'Cheque Status']],
        body: payments.map((p) => [
          p.paymentNumber,
          p.claimNumber,
          p.warrantyCompany,
          showDate(p.paymentDate),
          p.chequeNo,
          showDate(p.chequeDate),
          p.bankName,
          money(p.amount),
          p.realizationStatus + (p.realizedDate ? ` ${showDate(p.realizedDate)}` : ''),
        ]),
        styles: { fontSize: 7.5, cellPadding: 1.8 },
        headStyles: { fillColor: [31, 138, 64], textColor: 255, fontStyle: 'bold' },
        columnStyles: { 7: { halign: 'right' } },
        margin: { left: 10, right: 10, bottom: 12 },
      });
    }

    doc.save(`Warranty_Claim_Report_${todayIso()}.pdf`);
  };

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    const summarySheet = XLSX.utils.aoa_to_sheet([
      [`${company.name} — Warranty Claim Report`],
      [`Period: ${periodText}`],
      [],
      ['Measure', 'Count', 'Amount (Rs.)'],
      ['Total Warranty Claims', s.totalClaims || 0, s.totalClaimAmount || 0],
      ['Total Approved Claims', s.approvedClaims || 0, s.totalApprovedAmount || 0],
      ['Total Payments Received', '', s.totalReceived || 0],
      ['Cheques Realized', '', s.totalRealized || 0],
      ['Total Outstanding Warranty Credit', '', s.totalOutstanding || 0],
      ['Pending Claims', s.pendingClaims || 0, s.pendingClaimAmount || 0],
      ['Partially Paid Claims', s.partiallyPaidClaims || 0, ''],
      ['Fully Paid Claims', s.fullyPaidClaims || 0, ''],
      ['Rejected Claims', s.rejectedClaims || 0, ''],
    ]);
    summarySheet['!cols'] = [{ wch: 36 }, { wch: 10 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary');

    const claimsSheet = XLSX.utils.json_to_sheet(
      rows.map((r) => ({
        'Claim No': r.claimNumber,
        Date: isoDay(r.date),
        'Invoice No': r.invoiceNumber,
        'Customer Code': r.customerCode,
        'Customer Name': r.customerName,
        Telephone: r.customerTelephone,
        'Vehicle No': r.vehicleNumber,
        'Warranty Company': r.warrantyCompany,
        'Claim Amount': r.totalClaimAmount,
        'Approved Amount': ['Approved', 'Partially Paid', 'Fully Paid'].includes(r.status) ? r.approvedAmount : 0,
        'Amount Received': r.amountReceived,
        'Outstanding Balance': r.outstandingBalance,
        Status: r.status,
        Remarks: r.remarks,
      }))
    );
    XLSX.utils.book_append_sheet(wb, claimsSheet, 'Claims');

    const paySheet = XLSX.utils.json_to_sheet(
      payments.map((p) => ({
        'Payment No': p.paymentNumber,
        'Claim No': p.claimNumber,
        'Invoice No': p.invoiceNumber,
        Customer: p.customerName,
        'Warranty Company': p.warrantyCompany,
        'Payment Date': isoDay(p.paymentDate),
        'Cheque No': p.chequeNo,
        'Cheque Date': isoDay(p.chequeDate),
        Bank: p.bankName,
        Amount: p.amount,
        'Cheque Status': p.realizationStatus,
        'Realized Date': isoDay(p.realizedDate),
        Remarks: p.remarks,
      }))
    );
    XLSX.utils.book_append_sheet(wb, paySheet, 'Cheque Payments');

    XLSX.writeFile(wb, `Warranty_Claim_Report_${todayIso()}.xlsx`);
  };

  return (
    <div className="wc-report">
      <div className="wc-card">
        <div className="wc-card-title">
          <span>Warranty Claim Report</span>
          <span className="wc-card-title-sub">{periodText}</span>
        </div>
        <div className="wc-filter-row wc-report-filters">
          <div className="wc-field">
            <label className="wc-label">From</label>
            <input type="date" className="wc-input" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} />
          </div>
          <div className="wc-field">
            <label className="wc-label">To</label>
            <input type="date" className="wc-input" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} />
          </div>
          <div className="wc-field">
            <label className="wc-label">Warranty Company</label>
            <input className="wc-input" list="wcr-company-list" value={filters.company} onChange={(e) => setFilters((f) => ({ ...f, company: e.target.value }))} />
            <datalist id="wcr-company-list">
              {companies.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </div>
          <div className="wc-field">
            <label className="wc-label">Customer</label>
            <input className="wc-input" value={filters.customer} onChange={(e) => setFilters((f) => ({ ...f, customer: e.target.value }))} />
          </div>
          <div className="wc-field">
            <label className="wc-label">Status</label>
            <select className="wc-input" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}>
              <option value="All">All</option>
              {STATUSES.map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          </div>
          <div className="wc-field wc-field-btn wc-filter-buttons">
            <button type="button" className="wc-btn wc-btn-primary" onClick={load} disabled={loading}>
              {loading ? 'Loading…' : 'Show'}
            </button>
            <button type="button" className="wc-btn" onClick={exportPdf} disabled={loading}>Print PDF</button>
            <button type="button" className="wc-btn wc-btn-green" onClick={exportExcel} disabled={loading}>Export Excel</button>
          </div>
        </div>
        {error && <div className="wc-error-line">⚠ {error}</div>}
      </div>

      <div className="wc-kpis wc-kpis-6">
        {kpis.map((k) => (
          <div key={k.label} className={`wc-kpi ${k.alert ? 'wc-kpi-alert' : ''}`}>
            <span>{k.label}</span>
            <strong>{k.value}</strong>
            <span className="wc-muted">{k.sub}</span>
          </div>
        ))}
      </div>

      <div className="wc-card">
        <div className="wc-table-scroll wc-report-table">
          <table className="wc-table">
            <thead>
              <tr>
                {tableHead.map((h, i) => (
                  <th key={h} className={i >= 6 && i <= 9 ? 'r' : ''}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r._id}>
                  <td className="wc-code">{r.claimNumber}</td>
                  <td>{showDate(r.date)}</td>
                  <td>{r.invoiceNumber}</td>
                  <td>{r.customerName}</td>
                  <td>{r.vehicleNumber}</td>
                  <td>{r.warrantyCompany}</td>
                  <td className="r">{money(r.totalClaimAmount)}</td>
                  <td className="r">{['Approved', 'Partially Paid', 'Fully Paid'].includes(r.status) ? money(r.approvedAmount) : '-'}</td>
                  <td className="r">{money(r.amountReceived)}</td>
                  <td className="r wc-strong">{money(r.outstandingBalance)}</td>
                  <td><span className={statusClass(r.status)}>{r.status}</span></td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr className="wc-empty-row">
                  <td colSpan={11}>No warranty claims for this period.</td>
                </tr>
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={6}>TOTAL ({rows.length} claims)</td>
                  <td className="r">{money(s.totalClaimAmount)}</td>
                  <td className="r">{money(s.totalApprovedAmount)}</td>
                  <td className="r">{money(s.totalReceived)}</td>
                  <td className="r">{money(s.totalOutstanding)}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}

export default WarrantyClaimReportView;
