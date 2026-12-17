import { useState, useEffect, useCallback } from 'react';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import { useAuth } from '../../context/AuthContext';
import { useConfirm } from '../../context/ConfirmContext';
import api from '../../services/api';
import './GrnApproval.css';

const fmtMoney = (n) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const fmtDate = (d) => {
  if (!d) return '-';
  const dt = new Date(d);
  return isNaN(dt.getTime()) ? '-' : dt.toISOString().split('T')[0];
};

const statusClass = (st) => {
  if (st === 'Approved') return 'approved';
  if (st === 'Rejected') return 'rejected';
  if (st === 'Returned for Correction') return 'returned';
  if (st === 'Pending') return 'pending';
  return 'draft';
};

const ALLOWED_EXTS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'xls', 'xlsx']);
const MAX_FILE_BYTES = 5 * 1024 * 1024;

function GrnApproval() {
  const { isAdmin, currentUser } = useAuth();
  const { confirm } = useConfirm();
  const todayStr = new Date().toISOString().split('T')[0];

  const [activeTab, setActiveTab] = useState(isAdmin ? 'queue' : 'form');
  const [notification, setNotification] = useState(null);
  const [loading, setLoading] = useState(false);

  // Master data
  const [suppliersList, setSuppliersList] = useState([]);
  const [itemsList, setItemsList] = useState([]);

  // Active A-GRN Form state
  const [editingId, setEditingId] = useState(null);
  const [editingStatus, setEditingStatus] = useState('Draft');
  const [correctionBanner, setCorrectionBanner] = useState('');
  const [header, setHeader] = useState({
    approvalNumber: '',
    date: todayStr,
    supplierCode: '',
    supplierName: '',
    supplierInvoiceNo: '',
    paidBy: 'Cash',
    payDate: '',
    remark: '',
  });

  const [itemDraft, setItemDraft] = useState({
    code: '',
    description: '',
    unitPrice: '',
    sellingPrice: '',
    quantity: '1',
    discount: '0',
    value: '0.00',
    closingStock: '',
    locationCode: 'Main Store',
    lastGrn: '',
    lastGrnDate: '',
  });

  const [lineItems, setLineItems] = useState([]);
  const [attachments, setAttachments] = useState([]);

  // Approval Queue / My Submissions list
  const [approvalsList, setApprovalsList] = useState([]);
  const [statusFilter, setStatusFilter] = useState(isAdmin ? 'Pending' : 'all');
  const [supplierFilter, setSupplierFilter] = useState('');
  const [numberFilter, setNumberFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Review Modal state
  const [reviewModal, setReviewModal] = useState({
    isOpen: false,
    doc: null,
    loading: false,
  });
  const [adminActionReason, setAdminActionReason] = useState('');

  const showNotice = (message, type = 'info') => {
    setNotification({ message, type });
    setTimeout(() => {
      setNotification((prev) => (prev?.message === message ? null : prev));
    }, 5500);
  };

  const fetchNextNumber = useCallback(async () => {
    try {
      const res = await api.get('/grn-approvals/next-number');
      if (res.data?.data?.approvalNumber) {
        setHeader((prev) => ({ ...prev, approvalNumber: res.data.data.approvalNumber }));
      }
    } catch {
      // ignore
    }
  }, []);

  const fetchMasterData = useCallback(async () => {
    try {
      const [supRes, itemRes] = await Promise.all([
        api.get('/suppliers').catch(() => null),
        api.get('/items?limit=all').catch(() => null),
      ]);
      if (supRes?.data?.data) setSuppliersList(supRes.data.data);
      if (itemRes?.data?.data) setItemsList(itemRes.data.data);
    } catch {
      // ignore
    }
  }, []);

  const fetchApprovals = useCallback(async () => {
    try {
      setLoading(true);
      const params = { status: statusFilter };
      if (supplierFilter.trim()) params.supplier = supplierFilter.trim();
      if (numberFilter.trim()) params.approvalNumber = numberFilter.trim();
      if (dateFrom) params.dateFrom = dateFrom;
      if (dateTo) params.dateTo = dateTo;
      const res = await api.get('/grn-approvals', { params });
      if (res.data?.success) {
        setApprovalsList(res.data.data || []);
      }
    } catch (err) {
      showNotice(err.response?.data?.message || 'Failed to load GRN Approvals', 'error');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, supplierFilter, numberFilter, dateFrom, dateTo]);

  useEffect(() => {
    fetchMasterData();
    fetchNextNumber();
  }, [fetchMasterData, fetchNextNumber]);

  useEffect(() => {
    fetchApprovals();
  }, [fetchApprovals]);

  const recalcDraftValue = (price, qty, disc) => {
    const p = Number(price) || 0;
    const q = Number(qty) || 0;
    const d = Math.max(0, Math.min(100, Number(disc) || 0));
    return (p * q * (1 - d / 100)).toFixed(2);
  };

  const handleSelectItemCode = async (codeVal) => {
    const trimmed = String(codeVal || '').trim();
    const match = itemsList.find(
      (i) =>
        String(i.code || '').toLowerCase() === trimmed.toLowerCase() ||
        String(i.barcode || i.barCode || '').toLowerCase() === trimmed.toLowerCase()
    );
    if (!match) {
      setItemDraft((prev) => ({ ...prev, code: codeVal }));
      return;
    }

    const pPrice = match.costPrice ?? match.cost ?? match.purchasePrice ?? 0;
    const sPrice = match.sellingPrice ?? match.finalSellingPrice ?? 0;
    const qty = itemDraft.quantity || '1';
    const disc = itemDraft.discount || '0';

    let lastGrn = '';
    let lastGrnDate = '';
    try {
      const hRes = await api.get(`/grn/item-history/${encodeURIComponent(match.code)}`).catch(() => null);
      const hist = hRes?.data?.data || [];
      if (hist.length > 0) {
        lastGrn = hist[0].grnNumber || '';
        lastGrnDate = fmtDate(hist[0].date);
      }
    } catch {
      // ignore
    }

    setItemDraft({
      code: match.code,
      description: match.description || '',
      unitPrice: String(pPrice),
      sellingPrice: String(sPrice),
      quantity: qty,
      discount: disc,
      value: recalcDraftValue(pPrice, qty, disc),
      closingStock: String(match.quantity ?? match.stockInHand ?? 0),
      locationCode: match.location || match.rackBin || 'Main Store',
      lastGrn,
      lastGrnDate,
    });
  };

  const handleAddLineItem = () => {
    if (!itemDraft.code.trim()) {
      showNotice('Please enter or select an Item Code.', 'warning');
      return;
    }
    const qty = Number(itemDraft.quantity);
    if (isNaN(qty) || qty <= 0) {
      showNotice('Quantity must be greater than 0.', 'warning');
      return;
    }
    const unitPrice = Number(itemDraft.unitPrice);
    if (isNaN(unitPrice) || unitPrice < 0) {
      showNotice('Purchase price cannot be negative.', 'warning');
      return;
    }
    const disc = Math.max(0, Math.min(100, Number(itemDraft.discount) || 0));
    const lineValue = Math.round(qty * unitPrice * (1 - disc / 100) * 100) / 100;

    setLineItems((prev) => [
      ...prev,
      {
        code: itemDraft.code.trim(),
        itemCode: itemDraft.code.trim(),
        description: itemDraft.description.trim(),
        unitPrice,
        sellingPrice: Number(itemDraft.sellingPrice) || 0,
        quantity: qty,
        discount: disc,
        value: lineValue,
        closingStock: Number(itemDraft.closingStock) || 0,
        locationCode: itemDraft.locationCode || 'Main Store',
        lastGrn: itemDraft.lastGrn || '',
        lastGrnDate: itemDraft.lastGrnDate || '',
      },
    ]);

    setItemDraft({
      code: '',
      description: '',
      unitPrice: '',
      sellingPrice: '',
      quantity: '1',
      discount: '0',
      value: '0.00',
      closingStock: '',
      locationCode: 'Main Store',
      lastGrn: '',
      lastGrnDate: '',
    });
  };

  const handleFileUpload = (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    files.forEach((file) => {
      const ext = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : '';
      if (!ALLOWED_EXTS.has(ext)) {
        showNotice(`Unsupported file '${file.name}'. Allowed: PDF, JPG, JPEG, PNG, XLS, XLSX.`, 'error');
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        showNotice(`File '${file.name}' exceeds 5 MB limit.`, 'error');
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        setAttachments((prev) => [
          ...prev,
          {
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            fileExt: ext,
            size: file.size,
            dataBase64: reader.result,
            uploadedBy: currentUser?.username || 'User',
          },
        ]);
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  };

  const handleNewForm = () => {
    setEditingId(null);
    setEditingStatus('Draft');
    setCorrectionBanner('');
    setHeader({
      approvalNumber: '',
      date: todayStr,
      supplierCode: '',
      supplierName: '',
      supplierInvoiceNo: '',
      paidBy: 'Cash',
      payDate: '',
      remark: '',
    });
    setLineItems([]);
    setAttachments([]);
    fetchNextNumber();
  };

  const handleSaveOrSubmit = async (submitForApproval) => {
    if (!header.supplierCode.trim()) {
      showNotice('Please select a Supplier.', 'error');
      return;
    }
    if (lineItems.length === 0) {
      showNotice('Please add at least one item.', 'error');
      return;
    }

    if (submitForApproval) {
      const ok = await confirm({
        title: 'Submit GRN for Approval',
        message: `Submit ${header.approvalNumber || 'this GRN'} to Main Admin for approval?\nStock will NOT change until Main Admin approves.`,
        icon: 'question',
        defaultFocus: 'yes',
      });
      if (!ok) return;
    }

    try {
      setLoading(true);
      const payload = {
        supplierCode: header.supplierCode,
        supplierInvoiceNo: header.supplierInvoiceNo,
        paidBy: header.paidBy,
        date: header.date,
        payDate: header.payDate || null,
        remark: header.remark,
        lineItems,
        attachments,
        submitForApproval,
      };

      const res = editingId
        ? await api.put(`/grn-approvals/${editingId}`, payload)
        : await api.post('/grn-approvals', payload);

      if (res.data?.success) {
        showNotice(res.data.message, 'success');
        window.dispatchEvent(new CustomEvent('sofast:grn-approvals-updated'));
        await fetchApprovals();
        if (submitForApproval) {
          handleNewForm();
        } else if (res.data.data?._id) {
          setEditingId(res.data.data._id);
          setEditingStatus(res.data.data.status);
        }
      }
    } catch (err) {
      showNotice(err.response?.data?.message || 'Failed to save A-GRN', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleCancelDraft = async () => {
    if (!editingId) {
      handleNewForm();
      return;
    }
    const ok = await confirm({
      title: 'Cancel Draft',
      message: `Cancel ${header.approvalNumber}?`,
      icon: 'warning',
      defaultFocus: 'no',
    });
    if (!ok) return;

    try {
      setLoading(true);
      const res = await api.delete(`/grn-approvals/${editingId}`);
      if (res.data?.success) {
        showNotice(res.data.message, 'info');
        handleNewForm();
        fetchApprovals();
      }
    } catch (err) {
      showNotice(err.response?.data?.message || 'Failed to cancel draft', 'error');
    } finally {
      setLoading(false);
    }
  };

  const loadForEdit = async (row) => {
    try {
      setLoading(true);
      const res = await api.get(`/grn-approvals/${row._id}`);
      const d = res.data?.data;
      if (!d) return;
      setEditingId(d._id);
      setEditingStatus(d.status);
      setCorrectionBanner(
        d.status === 'Returned for Correction'
          ? `Returned for Correction: ${d.correctionComments}`
          : d.status === 'Rejected'
          ? `Rejected: ${d.rejectionReason}`
          : ''
      );
      setHeader({
        approvalNumber: d.approvalNumber,
        date: fmtDate(d.date),
        supplierCode: d.supplierCode,
        supplierName: d.supplierName,
        supplierInvoiceNo: d.supplierInvoiceNo || '',
        paidBy: d.paidBy || 'Cash',
        payDate: d.payDate ? fmtDate(d.payDate) : '',
        remark: d.remark || '',
      });
      setLineItems(d.lineItems || []);
      setAttachments(d.attachments || []);
      setActiveTab('form');
    } catch {
      showNotice('Failed to load A-GRN details', 'error');
    } finally {
      setLoading(false);
    }
  };

  const openReviewModal = async (row) => {
    setReviewModal({ isOpen: true, doc: row, loading: true });
    setAdminActionReason('');
    try {
      const res = await api.get(`/grn-approvals/${row._id}`);
      setReviewModal({ isOpen: true, doc: res.data?.data || row, loading: false });
    } catch {
      setReviewModal((p) => ({ ...p, loading: false }));
    }
  };

  const handlePreviewOrDownloadAttachment = (att) => {
    if (!att.dataBase64) return;
    const win = window.open();
    if (win) {
      if (att.mimeType?.startsWith('image/') || att.mimeType === 'application/pdf') {
        win.document.write(
          `<title>${att.fileName}</title><iframe src="${att.dataBase64}" style="width:100%;height:100%;border:0;"></iframe>`
        );
      } else {
        const a = document.createElement('a');
        a.href = att.dataBase64;
        a.download = att.fileName;
        a.click();
        win.close();
      }
    }
  };

  const handleAdminApprove = async (doc) => {
    const ok = await confirm({
      title: 'Approve GRN',
      message: `Approve ${doc.approvalNumber}?\nThis will create an Official GRN, update stock once, and add it to supplier payables.`,
      icon: 'question',
      defaultFocus: 'yes',
    });
    if (!ok) return;

    try {
      setLoading(true);
      const res = await api.post(`/grn-approvals/${doc._id}/approve`);
      if (res.data?.success) {
        showNotice(res.data.message, 'success');
        setReviewModal({ isOpen: false, doc: null, loading: false });
        window.dispatchEvent(new CustomEvent('sofast:grn-approvals-updated'));
        fetchApprovals();
      }
    } catch (err) {
      showNotice(err.response?.data?.message || 'Approval failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminReject = async (doc) => {
    if (!adminActionReason.trim()) {
      showNotice('Please enter a Rejection Reason before rejecting.', 'error');
      return;
    }
    try {
      setLoading(true);
      const res = await api.post(`/grn-approvals/${doc._id}/reject`, {
        rejectionReason: adminActionReason.trim(),
      });
      if (res.data?.success) {
        showNotice(res.data.message, 'warning');
        setReviewModal({ isOpen: false, doc: null, loading: false });
        window.dispatchEvent(new CustomEvent('sofast:grn-approvals-updated'));
        fetchApprovals();
      }
    } catch (err) {
      showNotice(err.response?.data?.message || 'Rejection failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminReturnCorrection = async (doc) => {
    if (!adminActionReason.trim()) {
      showNotice('Please enter Correction Comments before returning.', 'error');
      return;
    }
    try {
      setLoading(true);
      const res = await api.post(`/grn-approvals/${doc._id}/return-correction`, {
        correctionComments: adminActionReason.trim(),
      });
      if (res.data?.success) {
        showNotice(res.data.message, 'info');
        setReviewModal({ isOpen: false, doc: null, loading: false });
        window.dispatchEvent(new CustomEvent('sofast:grn-approvals-updated'));
        fetchApprovals();
      }
    } catch (err) {
      showNotice(err.response?.data?.message || 'Return for correction failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  const grandTotalQty = lineItems.reduce((s, l) => s + Number(l.quantity || 0), 0);
  const grandTotalAmt = lineItems.reduce((s, l) => s + Number(l.value || 0), 0);
  const isEditable = !editingId || ['Draft', 'Returned for Correction'].includes(editingStatus);

  return (
    <div className="agrn-page">
      <ClassicNavbar activeMenu="approvement" />

      <div className="agrn-shell">
        <div className="agrn-titlebar">
          <h1>APPROVEMENT — GRN APPROVAL (A-GRN)</h1>
          <div className="agrn-tabs">
            <button
              type="button"
              className={`agrn-tab-btn ${activeTab === 'form' ? 'active' : ''}`}
              onClick={() => setActiveTab('form')}
            >
              Create / Edit A-GRN
            </button>
            <button
              type="button"
              className={`agrn-tab-btn ${activeTab === 'queue' ? 'active' : ''}`}
              onClick={() => setActiveTab('queue')}
            >
              {isAdmin ? 'Admin Approval Queue' : 'My Submissions'} ({approvalsList.length})
            </button>
          </div>
        </div>

        {notification && (
          <div className={`agrn-banner ${notification.type}`}>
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

        {activeTab === 'form' && (
          <>
            {correctionBanner && (
              <div className="agrn-banner warning">
                <span>{correctionBanner}</span>
              </div>
            )}

            {/* GRN Header */}
            <div className="agrn-card">
              <div className="agrn-card-title">
                <span>A-GRN Header</span>
                <span className={`agrn-status-badge ${statusClass(editingStatus)}`}>{editingStatus}</span>
              </div>
              <div className="agrn-header-grid">
                <div className="agrn-field">
                  <label>A-GRN Number</label>
                  <input type="text" className="agrn-input" value={header.approvalNumber} readOnly />
                </div>
                <div className="agrn-field">
                  <label>GRN Date</label>
                  <input
                    type="date"
                    className="agrn-input"
                    value={header.date}
                    disabled={!isEditable}
                    onChange={(e) => setHeader((p) => ({ ...p, date: e.target.value }))}
                  />
                </div>
                <div className="agrn-field">
                  <label>Supplier</label>
                  <select
                    className="agrn-select"
                    value={header.supplierCode}
                    disabled={!isEditable}
                    onChange={(e) => {
                      const code = e.target.value;
                      const sup = suppliersList.find((s) => s.code === code);
                      setHeader((p) => ({
                        ...p,
                        supplierCode: code,
                        supplierName: sup?.name || '',
                      }));
                    }}
                  >
                    <option value="">-- Select Supplier --</option>
                    {suppliersList.map((s) => (
                      <option key={s._id || s.code} value={s.code}>
                        {s.code} - {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="agrn-field">
                  <label>Supplier Inv No</label>
                  <input
                    type="text"
                    className="agrn-input"
                    placeholder="Invoice No."
                    value={header.supplierInvoiceNo}
                    disabled={!isEditable}
                    onChange={(e) => setHeader((p) => ({ ...p, supplierInvoiceNo: e.target.value }))}
                  />
                </div>
                <div className="agrn-field">
                  <label>Payment Method</label>
                  <select
                    className="agrn-select"
                    value={header.paidBy}
                    disabled={!isEditable}
                    onChange={(e) => setHeader((p) => ({ ...p, paidBy: e.target.value }))}
                  >
                    <option value="Cash">Cash</option>
                    <option value="Card">Card</option>
                    <option value="Credit">Credit</option>
                    <option value="Online Transfer">Online Transfer</option>
                  </select>
                </div>
                <div className="agrn-field">
                  <label>Due Date</label>
                  <input
                    type="date"
                    className="agrn-input"
                    value={header.payDate}
                    disabled={!isEditable}
                    onChange={(e) => setHeader((p) => ({ ...p, payDate: e.target.value }))}
                    title="Supplier Payment Due Date"
                  />
                </div>
                <div className="agrn-field" style={{ gridColumn: 'span 2' }}>
                  <label>Remarks</label>
                  <input
                    type="text"
                    className="agrn-input"
                    placeholder="Remarks..."
                    value={header.remark}
                    disabled={!isEditable}
                    onChange={(e) => setHeader((p) => ({ ...p, remark: e.target.value }))}
                  />
                </div>
              </div>
            </div>

            {/* Item Entry */}
            {isEditable && (
              <div className="agrn-card">
                <div className="agrn-card-title">
                  <span>Add GRN Items</span>
                </div>
                <div className="agrn-entry-grid">
                  <div className="agrn-entry-col">
                    <span>Item Code</span>
                    <input
                      type="text"
                      list="agrn-items-list"
                      className="agrn-input"
                      placeholder="Code..."
                      value={itemDraft.code}
                      onChange={(e) => handleSelectItemCode(e.target.value)}
                    />
                    <datalist id="agrn-items-list">
                      {itemsList.map((it) => (
                        <option key={it._id || it.code} value={it.code}>
                          {it.description}
                        </option>
                      ))}
                    </datalist>
                  </div>
                  <div className="agrn-entry-col">
                    <span>Description</span>
                    <input type="text" className="agrn-input" value={itemDraft.description} readOnly />
                  </div>
                  <div className="agrn-entry-col">
                    <span>Purchase Price</span>
                    <input
                      type="number"
                      step="0.01"
                      className="agrn-input"
                      value={itemDraft.unitPrice}
                      onChange={(e) =>
                        setItemDraft((p) => ({
                          ...p,
                          unitPrice: e.target.value,
                          value: recalcDraftValue(e.target.value, p.quantity, p.discount),
                        }))
                      }
                    />
                  </div>
                  <div className="agrn-entry-col">
                    <span>Selling Price</span>
                    <input type="number" className="agrn-input" value={itemDraft.sellingPrice} readOnly />
                  </div>
                  <div className="agrn-entry-col">
                    <span>Qty</span>
                    <input
                      type="number"
                      step="0.01"
                      className="agrn-input"
                      value={itemDraft.quantity}
                      onChange={(e) =>
                        setItemDraft((p) => ({
                          ...p,
                          quantity: e.target.value,
                          value: recalcDraftValue(p.unitPrice, e.target.value, p.discount),
                        }))
                      }
                    />
                  </div>
                  <div className="agrn-entry-col">
                    <span>Disc %</span>
                    <input
                      type="number"
                      step="0.01"
                      className="agrn-input"
                      value={itemDraft.discount}
                      onChange={(e) =>
                        setItemDraft((p) => ({
                          ...p,
                          discount: e.target.value,
                          value: recalcDraftValue(p.unitPrice, p.quantity, e.target.value),
                        }))
                      }
                    />
                  </div>
                  <div className="agrn-entry-col">
                    <span>Value</span>
                    <input type="text" className="agrn-input" value={itemDraft.value} readOnly />
                  </div>
                  <div className="agrn-entry-col">
                    <span>Closing Stock</span>
                    <input type="text" className="agrn-input" value={itemDraft.closingStock} readOnly />
                  </div>
                  <div className="agrn-entry-col">
                    <span>Location</span>
                    <input
                      type="text"
                      className="agrn-input"
                      value={itemDraft.locationCode}
                      onChange={(e) => setItemDraft((p) => ({ ...p, locationCode: e.target.value }))}
                    />
                  </div>
                  <div className="agrn-entry-col">
                    <span>Last GRN</span>
                    <input type="text" className="agrn-input" value={itemDraft.lastGrn} readOnly />
                  </div>
                  <div className="agrn-entry-col">
                    <span>Last GRN Date</span>
                    <input type="text" className="agrn-input" value={itemDraft.lastGrnDate} readOnly />
                  </div>
                  <button type="button" className="agrn-btn agrn-btn-primary" onClick={handleAddLineItem}>
                    + Add Item
                  </button>
                </div>
              </div>
            )}

            {/* Items Table */}
            <div className="agrn-card">
              <div className="agrn-card-title">
                <span>GRN Approval Line Items ({lineItems.length})</span>
                <span>
                  Total Qty: {grandTotalQty} | Total Amount: Rs. {fmtMoney(grandTotalAmt)}
                </span>
              </div>
              <div className="agrn-table-wrap">
                <table className="agrn-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Item Code</th>
                      <th>Description</th>
                      <th className="num">Purchase Price</th>
                      <th className="num">Selling Price</th>
                      <th className="num">Qty</th>
                      <th className="num">Disc %</th>
                      <th className="num">Value</th>
                      <th>Location</th>
                      {isEditable && <th>Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {lineItems.length === 0 ? (
                      <tr>
                        <td colSpan={isEditable ? 10 : 9} style={{ textAlign: 'center', padding: '14px', color: '#555' }}>
                          No items added yet.
                        </td>
                      </tr>
                    ) : (
                      lineItems.map((li, idx) => (
                        <tr key={`${li.code}-${idx}`}>
                          <td>{idx + 1}</td>
                          <td style={{ fontWeight: 700 }}>{li.code}</td>
                          <td>{li.description}</td>
                          <td className="num">{fmtMoney(li.unitPrice)}</td>
                          <td className="num">{fmtMoney(li.sellingPrice)}</td>
                          <td className="num">{li.quantity}</td>
                          <td className="num">{li.discount || 0}%</td>
                          <td className="num" style={{ fontWeight: 700 }}>{fmtMoney(li.value)}</td>
                          <td>{li.locationCode}</td>
                          {isEditable && (
                            <td>
                              <button
                                type="button"
                                className="agrn-btn"
                                style={{ height: '21px', padding: '0 6px', fontSize: '11px' }}
                                onClick={() => setLineItems((prev) => prev.filter((_, i) => i !== idx))}
                              >
                                Remove
                              </button>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Supporting Documents */}
            <div className="agrn-card">
              <div className="agrn-card-title">
                <span>Supporting Documents (PDF, JPG, JPEG, PNG, XLS, XLSX — Max 5MB each)</span>
                <span>{attachments.length} file(s) attached</span>
              </div>
              {isEditable && (
                <div>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.jpg,.jpeg,.png,.xls,.xlsx"
                    onChange={handleFileUpload}
                  />
                </div>
              )}
              <div className="agrn-att-list">
                {attachments.map((att, idx) => (
                  <div key={`${att.fileName}-${idx}`} className="agrn-att-chip">
                    <span>📎 {att.fileName} ({Math.max(1, Math.round((att.size || 0) / 1024))} KB)</span>
                    <button
                      type="button"
                      className="agrn-btn"
                      style={{ height: '20px', padding: '0 6px', fontSize: '11px' }}
                      onClick={() => handlePreviewOrDownloadAttachment(att)}
                    >
                      Preview
                    </button>
                    {isEditable && (
                      <button
                        type="button"
                        className="agrn-btn"
                        style={{ height: '20px', padding: '0 6px', fontSize: '11px', color: '#b91c1c' }}
                        onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Bottom Actions */}
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <button type="button" className="agrn-btn" onClick={handleNewForm}>
                New
              </button>
              {isEditable && (
                <>
                  <button
                    type="button"
                    className="agrn-btn agrn-btn-primary"
                    disabled={loading}
                    onClick={() => handleSaveOrSubmit(false)}
                  >
                    Save Draft
                  </button>
                  <button
                    type="button"
                    className="agrn-btn agrn-btn-success"
                    disabled={loading}
                    onClick={() => handleSaveOrSubmit(true)}
                  >
                    Submit for Approval
                  </button>
                  <button type="button" className="agrn-btn agrn-btn-danger" disabled={loading} onClick={handleCancelDraft}>
                    Cancel
                  </button>
                </>
              )}
            </div>
          </>
        )}

        {activeTab === 'queue' && (
          <>
            {/* Filters */}
            <div className="agrn-card">
              <div className="agrn-card-title">
                <span>{isAdmin ? 'Main Admin — GRN Approval Queue' : 'My Submitted A-GRN Records'}</span>
                <button type="button" className="agrn-btn" style={{ height: '21px' }} onClick={fetchApprovals}>
                  Refresh
                </button>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'flex-end' }}>
                <div className="agrn-entry-col">
                  <span>Status</span>
                  <select className="agrn-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                    <option value="all">All</option>
                    <option value="Pending">Pending</option>
                    <option value="Approved">Approved</option>
                    <option value="Rejected">Rejected</option>
                    <option value="Returned for Correction">Returned for Correction</option>
                    <option value="Draft">Draft</option>
                  </select>
                </div>
                <div className="agrn-entry-col">
                  <span>Supplier</span>
                  <input
                    type="text"
                    className="agrn-input"
                    placeholder="Supplier..."
                    value={supplierFilter}
                    onChange={(e) => setSupplierFilter(e.target.value)}
                  />
                </div>
                <div className="agrn-entry-col">
                  <span>A-GRN Number</span>
                  <input
                    type="text"
                    className="agrn-input"
                    placeholder="A-GRN-..."
                    value={numberFilter}
                    onChange={(e) => setNumberFilter(e.target.value)}
                  />
                </div>
                <div className="agrn-entry-col">
                  <span>From Date</span>
                  <input type="date" className="agrn-input" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
                </div>
                <div className="agrn-entry-col">
                  <span>To Date</span>
                  <input type="date" className="agrn-input" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
                </div>
              </div>
            </div>

            {/* Submissions Table */}
            <div className="agrn-card">
              <div className="agrn-table-wrap" style={{ maxHeight: '420px' }}>
                <table className="agrn-table">
                  <thead>
                    <tr>
                      <th>A-GRN Number</th>
                      <th>GRN Date</th>
                      <th>Supplier Name</th>
                      <th>Supplier Invoice Number</th>
                      <th className="num">Total Items</th>
                      <th className="num">Total Quantity</th>
                      <th className="num">GRN Total Amount</th>
                      <th>Submitted By</th>
                      <th>Submitted Date</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {approvalsList.length === 0 ? (
                      <tr>
                        <td colSpan={11} style={{ textAlign: 'center', padding: '18px', color: '#555' }}>
                          {loading ? 'Loading...' : 'No GRN Approval records found.'}
                        </td>
                      </tr>
                    ) : (
                      approvalsList.map((row) => (
                        <tr key={row._id}>
                          <td style={{ fontWeight: 700, color: '#0b3a75' }}>
                            {row.approvalNumber}
                            {row.officialGrnNumber && (
                              <div style={{ fontSize: '10px', color: '#15803d' }}>
                                → GRN #{row.officialGrnNumber}
                              </div>
                            )}
                          </td>
                          <td>{fmtDate(row.date)}</td>
                          <td>{row.supplierName}</td>
                          <td>{row.supplierInvoiceNo || '-'}</td>
                          <td className="num">{row.totalItems}</td>
                          <td className="num">{row.totalQuantity}</td>
                          <td className="num" style={{ fontWeight: 700 }}>Rs. {fmtMoney(row.grnTotalAmount)}</td>
                          <td>{row.submittedBy}</td>
                          <td>{fmtDate(row.submittedAt || row.createdAt)}</td>
                          <td>
                            <span className={`agrn-status-badge ${statusClass(row.status)}`}>{row.status}</span>
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: '4px' }}>
                              <button
                                type="button"
                                className="agrn-btn agrn-btn-primary"
                                style={{ height: '22px', padding: '0 8px', fontSize: '11px' }}
                                onClick={() => openReviewModal(row)}
                              >
                                View
                              </button>
                              {['Draft', 'Returned for Correction'].includes(row.status) && (
                                <button
                                  type="button"
                                  className="agrn-btn"
                                  style={{ height: '22px', padding: '0 8px', fontSize: '11px' }}
                                  onClick={() => loadForEdit(row)}
                                >
                                  Edit
                                </button>
                              )}
                            </div>
                          </td>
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

      {/* Review Details Modal */}
      {reviewModal.isOpen && reviewModal.doc && (
        <div className="agrn-modal-overlay" onClick={() => setReviewModal({ isOpen: false, doc: null, loading: false })}>
          <div className="agrn-modal" onClick={(e) => e.stopPropagation()}>
            <div className="agrn-titlebar">
              <h1>
                Review {reviewModal.doc.approvalNumber} — {reviewModal.doc.status}
                {reviewModal.doc.officialGrnNumber ? ` (Official GRN #${reviewModal.doc.officialGrnNumber})` : ''}
              </h1>
              <button
                type="button"
                className="agrn-btn"
                style={{ height: '22px', padding: '0 8px' }}
                onClick={() => setReviewModal({ isOpen: false, doc: null, loading: false })}
              >
                ✕
              </button>
            </div>
            <div className="agrn-modal-body">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px 12px', background: '#fff', padding: '8px', border: '1px solid #9e9e9e' }}>
                <div><strong>A-GRN Number:</strong> {reviewModal.doc.approvalNumber}</div>
                <div><strong>GRN Date:</strong> {fmtDate(reviewModal.doc.date)}</div>
                <div><strong>Status:</strong> {reviewModal.doc.status}</div>
                <div><strong>Supplier:</strong> {reviewModal.doc.supplierCode} - {reviewModal.doc.supplierName}</div>
                <div><strong>Supplier Invoice No:</strong> {reviewModal.doc.supplierInvoiceNo || '-'}</div>
                <div><strong>Payment Method:</strong> {reviewModal.doc.paidBy}</div>
                <div><strong>Due Date:</strong> {fmtDate(reviewModal.doc.payDate)}</div>
                <div><strong>Submitted By:</strong> {reviewModal.doc.submittedBy}</div>
                <div><strong>Submitted Date:</strong> {fmtDate(reviewModal.doc.submittedAt || reviewModal.doc.createdAt)}</div>
                <div style={{ gridColumn: 'span 3' }}><strong>Remarks:</strong> {reviewModal.doc.remark || '-'}</div>
              </div>

              <div className="agrn-table-wrap" style={{ maxHeight: '200px' }}>
                <table className="agrn-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Item Code</th>
                      <th>Description</th>
                      <th className="num">Purchase Price</th>
                      <th className="num">Selling Price</th>
                      <th className="num">Qty</th>
                      <th className="num">Disc %</th>
                      <th className="num">Value</th>
                      <th>Location</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(reviewModal.doc.lineItems || []).map((li, i) => (
                      <tr key={i}>
                        <td>{i + 1}</td>
                        <td style={{ fontWeight: 700 }}>{li.code}</td>
                        <td>{li.description}</td>
                        <td className="num">{fmtMoney(li.unitPrice)}</td>
                        <td className="num">{fmtMoney(li.sellingPrice)}</td>
                        <td className="num">{li.quantity}</td>
                        <td className="num">{li.discount || 0}%</td>
                        <td className="num" style={{ fontWeight: 700 }}>{fmtMoney(li.value)}</td>
                        <td>{li.locationCode}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div style={{ fontWeight: 700, textAlign: 'right', fontSize: '13px' }}>
                GRN Total Amount: Rs. {fmtMoney(reviewModal.doc.grnTotalAmount)}
              </div>

              <div style={{ background: '#fff', padding: '8px', border: '1px solid #9e9e9e' }}>
                <strong>Supporting Documents ({(reviewModal.doc.attachments || []).length}):</strong>
                <div className="agrn-att-list">
                  {(reviewModal.doc.attachments || []).length === 0 ? (
                    <span style={{ color: '#64748b' }}>No documents attached.</span>
                  ) : (
                    reviewModal.doc.attachments.map((att, i) => (
                      <div key={i} className="agrn-att-chip">
                        <span>📎 {att.fileName}</span>
                        <button
                          type="button"
                          className="agrn-btn agrn-btn-primary"
                          style={{ height: '20px', padding: '0 8px', fontSize: '11px' }}
                          onClick={() => handlePreviewOrDownloadAttachment(att)}
                        >
                          View / Download
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {isAdmin && reviewModal.doc.status === 'Pending' && (
                <div style={{ background: '#f8fafc', padding: '8px', border: '1px solid #9e9e9e', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <label style={{ fontWeight: 700 }}>Admin Comments / Rejection Reason (required for Reject or Return):</label>
                  <input
                    type="text"
                    className="agrn-input"
                    placeholder="Enter rejection reason or correction comments..."
                    value={adminActionReason}
                    onChange={(e) => setAdminActionReason(e.target.value)}
                  />
                  <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="agrn-btn agrn-btn-success"
                      disabled={loading}
                      onClick={() => handleAdminApprove(reviewModal.doc)}
                    >
                      Approve &amp; Create Official GRN
                    </button>
                    <button
                      type="button"
                      className="agrn-btn agrn-btn-warn"
                      disabled={loading}
                      onClick={() => handleAdminReturnCorrection(reviewModal.doc)}
                    >
                      Return for Correction
                    </button>
                    <button
                      type="button"
                      className="agrn-btn agrn-btn-danger"
                      disabled={loading}
                      onClick={() => handleAdminReject(reviewModal.doc)}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default GrnApproval;
