import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import api from '../../services/api';

const fmtMoney = (n) =>
  Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const sanitizeFilename = (name) =>
  String(name || 'Supplier')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'Supplier';

function PurchaseOrderReportView() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notification, setNotification] = useState(null);

  const [suppliers, setSuppliers] = useState([]);
  const [selectedSupplierCode, setSelectedSupplierCode] = useState('');
  const [selectedSupplier, setSelectedSupplier] = useState(null);
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState({
    totalItems: 0,
    outOfStock: 0,
    lowStock: 0,
    availableStock: 0,
  });
  const [company, setCompany] = useState({
    name: 'SOFAST (PVT) LTD',
    address: '7E, MADDEGODA ROAD, MATHUGAMA',
    phones: '034-2210680, 074-0295088',
  });

  // Filters
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('code_asc');

  // Create Purchase Order Modal
  const [showPoModal, setShowPoModal] = useState(false);
  const [poLines, setPoLines] = useState([]);
  const [poRemarks, setPoRemarks] = useState('');
  const [savingPo, setSavingPo] = useState(false);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (selectedSupplierCode) params.append('supplierCode', selectedSupplierCode);
      if (statusFilter) params.append('statusFilter', statusFilter);
      if (search.trim()) params.append('search', search.trim());
      if (sortBy) params.append('sortBy', sortBy);

      const res = await api.get(`/reports/purchase-order?${params.toString()}`);
      if (res.data?.success) {
        if (Array.isArray(res.data.suppliers)) setSuppliers(res.data.suppliers);
        if (res.data.company) setCompany(res.data.company);
        setSelectedSupplier(res.data.supplier || null);
        setItems(res.data.items || []);
        setSummary(
          res.data.summary || { totalItems: 0, outOfStock: 0, lowStock: 0, availableStock: 0 }
        );
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load Purchase Order Report');
    } finally {
      setLoading(false);
    }
  }, [selectedSupplierCode, statusFilter, search, sortBy]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const handlePrint = () => {
    if (!selectedSupplier) return;
    window.print();
  };

  // Real Multi-Page A4 PDF Export using jsPDF + jspdf-autotable
  const handleDownloadPdf = () => {
    if (!selectedSupplier) return;

    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const timeStr = now.toLocaleTimeString();

    const drawHeader = () => {
      doc.setFontSize(14);
      doc.setTextColor(15, 42, 74);
      doc.setFont('helvetica', 'bold');
      doc.text(`${company.name || 'SOFAST (PVT) LTD'} — PURCHASE ORDER REPORT`, 14, 14);

      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(71, 85, 105);
      doc.text(`${company.address || ''} | Tel: ${company.phones || ''}`, 14, 19);

      doc.setFontSize(10);
      doc.setTextColor(15, 42, 74);
      doc.setFont('helvetica', 'bold');
      doc.text(`Supplier: ${selectedSupplier.name} (${selectedSupplier.code})`, 14, 26);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text(`Generated: ${dateStr} ${timeStr}`, 220, 26);

      doc.setFontSize(8.5);
      doc.text(
        `Summary — Total Items: ${summary.totalItems} | Out of Stock: ${summary.outOfStock} | Low Stock: ${summary.lowStock} | Available Stock: ${summary.availableStock}`,
        14,
        32
      );
    };

    const tableRows = items.map((it) => [
      it.code,
      it.description,
      it.supplierCode,
      it.supplierName,
      String(it.currentStock),
      String(it.reorderLevel),
      String(it.reorderQty),
      String(it.suggestedPurchaseQty),
      it.lastGrnDate ? String(it.lastGrnDate).slice(0, 10) : '-',
      fmtMoney(it.lastPurchasePrice),
      it.stockStatus,
    ]);

    autoTable(doc, {
      startY: 36,
      margin: { top: 36, left: 10, right: 10, bottom: 14 },
      head: [
        [
          'Item Code',
          'Description',
          'Sup. Code',
          'Supplier Name',
          'Cur. Stock',
          'Reorder Lvl',
          'Reorder Qty',
          'Suggested PO',
          'Last GRN Date',
          'Last Price',
          'Stock Status',
        ],
      ],
      body: tableRows,
      styles: { fontSize: 7.5, cellPadding: 2, overflow: 'linebreak' },
      headStyles: { fillColor: [31, 95, 174], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [247, 250, 255] },
      columnStyles: {
        0: { cellWidth: 22, fontStyle: 'bold' },
        1: { cellWidth: 52 },
        2: { cellWidth: 18 },
        3: { cellWidth: 36 },
        4: { halign: 'right', cellWidth: 18 },
        5: { halign: 'right', cellWidth: 18 },
        6: { halign: 'right', cellWidth: 18 },
        7: { halign: 'right', cellWidth: 20, fontStyle: 'bold' },
        8: { cellWidth: 22 },
        9: { halign: 'right', cellWidth: 22 },
        10: { cellWidth: 25 },
      },
      didDrawPage: () => {
        drawHeader();
        const pageCount = doc.internal.getNumberOfPages();
        const currentPage = doc.internal.getCurrentPageInfo().pageNumber;
        doc.setFontSize(8);
        doc.setTextColor(100);
        doc.text(`Page ${currentPage} of ${pageCount}`, doc.internal.pageSize.getWidth() - 28, doc.internal.pageSize.getHeight() - 6);
      },
    });

    const filename = `Purchase_Order_Report_${sanitizeFilename(selectedSupplier.name)}_${dateStr}.pdf`;
    doc.save(filename);
    setNotification({ type: 'success', message: `Downloaded ${filename}` });
  };

  // Real .xlsx Workbook Export using xlsx (with 2 sheets, column widths, autofilter, frozen header)
  const handleExportExcel = () => {
    if (!selectedSupplier) return;
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const timeStr = now.toLocaleTimeString();

    const wb = XLSX.utils.book_new();

    // Sheet 1: Purchase Order Report
    const headerBlock = [
      [`${company.name || 'SOFAST (PVT) LTD'} — PURCHASE ORDER REPORT`],
      [`Supplier: ${selectedSupplier.name} (${selectedSupplier.code})`, '', '', `Report Date: ${dateStr} ${timeStr}`],
      [`Filter: ${statusFilter.toUpperCase()}`, '', '', `Total Filtered Items: ${items.length}`],
      [],
      [
        'Item Code',
        'Description',
        'Supplier Code',
        'Supplier Name',
        'Current Stock',
        'Reorder Level',
        'Reorder Quantity',
        'Suggested Purchase Quantity',
        'Last GRN Date',
        'Last Purchase Price',
        'Stock Status',
      ],
    ];

    const dataRows = items.map((it) => [
      it.code,
      it.description,
      it.supplierCode,
      it.supplierName,
      Number(it.currentStock || 0),
      Number(it.reorderLevel || 0),
      Number(it.reorderQty || 0),
      Number(it.suggestedPurchaseQty || 0),
      it.lastGrnDate ? String(it.lastGrnDate).slice(0, 10) : '',
      Number(it.lastPurchasePrice || 0),
      it.stockStatus,
    ]);

    const wsReport = XLSX.utils.aoa_to_sheet([...headerBlock, ...dataRows]);
    wsReport['!cols'] = [
      { wch: 15 },
      { wch: 36 },
      { wch: 14 },
      { wch: 26 },
      { wch: 14 },
      { wch: 14 },
      { wch: 16 },
      { wch: 24 },
      { wch: 15 },
      { wch: 18 },
      { wch: 16 },
    ];

    // Bold header row (row index 4 -> Excel row 5)
    for (let c = 0; c < 11; c++) {
      const cellRef = XLSX.utils.encode_cell({ r: 4, c });
      if (wsReport[cellRef]) {
        wsReport[cellRef].s = { font: { bold: true } };
      }
    }

    // Format numeric columns (cols 4..7 integers/decimals, col 9 price)
    for (let r = 5; r < 5 + dataRows.length; r++) {
      for (const c of [4, 5, 6, 7]) {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (wsReport[ref]) wsReport[ref].z = '#,##0.##';
      }
      const priceRef = XLSX.utils.encode_cell({ r, c: 9 });
      if (wsReport[priceRef]) wsReport[priceRef].z = '#,##0.00';
    }

    // AutoFilter & Freeze header row
    const lastRowNum = Math.max(5, 5 + dataRows.length);
    wsReport['!autofilter'] = { ref: `A5:K${lastRowNum}` };
    wsReport['!views'] = [{ state: 'frozen', ySplit: 5 }];

    XLSX.utils.book_append_sheet(wb, wsReport, 'Purchase Order Report');

    // Sheet 2: Stock Summary
    const summaryRows = [
      ['SOFAST POS — SUPPLIER STOCK SUMMARY'],
      [],
      ['Supplier Code', selectedSupplier.code],
      ['Supplier Name', selectedSupplier.name],
      ['Report Date', `${dateStr} ${timeStr}`],
      [],
      ['Metric', 'Count'],
      ['Total Supplier Items', summary.totalItems],
      ['Out of Stock Items', summary.outOfStock],
      ['Low Stock Items', summary.lowStock],
      ['Available Stock Items', summary.availableStock],
    ];
    const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
    wsSummary['!cols'] = [{ wch: 28 }, { wch: 32 }];
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Stock Summary');

    const filename = `Purchase_Order_Report_${sanitizeFilename(selectedSupplier.name)}_${dateStr}.xlsx`;
    XLSX.writeFile(wb, filename);
    setNotification({ type: 'success', message: `Exported ${filename}` });
  };

  // Purchase Order Preparation Modal
  const openCreatePoModal = () => {
    if (!selectedSupplier || items.length === 0) return;
    const prefilled = items.map((it) => ({
      itemId: it._id,
      code: it.code,
      description: it.description,
      currentStock: it.currentStock,
      reorderLevel: it.reorderLevel,
      stockStatus: it.stockStatus,
      selected: it.suggestedPurchaseQty > 0 || it.stockStatus !== 'Available Stock',
      purchaseQuantity: it.suggestedPurchaseQty > 0 ? it.suggestedPurchaseQty : 1,
      unitPrice: it.lastPurchasePrice || 0,
    }));
    setPoLines(prefilled);
    setPoRemarks('');
    setShowPoModal(true);
  };

  const poTotals = useMemo(() => {
    return poLines.reduce(
      (acc, l) => {
        if (!l.selected) return acc;
        const q = Number(l.purchaseQuantity || 0);
        const p = Number(l.unitPrice || 0);
        if (q > 0) {
          acc.count += 1;
          acc.qty += q;
          acc.value += q * p;
        }
        return acc;
      },
      { count: 0, qty: 0, value: 0 }
    );
  }, [poLines]);

  const handleConfirmCreatePo = async () => {
    const selectedLines = poLines.filter((l) => l.selected && Number(l.purchaseQuantity) > 0);
    if (selectedLines.length === 0) {
      setNotification({ type: 'error', message: 'Select at least one item with Purchase Quantity > 0.' });
      return;
    }

    setSavingPo(true);
    try {
      const res = await api.post('/reports/purchase-orders', {
        supplierId: selectedSupplier._id,
        supplierCode: selectedSupplier.code,
        supplierName: selectedSupplier.name,
        date: new Date().toLocaleDateString('en-CA'),
        remarks: poRemarks,
        lineItems: selectedLines,
      });

      if (res.data?.success) {
        setShowPoModal(false);
        setNotification({
          type: 'success',
          message: res.data.message || `Purchase Order ${res.data.data?.poNumber} created!`,
        });
      }
    } catch (err) {
      setNotification({
        type: 'error',
        message: err.response?.data?.message || 'Failed to create Purchase Order',
      });
    } finally {
      setSavingPo(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '10px' }}>
      {/* Print Styling */}
      <style>{`
        @media print {
          @page { size: A4 landscape; margin: 10mm; }
          .no-print { display: none !important; }
          .po-print-table thead { display: table-header-group; }
          .po-print-table tr { page-break-inside: avoid; }
        }
      `}</style>

      {notification && (
        <div
          className="no-print"
          style={{
            padding: '7px 12px',
            borderRadius: '3px',
            fontSize: '12px',
            fontWeight: 600,
            background: notification.type === 'error' ? '#fee2e2' : '#dcfce7',
            border: `1px solid ${notification.type === 'error' ? '#fca5a5' : '#86efac'}`,
            color: notification.type === 'error' ? '#991b1b' : '#166534',
            display: 'flex',
            justifyContent: 'space-between',
          }}
        >
          <span>{notification.message}</span>
          <button
            type="button"
            onClick={() => setNotification(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700 }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Top Controls Bar */}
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
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-end', flex: 1 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '250px' }}>
            <label style={{ fontSize: '11px', fontWeight: 700, color: '#0f2a4a' }}>
              Select Supplier (Supplier Master)
            </label>
            <select
              value={selectedSupplierCode}
              onChange={(e) => setSelectedSupplierCode(e.target.value)}
              style={{
                height: '29px',
                padding: '2px 8px',
                fontSize: '12px',
                border: '1px solid #94a3b8',
                borderRadius: '2px',
                fontWeight: 600,
              }}
            >
              <option value="">-- Select a Supplier --</option>
              {suppliers.map((s) => (
                <option key={s._id || s.code} value={s.code}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '150px' }}>
            <label style={{ fontSize: '11px', fontWeight: 700, color: '#0f2a4a' }}>Stock Status Filter</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              disabled={!selectedSupplier}
              style={{ height: '29px', padding: '2px 6px', fontSize: '12px', border: '1px solid #94a3b8', borderRadius: '2px' }}
            >
              <option value="all">All Items</option>
              <option value="out">Out of Stock</option>
              <option value="low">Low Stock</option>
              <option value="available">Available Stock</option>
            </select>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '180px', flex: 1 }}>
            <label style={{ fontSize: '11px', fontWeight: 700, color: '#0f2a4a' }}>Search Item Code / Description</label>
            <input
              type="text"
              placeholder="Search code or description..."
              value={search}
              disabled={!selectedSupplier}
              onChange={(e) => setSearch(e.target.value)}
              style={{ height: '29px', padding: '2px 8px', fontSize: '12px', border: '1px solid #94a3b8', borderRadius: '2px' }}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '155px' }}>
            <label style={{ fontSize: '11px', fontWeight: 700, color: '#0f2a4a' }}>Sort By</label>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              disabled={!selectedSupplier}
              style={{ height: '29px', padding: '2px 6px', fontSize: '12px', border: '1px solid #94a3b8', borderRadius: '2px' }}
            >
              <option value="code_asc">Item Code (A–Z)</option>
              <option value="code_desc">Item Code (Z–A)</option>
              <option value="desc_asc">Description (A–Z)</option>
              <option value="desc_desc">Description (Z–A)</option>
              <option value="stock_asc">Current Stock (Low First)</option>
            </select>
          </div>
        </div>

        {/* Action Buttons */}
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={!selectedSupplier || items.length === 0}
            onClick={handlePrint}
            style={{
              height: '29px',
              padding: '0 12px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: selectedSupplier ? 'pointer' : 'not-allowed',
              background: '#0f2a4a',
              color: '#ffffff',
              border: '1px solid #091d34',
              borderRadius: '3px',
              opacity: selectedSupplier && items.length > 0 ? 1 : 0.5,
            }}
          >
            Print
          </button>
          <button
            type="button"
            disabled={!selectedSupplier || items.length === 0}
            onClick={handleDownloadPdf}
            style={{
              height: '29px',
              padding: '0 12px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: selectedSupplier ? 'pointer' : 'not-allowed',
              background: '#b91c1c',
              color: '#ffffff',
              border: '1px solid #991b1b',
              borderRadius: '3px',
              opacity: selectedSupplier && items.length > 0 ? 1 : 0.5,
            }}
          >
            Download PDF
          </button>
          <button
            type="button"
            disabled={!selectedSupplier || items.length === 0}
            onClick={handleExportExcel}
            style={{
              height: '29px',
              padding: '0 12px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: selectedSupplier ? 'pointer' : 'not-allowed',
              background: '#15803d',
              color: '#ffffff',
              border: '1px solid #166534',
              borderRadius: '3px',
              opacity: selectedSupplier && items.length > 0 ? 1 : 0.5,
            }}
          >
            Export Excel
          </button>
          <button
            type="button"
            disabled={!selectedSupplier || items.length === 0}
            onClick={openCreatePoModal}
            style={{
              height: '29px',
              padding: '0 12px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: selectedSupplier ? 'pointer' : 'not-allowed',
              background: '#1f5fae',
              color: '#ffffff',
              border: '1px solid #174a8b',
              borderRadius: '3px',
              opacity: selectedSupplier && items.length > 0 ? 1 : 0.5,
            }}
          >
            Create Purchase Order
          </button>
        </div>
      </div>

      {error && (
        <div className="no-print" style={{ padding: '8px 12px', background: '#fee2e2', border: '1px solid #fca5a5', color: '#991b1b', borderRadius: '3px', fontSize: '12px' }}>
          {error}
        </div>
      )}

      {/* Supplier Info + Summary Cards */}
      {selectedSupplier && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(150px, 1fr))', gap: '8px' }}>
          <div
            onClick={() => setStatusFilter('all')}
            style={{
              cursor: 'pointer',
              background: statusFilter === 'all' ? '#eff6ff' : '#ffffff',
              border: `1px solid ${statusFilter === 'all' ? '#1f5fae' : '#cbd5e1'}`,
              borderRadius: '4px',
              padding: '8px 12px',
            }}
          >
            <div style={{ fontSize: '11px', color: '#475569', fontWeight: 700 }}>Total Supplier Items</div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: '#0f2a4a' }}>{summary.totalItems}</div>
          </div>
          <div
            onClick={() => setStatusFilter('out')}
            style={{
              cursor: 'pointer',
              background: statusFilter === 'out' ? '#fee2e2' : '#fef2f2',
              border: `1px solid ${statusFilter === 'out' ? '#b91c1c' : '#fca5a5'}`,
              borderRadius: '4px',
              padding: '8px 12px',
            }}
          >
            <div style={{ fontSize: '11px', color: '#991b1b', fontWeight: 700 }}>Out of Stock Items</div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: '#b91c1c' }}>{summary.outOfStock}</div>
          </div>
          <div
            onClick={() => setStatusFilter('low')}
            style={{
              cursor: 'pointer',
              background: statusFilter === 'low' ? '#fef3c7' : '#fffbeb',
              border: `1px solid ${statusFilter === 'low' ? '#d97706' : '#fcd34d'}`,
              borderRadius: '4px',
              padding: '8px 12px',
            }}
          >
            <div style={{ fontSize: '11px', color: '#92400e', fontWeight: 700 }}>Low Stock Items</div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: '#b45309' }}>{summary.lowStock}</div>
          </div>
          <div
            onClick={() => setStatusFilter('available')}
            style={{
              cursor: 'pointer',
              background: statusFilter === 'available' ? '#dcfce7' : '#f0fdf4',
              border: `1px solid ${statusFilter === 'available' ? '#15803d' : '#86efac'}`,
              borderRadius: '4px',
              padding: '8px 12px',
            }}
          >
            <div style={{ fontSize: '11px', color: '#166534', fontWeight: 700 }}>Available Stock Items</div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: '#15803d' }}>{summary.availableStock}</div>
          </div>
        </div>
      )}

      {/* Report Sheet */}
      <div style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '4px', padding: '12px' }}>
        {!selectedSupplier ? (
          <div style={{ textAlign: 'center', padding: '48px 16px', color: '#475569', fontSize: '13px' }}>
            <div style={{ fontSize: '15px', fontWeight: 700, color: '#0f2a4a', marginBottom: '6px' }}>
              Select a Supplier to Generate Purchase Order Report
            </div>
            Choose a supplier from the <strong>Select Supplier</strong> dropdown above to load their registered items, reorder levels, and suggested purchase quantities.
          </div>
        ) : (
          <>
            {/* Report Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', borderBottom: '2px solid #0f2a4a', paddingBottom: '8px', marginBottom: '10px' }}>
              <div>
                <div style={{ fontSize: '16px', fontWeight: 800, color: '#0f2a4a' }}>
                  {company.name} — PURCHASE ORDER REPORT
                </div>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#1f5fae', marginTop: '2px' }}>
                  Supplier: {selectedSupplier.name} ({selectedSupplier.code})
                </div>
              </div>
              <div style={{ textAlign: 'right', fontSize: '11.5px', color: '#475569' }}>
                <div><strong>Report Date:</strong> {new Date().toLocaleDateString('en-CA')}</div>
                <div><strong>Showing:</strong> {items.length} item(s)</div>
              </div>
            </div>

            {/* Table */}
            <div style={{ overflowX: 'auto' }}>
              <table className="po-print-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                <thead>
                  <tr style={{ background: '#dce8f8', color: '#0f2a4a' }}>
                    <th style={{ padding: '6px 7px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Item Code</th>
                    <th style={{ padding: '6px 7px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Description</th>
                    <th style={{ padding: '6px 7px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Supplier Code</th>
                    <th style={{ padding: '6px 7px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Supplier Name</th>
                    <th style={{ padding: '6px 7px', border: '1px solid #cbd5e1', textAlign: 'right' }}>Current Stock</th>
                    <th style={{ padding: '6px 7px', border: '1px solid #cbd5e1', textAlign: 'right' }}>Reorder Level</th>
                    <th style={{ padding: '6px 7px', border: '1px solid #cbd5e1', textAlign: 'right' }}>Reorder Quantity</th>
                    <th style={{ padding: '6px 7px', border: '1px solid #cbd5e1', textAlign: 'right' }}>Suggested Purchase Qty</th>
                    <th style={{ padding: '6px 7px', border: '1px solid #cbd5e1', textAlign: 'left' }}>Last GRN Date</th>
                    <th style={{ padding: '6px 7px', border: '1px solid #cbd5e1', textAlign: 'right' }}>Last Purchase Price</th>
                    <th style={{ padding: '6px 7px', border: '1px solid #cbd5e1', textAlign: 'center' }}>Stock Status</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={11} style={{ textAlign: 'center', padding: '28px', color: '#64748b' }}>
                        Loading supplier items...
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={11} style={{ textAlign: 'center', padding: '28px', color: '#64748b' }}>
                        No items match the selected supplier and filters.
                      </td>
                    </tr>
                  ) : (
                    items.map((it, idx) => {
                      const badgeStyle =
                        it.stockStatus === 'Out of Stock'
                          ? { bg: '#fee2e2', fg: '#991b1b' }
                          : it.stockStatus === 'Low Stock'
                          ? { bg: '#fef3c7', fg: '#92400e' }
                          : { bg: '#dcfce7', fg: '#166534' };

                      return (
                        <tr key={it._id || it.code} style={{ background: idx % 2 === 1 ? '#f8fafc' : '#ffffff' }}>
                          <td style={{ padding: '5px 7px', border: '1px solid #e2e8f0', fontWeight: 700 }}>{it.code}</td>
                          <td style={{ padding: '5px 7px', border: '1px solid #e2e8f0' }}>{it.description}</td>
                          <td style={{ padding: '5px 7px', border: '1px solid #e2e8f0' }}>{it.supplierCode}</td>
                          <td style={{ padding: '5px 7px', border: '1px solid #e2e8f0' }}>{it.supplierName}</td>
                          <td style={{ padding: '5px 7px', border: '1px solid #e2e8f0', textAlign: 'right', fontWeight: 700 }}>{it.currentStock}</td>
                          <td style={{ padding: '5px 7px', border: '1px solid #e2e8f0', textAlign: 'right' }}>{it.reorderLevel}</td>
                          <td style={{ padding: '5px 7px', border: '1px solid #e2e8f0', textAlign: 'right' }}>{it.reorderQty}</td>
                          <td style={{ padding: '5px 7px', border: '1px solid #e2e8f0', textAlign: 'right', fontWeight: 700, color: '#1f5fae' }}>
                            {it.suggestedPurchaseQty}
                          </td>
                          <td style={{ padding: '5px 7px', border: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>
                            {it.lastGrnDate ? String(it.lastGrnDate).slice(0, 10) : '-'}
                          </td>
                          <td style={{ padding: '5px 7px', border: '1px solid #e2e8f0', textAlign: 'right' }}>
                            {fmtMoney(it.lastPurchasePrice)}
                          </td>
                          <td style={{ padding: '5px 7px', border: '1px solid #e2e8f0', textAlign: 'center' }}>
                            <span
                              style={{
                                padding: '2px 7px',
                                borderRadius: '3px',
                                fontSize: '11px',
                                fontWeight: 700,
                                background: badgeStyle.bg,
                                color: badgeStyle.fg,
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {it.stockStatus}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Create Purchase Order Modal */}
      {showPoModal && selectedSupplier && (
        <div
          className="no-print"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 300,
          }}
          onClick={() => setShowPoModal(false)}
        >
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #1f5fae',
              borderRadius: '4px',
              width: '860px',
              maxWidth: '95vw',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                background: 'linear-gradient(#2a6fc0, #1f5fae)',
                color: '#ffffff',
                padding: '8px 12px',
                fontSize: '13px',
                fontWeight: 700,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span>Create Purchase Order — {selectedSupplier.name} ({selectedSupplier.code})</span>
              <button
                type="button"
                onClick={() => setShowPoModal(false)}
                style={{ background: 'none', border: 'none', color: '#fff', fontSize: '15px', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div style={{ padding: '12px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ fontSize: '12px', color: '#475569' }}>
                Select items and adjust purchase quantities below. Creating a Purchase Order does <strong>not</strong> create a GRN or modify current inventory.
              </div>

              <div style={{ overflow: 'auto', maxHeight: '360px', border: '1px solid #cbd5e1' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                  <thead>
                    <tr style={{ background: '#dce8f8', color: '#0f2a4a', position: 'sticky', top: 0 }}>
                      <th style={{ padding: '6px', textAlign: 'center' }}>Order</th>
                      <th style={{ padding: '6px', textAlign: 'left' }}>Code</th>
                      <th style={{ padding: '6px', textAlign: 'left' }}>Description</th>
                      <th style={{ padding: '6px', textAlign: 'right' }}>Cur. Stock</th>
                      <th style={{ padding: '6px', textAlign: 'right' }}>Purchase Qty</th>
                      <th style={{ padding: '6px', textAlign: 'right' }}>Est. Unit Price</th>
                      <th style={{ padding: '6px', textAlign: 'right' }}>Line Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {poLines.map((line, idx) => {
                      const lineTotal = Number(line.purchaseQuantity || 0) * Number(line.unitPrice || 0);
                      return (
                        <tr key={line.code} style={{ background: line.selected ? '#f8fafc' : '#ffffff' }}>
                          <td style={{ padding: '5px', textAlign: 'center', borderBottom: '1px solid #e2e8f0' }}>
                            <input
                              type="checkbox"
                              checked={line.selected}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setPoLines((prev) => prev.map((l, i) => (i === idx ? { ...l, selected: checked } : l)));
                              }}
                            />
                          </td>
                          <td style={{ padding: '5px', fontWeight: 700, borderBottom: '1px solid #e2e8f0' }}>{line.code}</td>
                          <td style={{ padding: '5px', borderBottom: '1px solid #e2e8f0' }}>{line.description}</td>
                          <td style={{ padding: '5px', textAlign: 'right', borderBottom: '1px solid #e2e8f0' }}>{line.currentStock}</td>
                          <td style={{ padding: '5px', textAlign: 'right', borderBottom: '1px solid #e2e8f0' }}>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={line.purchaseQuantity}
                              disabled={!line.selected}
                              onChange={(e) => {
                                const val = e.target.value;
                                setPoLines((prev) => prev.map((l, i) => (i === idx ? { ...l, purchaseQuantity: val } : l)));
                              }}
                              style={{ width: '75px', textAlign: 'right', padding: '2px 5px', border: '1px solid #94a3b8', borderRadius: '2px' }}
                            />
                          </td>
                          <td style={{ padding: '5px', textAlign: 'right', borderBottom: '1px solid #e2e8f0' }}>
                            {fmtMoney(line.unitPrice)}
                          </td>
                          <td style={{ padding: '5px', textAlign: 'right', fontWeight: 700, borderBottom: '1px solid #e2e8f0' }}>
                            {line.selected ? fmtMoney(lineTotal) : '0.00'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                <input
                  type="text"
                  placeholder="Optional PO remarks..."
                  value={poRemarks}
                  onChange={(e) => setPoRemarks(e.target.value)}
                  style={{ flex: 1, height: '29px', padding: '2px 8px', border: '1px solid #94a3b8', borderRadius: '2px', fontSize: '12px' }}
                />
                <div style={{ fontSize: '13px', fontWeight: 700, color: '#065f46', background: '#ecfdf5', padding: '5px 12px', border: '1px solid #6ee7b7', borderRadius: '3px' }}>
                  Selected: {poTotals.count} items ({poTotals.qty} qty) | Est. Value: Rs. {fmtMoney(poTotals.value)}
                </div>
              </div>
            </div>

            <div style={{ padding: '8px 12px', background: '#f8fafc', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                onClick={() => setShowPoModal(false)}
                style={{ height: '29px', padding: '0 12px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', border: '1px solid #94a3b8', borderRadius: '3px', background: '#ffffff' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingPo || poTotals.count === 0}
                onClick={handleConfirmCreatePo}
                style={{
                  height: '29px',
                  padding: '0 14px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: '1px solid #164785',
                  borderRadius: '3px',
                  background: '#1f5fae',
                  color: '#ffffff',
                  opacity: savingPo || poTotals.count === 0 ? 0.55 : 1,
                }}
              >
                {savingPo ? 'Creating...' : 'Confirm Purchase Order'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default PurchaseOrderReportView;
