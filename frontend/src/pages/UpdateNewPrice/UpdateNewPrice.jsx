import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import { useConfirm } from '../../context/ConfirmContext';
import api from '../../services/api';
import './UpdateNewPrice.css';

const fmtMoney = (n) =>
  n === null || n === undefined
    ? '-'
    : Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const autoDetectColumn = (headers, candidates) => {
  for (const cand of candidates) {
    const found = headers.find((h) => h.toLowerCase().trim() === cand);
    if (found) return found;
  }
  for (const cand of candidates) {
    const found = headers.find((h) => h.toLowerCase().includes(cand));
    if (found) return found;
  }
  return '';
};

function UpdateNewPrice() {
  const navigate = useNavigate();
  const { confirm } = useConfirm();
  const fileInputRef = useRef(null);

  const [activeTab, setActiveTab] = useState('import'); // 'import' | 'history'
  const [notification, setNotification] = useState(null);

  // Suppliers
  const [suppliers, setSuppliers] = useState([]);
  const [selectedSupplierCode, setSelectedSupplierCode] = useState('');

  // Uploaded Excel state
  const [isDragging, setIsDragging] = useState(false);
  const [fileName, setFileName] = useState('');
  const [uploadHash, setUploadHash] = useState('');
  const [excelHeaders, setExcelHeaders] = useState([]);
  const [rawExcelRows, setRawExcelRows] = useState([]);

  // Column Mapping
  const [mapping, setMapping] = useState({
    code: '',
    description: '',
    barcode: '',
    purchasePrice: '',
    sellingPrice: '',
    discount: '',
    supplierCode: '',
  });

  // Update Options
  const [updateFields, setUpdateFields] = useState({
    purchasePrice: true,
    sellingPrice: false,
    discount: false,
  });
  const [matchByBarcode, setMatchByBarcode] = useState(true);

  // Preview & Summary
  const [processing, setProcessing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [previewRows, setPreviewRows] = useState([]);
  const [summary, setSummary] = useState(null);
  const [completedBatch, setCompletedBatch] = useState(null);

  // History State
  const [historyRows, setHistoryRows] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [histSupplier, setHistSupplier] = useState('');
  const [histItemCode, setHistItemCode] = useState('');
  const [histStartDate, setHistStartDate] = useState('');
  const [histEndDate, setHistEndDate] = useState('');

  useEffect(() => {
    fetchSuppliers();
  }, []);

  useEffect(() => {
    if (activeTab === 'history') {
      fetchHistory();
    }
  }, [activeTab]);

  const fetchSuppliers = async () => {
    try {
      const res = await api.get('/suppliers');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setSuppliers(res.data.data);
      }
    } catch {
      // ignore
    }
  };

  const fetchHistory = async () => {
    setHistoryLoading(true);
    try {
      const params = new URLSearchParams();
      if (histSupplier.trim()) params.append('supplier', histSupplier.trim());
      if (histItemCode.trim()) params.append('itemCode', histItemCode.trim());
      if (histStartDate) params.append('startDate', histStartDate);
      if (histEndDate) params.append('endDate', histEndDate);
      const res = await api.get(`/price-updates/history?${params.toString()}`);
      if (res.data?.success && res.data?.data) {
        setHistoryRows(res.data.data.rows || []);
      }
    } catch {
      setHistoryRows([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleFileSelected = async (file) => {
    if (!file) return;
    const ext = file.name.split('.').pop().toLowerCase();
    if (!['xlsx', 'xls', 'csv'].includes(ext)) {
      setNotification({
        type: 'error',
        message: 'Unsupported file format. Please upload .xlsx, .xls, or .csv.',
      });
      return;
    }

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array', raw: false });
      let combinedRows = [];
      let detectedHeaders = [];

      wb.SheetNames.forEach((sheetName) => {
        const ws = wb.Sheets[sheetName];
        // raw: false preserves leading zeros in strings like '01100342'
        const json = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false });
        if (json.length > 0) {
          if (detectedHeaders.length === 0) {
            detectedHeaders = Object.keys(json[0]);
          }
          combinedRows = combinedRows.concat(json);
        }
      });

      if (combinedRows.length === 0) {
        setNotification({ type: 'error', message: 'The uploaded file contains no data rows.' });
        return;
      }

      setFileName(file.name);
      setUploadHash(`${file.name}:${file.size}:${combinedRows.length}`);
      setExcelHeaders(detectedHeaders);
      setRawExcelRows(combinedRows);
      setPreviewRows([]);
      setSummary(null);
      setCompletedBatch(null);

      setMapping({
        code: autoDetectColumn(detectedHeaders, ['item code', 'product code', 'code', 'item_code', 'part no']),
        description: autoDetectColumn(detectedHeaders, ['item description', 'description', 'desc', 'name']),
        barcode: autoDetectColumn(detectedHeaders, ['barcode', 'bar code', 'ean']),
        purchasePrice: autoDetectColumn(detectedHeaders, ['purchase price', 'cost price', 'cost', 'unit cost', 'net cost']),
        sellingPrice: autoDetectColumn(detectedHeaders, ['selling price', 'sel.price', 'sell price', 'retail price', 'price']),
        discount: autoDetectColumn(detectedHeaders, ['discount', 'discount %', 'disc']),
        supplierCode: autoDetectColumn(detectedHeaders, ['supplier code', 'supp code', 'supplier']),
      });

      setNotification({
        type: 'info',
        message: `Loaded "${file.name}" (${combinedRows.length} rows). Verify column mapping and click "Upload and Process".`,
      });
    } catch (err) {
      setNotification({ type: 'error', message: `Failed to read Excel file: ${err.message}` });
    }
  };

  const handleUploadAndProcess = async () => {
    if (rawExcelRows.length === 0) {
      setNotification({ type: 'error', message: 'Please select an Excel or CSV file first.' });
      return;
    }
    if (!mapping.code && !mapping.barcode) {
      setNotification({
        type: 'error',
        message: 'Please map at least Item Code (or Barcode) before processing.',
      });
      return;
    }
    if (!updateFields.purchasePrice && !updateFields.sellingPrice && !updateFields.discount) {
      setNotification({
        type: 'error',
        message: 'Please select at least one price field to update (Purchase Price, Selling Price, or Discount).',
      });
      return;
    }

    setProcessing(true);
    setNotification(null);
    setCompletedBatch(null);

    try {
      const mappedRows = rawExcelRows.map((row, idx) => ({
        rowNumber: idx + 1,
        code: mapping.code ? String(row[mapping.code] ?? '').trim() : '',
        description: mapping.description ? String(row[mapping.description] ?? '').trim() : '',
        barcode: mapping.barcode ? String(row[mapping.barcode] ?? '').trim() : '',
        purchasePrice: mapping.purchasePrice ? row[mapping.purchasePrice] : '',
        sellingPrice: mapping.sellingPrice ? row[mapping.sellingPrice] : '',
        discount: mapping.discount ? row[mapping.discount] : '',
        supplierCode: mapping.supplierCode ? String(row[mapping.supplierCode] ?? '').trim() : '',
      }));

      const res = await api.post('/price-updates/preview', {
        rows: mappedRows,
        matchByBarcode,
        updateFields,
      });

      if (res.data?.success && res.data?.data) {
        setPreviewRows(res.data.data.previewRows || []);
        setSummary(res.data.data.summary || null);
        setNotification({
          type: 'success',
          message: `Preview ready: ${res.data.data.summary?.pricesUpdated || 0} item(s) have price changes.`,
        });
      }
    } catch (err) {
      setNotification({
        type: 'error',
        message: err.response?.data?.message || 'Failed to process price comparison preview.',
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleConfirmAndUpdate = async () => {
    const changedCount = previewRows.filter((r) => r.status === 'Price Changed').length;
    if (changedCount === 0) {
      setNotification({ type: 'error', message: 'There are no changed prices to update.' });
      return;
    }

    const ok = await confirm({
      title: 'Confirm Price Update',
      message: 'Are you sure you want to update the selected item prices?',
      icon: 'warning',
    });
    if (!ok) return;

    const supObj = suppliers.find((s) => s.code === selectedSupplierCode);
    const fieldHash = `${updateFields.purchasePrice ? 'P' : ''}${updateFields.sellingPrice ? 'S' : ''}${updateFields.discount ? 'D' : ''}`;

    setConfirming(true);
    try {
      const res = await api.post('/price-updates/confirm', {
        supplierCode: selectedSupplierCode || '',
        supplierName: supObj?.name || 'Multiple / Unspecified',
        fileName,
        uploadHash: `${uploadHash}:${fieldHash}`,
        updateFields,
        previewRows,
        summary,
      });

      if (res.data?.success && res.data?.data) {
        setCompletedBatch(res.data.data);
        setNotification({
          type: 'success',
          message: res.data.message || 'Selected item prices updated successfully!',
        });
      }
    } catch (err) {
      setNotification({
        type: 'error',
        message: err.response?.data?.message || 'Failed to confirm price update.',
      });
    } finally {
      setConfirming(false);
    }
  };

  const handleExportResultsExcel = () => {
    if (previewRows.length === 0) return;
    const wb = XLSX.utils.book_new();
    const header = [
      'Item Code',
      'Description',
      'Current Purchase Price',
      'New Purchase Price',
      'Current Selling Price',
      'New Selling Price',
      'Price Difference',
      'Update Status',
    ];
    const rows = previewRows.map((r) => [
      r.code,
      r.description,
      Number(r.currentPurchasePrice || 0),
      r.newPurchasePrice !== null ? Number(r.newPurchasePrice) : '',
      Number(r.currentSellingPrice || 0),
      r.newSellingPrice !== null ? Number(r.newSellingPrice) : '',
      Number(r.priceDifference || 0),
      r.status,
    ]);
    const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
    ws['!cols'] = [
      { wch: 16 },
      { wch: 36 },
      { wch: 20 },
      { wch: 20 },
      { wch: 20 },
      { wch: 20 },
      { wch: 16 },
      { wch: 18 },
    ];
    XLSX.utils.book_append_sheet(wb, ws, 'Price Update Results');
    const outName = `SOFAST_Price_Update_Results_${new Date().toLocaleDateString('en-CA')}.xlsx`;
    XLSX.writeFile(wb, outName);
  };

  const handleClear = () => {
    setFileName('');
    setUploadHash('');
    setExcelHeaders([]);
    setRawExcelRows([]);
    setPreviewRows([]);
    setSummary(null);
    setCompletedBatch(null);
    setNotification(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const getBadgeClass = (status) => {
    if (status === 'Price Changed') return 'changed';
    if (status === 'No Change') return 'nochange';
    if (status === 'Item Not Found') return 'notfound';
    if (status === 'Duplicate Item') return 'duplicate';
    return 'invalid';
  };

  return (
    <div className="up-window-wrapper">
      <div className="up-titlebar">
        <span className="up-titlebar-text">SOFAST POS — MASTER FILES: UPDATE NEW PRICE</span>
        <button
          type="button"
          className="up-titlebar-close"
          onClick={() => navigate('/management')}
          title="Close"
        >
          &#x2715;
        </button>
      </div>

      <ClassicNavbar activeMenu="master-files" />

      <div className="up-main">
        <div className="up-tabs">
          <button
            type="button"
            className={`up-tab-btn ${activeTab === 'import' ? 'active' : ''}`}
            onClick={() => setActiveTab('import')}
          >
            Update New Price (Excel Import)
          </button>
          <button
            type="button"
            className={`up-tab-btn ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => setActiveTab('history')}
          >
            Price Update History
          </button>
        </div>

        {notification && (
          <div className={`up-notification ${notification.type}`}>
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

        {activeTab === 'import' ? (
          <>
            {/* Supplier & Upload Card */}
            <div className="up-card">
              <div className="up-card-title">
                <span>UPDATE NEW PRICE — Supplier Excel Upload</span>
                <span style={{ fontSize: '11px', fontWeight: 400 }}>
                  Preserves leading zeros, stock quantities, and unrelated Item Master fields
                </span>
              </div>

              <div className="up-card-body">
                <div className="up-top-grid">
                  <div className="up-field">
                    <label htmlFor="up-supplier">Supplier (Supplier Master)</label>
                    <select
                      id="up-supplier"
                      className="up-select"
                      value={selectedSupplierCode}
                      onChange={(e) => setSelectedSupplierCode(e.target.value)}
                    >
                      <option value="">-- Select Supplier (Optional / All) --</option>
                      {suppliers.map((s) => (
                        <option key={s._id || s.code} value={s.code}>
                          {s.name} ({s.code})
                        </option>
                      ))}
                    </select>
                    <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px' }}>
                      Supported formats: <strong>.xlsx, .xls, .csv</strong>
                    </div>
                  </div>

                  <div
                    className={`up-dropzone ${isDragging ? 'dragging' : ''}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragging(false);
                      const f = e.dataTransfer.files?.[0];
                      if (f) handleFileSelected(f);
                    }}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleFileSelected(f);
                      }}
                    />
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#0f2a4a' }}>
                        {fileName ? `Selected File: ${fileName}` : 'Drag and drop supplier Excel file here'}
                      </div>
                      <div style={{ fontSize: '11px', color: '#475569' }}>
                        {rawExcelRows.length > 0
                          ? `${rawExcelRows.length} rows detected across columns: ${excelHeaders.join(', ')}`
                          : 'Or click to browse (.xlsx, .xls, .csv)'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="up-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        fileInputRef.current?.click();
                      }}
                    >
                      Select Excel File
                    </button>
                  </div>
                </div>

                {/* Column Mapping Section */}
                {excelHeaders.length > 0 && (
                  <div>
                    <div style={{ fontSize: '11.5px', fontWeight: 700, marginBottom: '5px', color: '#1f5fae' }}>
                      Map Excel Columns to SOFAST Fields:
                    </div>
                    <div className="up-mapping-grid">
                      {[
                        ['code', 'Item Code *'],
                        ['description', 'Item Description'],
                        ['barcode', 'Barcode'],
                        ['purchasePrice', 'Purchase / Cost Price'],
                        ['sellingPrice', 'Selling Price'],
                        ['discount', 'Discount'],
                        ['supplierCode', 'Supplier Code'],
                      ].map(([key, label]) => (
                        <div className="up-field" key={key}>
                          <label>{label}</label>
                          <select
                            className="up-select"
                            value={mapping[key]}
                            onChange={(e) => setMapping((p) => ({ ...p, [key]: e.target.value }))}
                          >
                            <option value="">-- Not Mapped --</option>
                            {excelHeaders.map((h) => (
                              <option key={h} value={h}>
                                {h}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Update Field Checkboxes & Actions */}
                <div className="up-options-bar">
                  <div className="up-checkbox-group">
                    <span style={{ fontSize: '11.5px', fontWeight: 700 }}>Fields to Update:</span>
                    <label className="up-checkbox-label">
                      <input
                        type="checkbox"
                        checked={updateFields.purchasePrice}
                        onChange={(e) =>
                          setUpdateFields((p) => ({ ...p, purchasePrice: e.target.checked }))
                        }
                      />
                      Purchase Price / Cost Price
                    </label>
                    <label className="up-checkbox-label">
                      <input
                        type="checkbox"
                        checked={updateFields.sellingPrice}
                        onChange={(e) =>
                          setUpdateFields((p) => ({ ...p, sellingPrice: e.target.checked }))
                        }
                      />
                      Selling Price
                    </label>
                    <label className="up-checkbox-label">
                      <input
                        type="checkbox"
                        checked={updateFields.discount}
                        onChange={(e) =>
                          setUpdateFields((p) => ({ ...p, discount: e.target.checked }))
                        }
                      />
                      Discount
                    </label>
                    <label className="up-checkbox-label" style={{ marginLeft: '10px', color: '#334155' }}>
                      <input
                        type="checkbox"
                        checked={matchByBarcode}
                        onChange={(e) => setMatchByBarcode(e.target.checked)}
                      />
                      Fallback Match by Barcode
                    </label>
                  </div>

                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button type="button" className="up-btn" onClick={handleClear}>
                      Clear
                    </button>
                    <button
                      type="button"
                      className="up-btn up-btn-primary"
                      disabled={processing || rawExcelRows.length === 0}
                      onClick={handleUploadAndProcess}
                    >
                      {processing ? 'Processing...' : 'Upload and Process'}
                    </button>
                    {previewRows.length > 0 && (
                      <>
                        <button type="button" className="up-btn" onClick={handleExportResultsExcel}>
                          Download Results Excel
                        </button>
                        <button
                          type="button"
                          className="up-btn up-btn-success"
                          disabled={confirming || Boolean(completedBatch) || (summary?.pricesUpdated || 0) === 0}
                          onClick={handleConfirmAndUpdate}
                        >
                          {confirming
                            ? 'Updating...'
                            : completedBatch
                            ? `Updated (${completedBatch.batchId})`
                            : 'Confirm & Update Prices'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Summary Strip */}
            {summary && (
              <div className="up-summary-strip">
                <div className="up-summary-box">
                  <div className="lbl">Total Excel Records</div>
                  <div className="val">{summary.totalRecords}</div>
                </div>
                <div className="up-summary-box">
                  <div className="lbl">Matched Items</div>
                  <div className="val">{summary.matchedItems}</div>
                </div>
                <div className="up-summary-box" style={{ background: '#f0fdf4', borderColor: '#86efac' }}>
                  <div className="lbl" style={{ color: '#166534' }}>Prices Changed / Updated</div>
                  <div className="val" style={{ color: '#15803d' }}>{summary.pricesUpdated}</div>
                </div>
                <div className="up-summary-box">
                  <div className="lbl">No Price Changes</div>
                  <div className="val">{summary.noChange}</div>
                </div>
                <div className="up-summary-box" style={{ background: '#fef2f2', borderColor: '#fca5a5' }}>
                  <div className="lbl" style={{ color: '#991b1b' }}>Items Not Found</div>
                  <div className="val" style={{ color: '#b91c1c' }}>{summary.itemsNotFound}</div>
                </div>
                <div className="up-summary-box" style={{ background: '#fffbeb', borderColor: '#fcd34d' }}>
                  <div className="lbl" style={{ color: '#92400e' }}>Duplicate Records</div>
                  <div className="val" style={{ color: '#b45309' }}>{summary.duplicateRecords}</div>
                </div>
                <div className="up-summary-box">
                  <div className="lbl">Invalid Records</div>
                  <div className="val" style={{ color: '#9d174d' }}>{summary.invalidRecords}</div>
                </div>
              </div>
            )}

            {/* Price Comparison Preview Table */}
            <div className="up-card up-table-card">
              <div className="up-card-title">
                <span>Price Comparison Preview ({previewRows.length})</span>
                <span style={{ fontSize: '11px', fontWeight: 400 }}>
                  {completedBatch
                    ? `Batch ${completedBatch.batchId} committed to Item Master`
                    : 'Review highlighted changes before clicking Confirm & Update Prices'}
                </span>
              </div>
              <div className="up-table-scroll">
                <table className="up-table">
                  <thead>
                    <tr>
                      <th>Item Code</th>
                      <th>Description</th>
                      <th className="num">Current Purchase Price</th>
                      <th className="num">New Purchase Price</th>
                      <th className="num">Current Selling Price</th>
                      <th className="num">New Selling Price</th>
                      <th className="num">Price Difference</th>
                      <th>Update Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: '#64748b' }}>
                          Upload a supplier Excel/CSV file and click &quot;Upload and Process&quot; to preview price comparisons.
                        </td>
                      </tr>
                    ) : (
                      previewRows.map((row, idx) => (
                        <tr
                          key={`${row.code}-${idx}`}
                          className={row.status === 'Price Changed' ? 'up-row-changed' : ''}
                        >
                          <td style={{ fontWeight: 700 }}>{row.code || '-'}</td>
                          <td>{row.description}</td>
                          <td className="num">{fmtMoney(row.currentPurchasePrice)}</td>
                          <td className="num" style={{ fontWeight: row.status === 'Price Changed' ? 700 : 400 }}>
                            {fmtMoney(row.newPurchasePrice)}
                          </td>
                          <td className="num">{fmtMoney(row.currentSellingPrice)}</td>
                          <td className="num" style={{ fontWeight: row.status === 'Price Changed' ? 700 : 400 }}>
                            {fmtMoney(row.newSellingPrice)}
                          </td>
                          <td
                            className="num"
                            style={{
                              fontWeight: 700,
                              color:
                                row.priceDifference > 0
                                  ? '#15803d'
                                  : row.priceDifference < 0
                                  ? '#b91c1c'
                                  : '#475569',
                            }}
                          >
                            {row.priceDifference > 0
                              ? `+${fmtMoney(row.priceDifference)}`
                              : fmtMoney(row.priceDifference)}
                          </td>
                          <td>
                            <span className={`up-status-badge ${getBadgeClass(row.status)}`}>
                              {row.status}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : (
          /* Price Update History Tab */
          <>
            <div className="up-card">
              <div className="up-card-title">
                <span>Price Update History — Audit Log</span>
              </div>
              <div className="up-card-body" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: '10px' }}>
                <div className="up-field" style={{ minWidth: '180px' }}>
                  <label>Supplier</label>
                  <input
                    type="text"
                    className="up-input"
                    placeholder="Supplier code or name..."
                    value={histSupplier}
                    onChange={(e) => setHistSupplier(e.target.value)}
                  />
                </div>
                <div className="up-field" style={{ minWidth: '160px' }}>
                  <label>Item Code</label>
                  <input
                    type="text"
                    className="up-input"
                    placeholder="Item code..."
                    value={histItemCode}
                    onChange={(e) => setHistItemCode(e.target.value)}
                  />
                </div>
                <div className="up-field">
                  <label>From Date</label>
                  <input
                    type="date"
                    className="up-input"
                    value={histStartDate}
                    onChange={(e) => setHistStartDate(e.target.value)}
                  />
                </div>
                <div className="up-field">
                  <label>To Date</label>
                  <input
                    type="date"
                    className="up-input"
                    value={histEndDate}
                    onChange={(e) => setHistEndDate(e.target.value)}
                  />
                </div>
                <button type="button" className="up-btn up-btn-primary" onClick={fetchHistory}>
                  {historyLoading ? 'Loading...' : 'Search History'}
                </button>
              </div>
            </div>

            <div className="up-card up-table-card">
              <div className="up-table-scroll">
                <table className="up-table">
                  <thead>
                    <tr>
                      <th>Update Batch ID</th>
                      <th>Date</th>
                      <th>Supplier</th>
                      <th>Uploaded File Name</th>
                      <th>Item Code</th>
                      <th>Item Description</th>
                      <th className="num">Prev. Purchase</th>
                      <th className="num">New Purchase</th>
                      <th className="num">Prev. Selling</th>
                      <th className="num">New Selling</th>
                      <th>Updated By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyRows.length === 0 ? (
                      <tr>
                        <td colSpan={11} style={{ textAlign: 'center', padding: '36px', color: '#64748b' }}>
                          No price update history records found.
                        </td>
                      </tr>
                    ) : (
                      historyRows.map((h, i) => (
                        <tr key={`${h.batchId}-${h.code}-${i}`}>
                          <td style={{ fontWeight: 700 }}>{h.batchId}</td>
                          <td>{h.date}</td>
                          <td>{h.supplierName || h.supplierCode || '-'}</td>
                          <td>{h.fileName || '-'}</td>
                          <td style={{ fontWeight: 700 }}>{h.code}</td>
                          <td>{h.description}</td>
                          <td className="num">{fmtMoney(h.prevPurchasePrice)}</td>
                          <td className="num" style={{ fontWeight: 700, color: '#1f5fae' }}>
                            {fmtMoney(h.newPurchasePrice)}
                          </td>
                          <td className="num">{fmtMoney(h.prevSellingPrice)}</td>
                          <td className="num" style={{ fontWeight: 700, color: '#15803d' }}>
                            {fmtMoney(h.newSellingPrice)}
                          </td>
                          <td>{h.updatedBy || 'admin'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default UpdateNewPrice;
