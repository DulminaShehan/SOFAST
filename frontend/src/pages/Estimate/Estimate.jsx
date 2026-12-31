import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import { useConfirm } from '../../context/ConfirmContext';
import api from '../../services/api';
import './Estimate.css';
import { withDailySalesNames } from '../../utils/dailySales';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const fmtMoney = (n) =>
  Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Estimate() {
  const navigate = useNavigate();
  const { confirm } = useConfirm();

  const [activeTab, setActiveTab] = useState('entry'); // 'entry' | 'history'
  const [notification, setNotification] = useState(null);
  const showNotification = (type, message) => {
    setNotification({ type, message });
    setTimeout(() => {
      setNotification((prev) => (prev?.message === message ? null : prev));
    }, 5000);
  };

  // Master Data
  const [customersList, setCustomersList] = useState([]);
  const [itemsList, setItemsList] = useState([]);

  // Header State
  const [estimateId, setEstimateId] = useState(null);
  const [estimateNumber, setEstimateNumber] = useState('');
  const [estimateDate, setEstimateDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [selectedCustomerId, setSelectedCustomerId] = useState(null);
  const [customerCode, setCustomerCode] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerTelephone, setCustomerTelephone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [insuranceCompany, setInsuranceCompany] = useState('');
  const [remarks, setRemarks] = useState('');
  const [isSavedRecord, setIsSavedRecord] = useState(false);

  // Customer dropdown
  const [custDropdownOpen, setCustDropdownOpen] = useState(false);
  const custRef = useRef(null);

  // Item Entry State
  const [entryItem, setEntryItem] = useState({
    itemId: null,
    code: '',
    description: '',
    quantity: '1',
    masterSellingPrice: 0,
    sellingPrice: '',
    useSellingPrice: true,
    discountPercentage: '0',
  });
  const [editingRowIdx, setEditingRowIdx] = useState(-1);

  // Item Autocomplete & Modal
  const [itemSuggestionsOpen, setItemSuggestionsOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(0);
  const itemAutoRef = useRef(null);
  const codeInputRef = useRef(null);
  const qtyInputRef = useRef(null);
  const [showItemModal, setShowItemModal] = useState(false);
  const [itemModalSearch, setItemModalSearch] = useState('');

  // Line Items Table
  const [lineItems, setLineItems] = useState([]);
  const [withDiscount, setWithDiscount] = useState(true);
  const [saving, setSaving] = useState(false);

  // History State
  const [historyList, setHistoryList] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [histEstNo, setHistEstNo] = useState('');
  const [histCust, setHistCust] = useState('');
  const [histVeh, setHistVeh] = useState('');
  const [histIns, setHistIns] = useState('');
  const [histStartDate, setHistStartDate] = useState('');
  const [histEndDate, setHistEndDate] = useState('');

  useEffect(() => {
    loadInitialData();
  }, []);

  useEffect(() => {
    if (activeTab === 'history') {
      fetchEstimates();
    }
  }, [activeTab]);

  useEffect(() => {
    const handleOutside = (e) => {
      if (custRef.current && !custRef.current.contains(e.target)) {
        setCustDropdownOpen(false);
      }
      if (itemAutoRef.current && !itemAutoRef.current.contains(e.target)) {
        setItemSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const loadInitialData = async () => {
    await Promise.all([fetchNextEstimateNumber(), fetchCustomers(), fetchItems()]);
  };

  const fetchNextEstimateNumber = async () => {
    try {
      const res = await api.get('/estimates/next-number');
      if (res.data?.success && res.data?.data?.estimateNumber) {
        setEstimateNumber(res.data.data.estimateNumber);
      }
    } catch {
      setEstimateNumber('EST-0001');
    }
  };

  const fetchCustomers = async () => {
    try {
      const res = await api.get('/customers');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setCustomersList(withDailySalesNames(res.data.data));
      }
    } catch {
      // ignore
    }
  };

  const fetchItems = async () => {
    try {
      const res = await api.get('/items?limit=10000');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setItemsList(res.data.data);
      }
    } catch {
      // ignore
    }
  };

  const fetchEstimates = async () => {
    setHistoryLoading(true);
    try {
      const params = new URLSearchParams();
      if (histEstNo.trim()) params.append('estimateNumber', histEstNo.trim());
      if (histCust.trim()) params.append('customerName', histCust.trim());
      if (histVeh.trim()) params.append('vehicleNumber', histVeh.trim());
      if (histIns.trim()) params.append('insuranceCompany', histIns.trim());
      if (histStartDate) params.append('startDate', histStartDate);
      if (histEndDate) params.append('endDate', histEndDate);
      const res = await api.get(`/estimates?${params.toString()}`);
      if (res.data?.success && Array.isArray(res.data.data)) {
        setHistoryList(res.data.data);
      }
    } catch {
      setHistoryList([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const filteredCustomers = useMemo(() => {
    const q = customerName.trim().toLowerCase();
    if (!q) return customersList.slice(0, 25);
    return customersList
      .filter(
        (c) =>
          String(c.name || '').toLowerCase().includes(q) ||
          String(c.code || c.customerCode || '').toLowerCase().includes(q) ||
          String(c.telephone || c.telephone1 || '').toLowerCase().includes(q)
      )
      .slice(0, 25);
  }, [customerName, customersList]);

  const handleSelectCustomer = (cust) => {
    setSelectedCustomerId(cust._id || null);
    setCustomerCode(cust.code || cust.customerCode || '');
    setCustomerName(cust.name || '');
    setCustomerTelephone(cust.telephone || cust.telephone1 || '');
    setCustomerAddress(cust.address || '');
    setCustDropdownOpen(false);
  };

  const itemSuggestions = useMemo(() => {
    const q = entryItem.code.trim().toLowerCase();
    if (!q) return itemsList.slice(0, 25);
    return itemsList
      .filter(
        (it) =>
          String(it.code || '').toLowerCase().includes(q) ||
          String(it.description || '').toLowerCase().includes(q) ||
          String(it.barcode || it.barCode || '').toLowerCase().includes(q)
      )
      .slice(0, 25);
  }, [entryItem.code, itemsList]);

  const selectItem = (item) => {
    if (!item) return;
    const sp = round2(Number(item.sellingPrice ?? item.finalSellingPrice ?? 0));
    const disc = round2(Number(item.discountPercentage || 0));
    setEntryItem({
      itemId: item._id || item.id || null,
      code: item.code || '',
      description: item.description || '',
      quantity: '1',
      masterSellingPrice: sp,
      sellingPrice: String(sp),
      useSellingPrice: true,
      discountPercentage: String(disc),
    });
    setItemSuggestionsOpen(false);
    setTimeout(() => qtyInputRef.current?.focus(), 40);
  };

  const handleCodeLookup = async (rawCode) => {
    const q = String(rawCode || '').trim();
    if (!q) return;
    const ql = q.toLowerCase();
    const local = itemsList.find(
      (it) =>
        String(it.code || '').trim().toLowerCase() === ql ||
        String(it.barcode || it.barCode || '').trim().toLowerCase() === ql
    );
    if (local) {
      selectItem(local);
      return;
    }
    try {
      const res = await api.get(`/items/check/${encodeURIComponent(q)}`);
      if (res.data?.exists && res.data?.data) {
        selectItem(res.data.data);
        return;
      }
    } catch {
      // ignore
    }
    showNotification('error', `Item '${q}' not found in Item Master.`);
  };

  const handleCodeKeyDown = (e) => {
    if (itemSuggestionsOpen && itemSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveSuggestionIdx((p) => Math.min(p + 1, itemSuggestions.length - 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveSuggestionIdx((p) => Math.max(p - 1, 0));
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const exact = itemsList.find(
          (it) =>
            String(it.code || '').trim().toLowerCase() === entryItem.code.trim().toLowerCase() ||
            String(it.barcode || it.barCode || '').trim().toLowerCase() === entryItem.code.trim().toLowerCase()
        );
        const target = exact || itemSuggestions[activeSuggestionIdx] || itemSuggestions[0];
        if (target) selectItem(target);
        return;
      }
      if (e.key === 'Escape') {
        setItemSuggestionsOpen(false);
        return;
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      handleCodeLookup(entryItem.code);
    }
  };

  // Live line entry calculations
  const entryCalc = useMemo(() => {
    const qty = Math.max(0, Number(entryItem.quantity || 0));
    const unitSp = Math.max(0, round2(Number(entryItem.sellingPrice || 0)));
    const discPct = Math.min(100, Math.max(0, round2(Number(entryItem.discountPercentage || 0))));
    const discAmt = round2((unitSp * discPct) / 100);
    const finalUnit = Math.max(0, round2(unitSp - discAmt));
    const totalVal = round2(finalUnit * qty);
    return { qty, unitSp, discPct, discAmt, finalUnit, totalVal };
  }, [entryItem]);

  const clearEntry = () => {
    setEntryItem({
      itemId: null,
      code: '',
      description: '',
      quantity: '1',
      masterSellingPrice: 0,
      sellingPrice: '',
      useSellingPrice: true,
      discountPercentage: '0',
    });
    setEditingRowIdx(-1);
    setItemSuggestionsOpen(false);
    setTimeout(() => codeInputRef.current?.focus(), 30);
  };

  const handleAddItem = () => {
    if (!entryItem.code.trim() || !entryItem.description.trim()) {
      showNotification('error', 'Please select a valid Item from Item Master.');
      codeInputRef.current?.focus();
      return;
    }
    if (!entryCalc.qty || entryCalc.qty <= 0) {
      showNotification('error', 'Please enter a Quantity greater than 0.');
      qtyInputRef.current?.focus();
      return;
    }

    const newLine = {
      itemId: entryItem.itemId,
      code: entryItem.code.trim(),
      description: entryItem.description.trim(),
      quantity: round2(entryCalc.qty),
      sellingPrice: entryCalc.unitSp,
      useSellingPrice: entryItem.useSellingPrice,
      discountPercentage: entryCalc.discPct,
      discountAmount: entryCalc.discAmt,
      finalUnitPrice: entryCalc.finalUnit,
      totalValue: entryCalc.totalVal,
    };

    setLineItems((prev) => {
      if (editingRowIdx >= 0) {
        const copy = [...prev];
        copy[editingRowIdx] = newLine;
        return copy;
      }
      return [...prev, newLine];
    });
    clearEntry();
  };

  const handleEditLine = (idx) => {
    const li = lineItems[idx];
    if (!li) return;
    const master = itemsList.find((it) => it.code === li.code);
    const masterSp = master
      ? round2(Number(master.sellingPrice ?? master.finalSellingPrice ?? li.sellingPrice))
      : li.sellingPrice;

    setEditingRowIdx(idx);
    setEntryItem({
      itemId: li.itemId,
      code: li.code,
      description: li.description,
      quantity: String(li.quantity),
      masterSellingPrice: masterSp,
      sellingPrice: String(li.sellingPrice),
      useSellingPrice: li.useSellingPrice !== false,
      discountPercentage: String(li.discountPercentage || 0),
    });
    setTimeout(() => qtyInputRef.current?.focus(), 40);
  };

  const handleDeleteLine = (idx) => {
    setLineItems((prev) => prev.filter((_, i) => i !== idx));
    if (editingRowIdx === idx) clearEntry();
  };

  const summaryTotals = useMemo(() => {
    return lineItems.reduce(
      (acc, li) => {
        const lineGross = round2(Number(li.sellingPrice || 0) * Number(li.quantity || 0));
        acc.subtotal = round2(acc.subtotal + lineGross);
        if (withDiscount) {
          acc.totalDiscount = round2(acc.totalDiscount + round2(Number(li.discountAmount || 0) * Number(li.quantity || 0)));
          acc.grandTotal = round2(acc.grandTotal + Number(li.totalValue || 0));
        } else {
          acc.grandTotal = round2(acc.grandTotal + lineGross);
        }
        return acc;
      },
      { subtotal: 0, totalDiscount: 0, grandTotal: 0 }
    );
  }, [lineItems, withDiscount]);

  const handleNewEstimate = () => {
    setEstimateId(null);
    setIsSavedRecord(false);
    setEstimateDate(new Date().toLocaleDateString('en-CA'));
    setSelectedCustomerId(null);
    setCustomerCode('');
    setCustomerName('');
    setCustomerTelephone('');
    setCustomerAddress('');
    setVehicleNumber('');
    setInsuranceCompany('');
    setRemarks('');
    setLineItems([]);
    setWithDiscount(true);
    clearEntry();
    fetchNextEstimateNumber();
    setNotification(null);
  };

  const handleSaveOrUpdate = async (isUpdate = false) => {
    if (!customerName.trim()) {
      showNotification('error', 'Customer Name is required.');
      return;
    }
    if (lineItems.length === 0) {
      showNotification('error', 'Please add at least one item to the Estimate.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        estimateNumber,
        date: estimateDate,
        customerId: selectedCustomerId,
        customerCode,
        customerName: customerName.trim(),
        customerTelephone,
        customerAddress,
        vehicleNumber,
        insuranceCompany,
        remarks,
        lineItems,
        withDiscount,
      };

      const res =
        isUpdate && estimateId
          ? await api.put(`/estimates/${estimateId}`, payload)
          : await api.post('/estimates', payload);

      if (res.data?.success && res.data?.data) {
        const saved = res.data.data;
        setEstimateId(saved._id);
        setEstimateNumber(saved.estimateNumber);
        setLineItems(saved.lineItems || []);
        setIsSavedRecord(true);
        showNotification('success', res.data.message || 'Estimate saved!');
      }
    } catch (err) {
      showNotification('error', err.response?.data?.message || 'Failed to save Estimate');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEstimate = async (targetId = estimateId, targetNo = estimateNumber) => {
    if (!targetId) return;
    const ok = await confirm({
      title: 'Delete Estimate',
      message: `Are you sure you want to delete Estimate ${targetNo}?`,
      icon: 'warning',
    });
    if (!ok) return;

    try {
      const res = await api.delete(`/estimates/${targetId}`);
      if (res.data?.success) {
        showNotification('success', res.data.message || 'Estimate deleted');
        if (targetId === estimateId) handleNewEstimate();
        if (activeTab === 'history') fetchEstimates();
      }
    } catch (err) {
      showNotification('error', err.response?.data?.message || 'Failed to delete Estimate');
    }
  };

  const handlePrintEstimate = () => {
    const pageStyleId = 'sofast-estimate-print-page-style';
    let styleTag = document.getElementById(pageStyleId);
    if (!styleTag) {
      styleTag = document.createElement('style');
      styleTag.id = pageStyleId;
      document.head.appendChild(styleTag);
    }
    // Margin 0 leaves Chrome no room for its own header/footer (date, title, URL, page no.);
    // the 12mm white border is padding on the printed estimate instead (see Estimate.css)
    styleTag.innerHTML = `@page { size: A4 portrait; margin: 0; }`;
    document.body.classList.add('print-a4-mode');

    const cleanup = () => {
      document.body.classList.remove('print-a4-mode');
      if (styleTag && styleTag.parentNode) {
        styleTag.parentNode.removeChild(styleTag);
      }
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup, { once: true });

    requestAnimationFrame(() => {
      setTimeout(() => {
        window.print();
      }, 80);
    });
  };

  const loadEstimateRecord = (rec, printAfter = false) => {
    setEstimateId(rec._id);
    setEstimateNumber(rec.estimateNumber);
    setEstimateDate(rec.date || new Date().toLocaleDateString('en-CA'));
    setSelectedCustomerId(rec.customerId || null);
    setCustomerCode(rec.customerCode || '');
    setCustomerName(rec.customerName || '');
    setCustomerTelephone(rec.customerTelephone || '');
    setCustomerAddress(rec.customerAddress || '');
    setVehicleNumber(rec.vehicleNumber || '');
    setInsuranceCompany(rec.insuranceCompany || '');
    setRemarks(rec.remarks || '');
    setLineItems(rec.lineItems || []);
    // Older estimates have no saved choice: they were saved with discount
    setWithDiscount(rec.withDiscount !== false);
    setIsSavedRecord(true);
    setActiveTab('entry');
    clearEntry();
    if (printAfter) {
      setTimeout(() => handlePrintEstimate(), 180);
    }
  };

  const filteredModalItems = useMemo(() => {
    const q = itemModalSearch.trim().toLowerCase();
    if (!q) return itemsList.slice(0, 80);
    return itemsList
      .filter(
        (it) =>
          String(it.code || '').toLowerCase().includes(q) ||
          String(it.description || '').toLowerCase().includes(q) ||
          String(it.barcode || it.barCode || '').toLowerCase().includes(q)
      )
      .slice(0, 80);
  }, [itemsList, itemModalSearch]);

  return (
    <div className="est-window-wrapper">
      <div className="est-titlebar no-print">
        <span className="est-titlebar-text">SOFAST POS — Sales and Service: Estimate</span>
        <button
          type="button"
          className="est-titlebar-close"
          onClick={() => navigate('/management')}
          title="Close"
        >
          &#x2715;
        </button>
      </div>

      <div className="no-print">
        <ClassicNavbar activeMenu="sales-service" />
      </div>

      <div className="est-main no-print">
        <div className="est-tabs">
          <button
            type="button"
            className={`est-tab-btn ${activeTab === 'entry' ? 'active' : ''}`}
            onClick={() => setActiveTab('entry')}
          >
            Estimate Form
          </button>
          <button
            type="button"
            className={`est-tab-btn ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => setActiveTab('history')}
          >
            Estimate History
          </button>
        </div>

        {notification && (
          <div className={`est-notification ${notification.type}`}>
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

        {activeTab === 'entry' ? (
          <>
            {/* Customer & Vehicle Details */}
            <div className="est-card">
              <div className="est-card-title">
                <span>Customer &amp; Vehicle Details</span>
                <span style={{ fontSize: '11px', fontWeight: 400 }}>
                  Quotation only — does not deduct stock or create a Sales Invoice
                </span>
              </div>
              <div className="est-card-body">
                <div className="est-header-grid">
                  <div className="est-field">
                    <label>Estimate Number</label>
                    <input type="text" className="est-input" value={estimateNumber} readOnly />
                  </div>

                  <div className="est-field">
                    <label>Date</label>
                    <input
                      type="date"
                      className="est-input"
                      value={estimateDate}
                      onChange={(e) => setEstimateDate(e.target.value)}
                    />
                  </div>

                  <div className="est-field est-autocomplete-wrap" ref={custRef}>
                    <label>Customer Name (Customer Master)</label>
                    <input
                      type="text"
                      className="est-input"
                      placeholder="Search Customer..."
                      value={customerName}
                      onChange={(e) => {
                        setCustomerName(e.target.value);
                        setSelectedCustomerId(null);
                        setCustDropdownOpen(true);
                      }}
                      onFocus={() => setCustDropdownOpen(true)}
                      autoComplete="off"
                    />
                    {custDropdownOpen && filteredCustomers.length > 0 && (
                      <div className="est-autocomplete-dropdown">
                        <table className="est-autocomplete-table">
                          <thead>
                            <tr>
                              <th>Code</th>
                              <th>Customer Name</th>
                              <th>Telephone</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredCustomers.map((c) => (
                              <tr
                                key={c._id || c.code || c.name}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  handleSelectCustomer(c);
                                }}
                              >
                                <td style={{ fontWeight: 700 }}>{c.code || c.customerCode || '-'}</td>
                                <td>{c.name}</td>
                                <td>{c.telephone || c.telephone1 || '-'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="est-field">
                    <label>Vehicle Number</label>
                    <input
                      type="text"
                      className="est-input"
                      placeholder="e.g. WP CAB-1234"
                      value={vehicleNumber}
                      onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                    />
                  </div>

                  <div className="est-field">
                    <label>Insurance Company Name</label>
                    <input
                      type="text"
                      className="est-input"
                      placeholder="Insurance Company..."
                      value={insuranceCompany}
                      onChange={(e) => setInsuranceCompany(e.target.value)}
                    />
                  </div>

                  <div className="est-field">
                    <label>Remarks (Optional)</label>
                    <input
                      type="text"
                      className="est-input"
                      placeholder="Notes..."
                      value={remarks}
                      onChange={(e) => setRemarks(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Add Items */}
            <div className="est-card">
              <div className="est-card-title">
                <span>Add Spare Parts / Items</span>
                <span style={{ fontSize: '11px', fontWeight: 400 }}>
                  Custom estimate prices never alter Item Master selling prices
                </span>
              </div>
              <div className="est-card-body">
                <div className="est-entry-row-1">
                  <div className="est-field est-autocomplete-wrap" ref={itemAutoRef}>
                    <label>Item Code</label>
                    <div className="est-input-group">
                      <input
                        ref={codeInputRef}
                        type="text"
                        className="est-input"
                        placeholder="Search Item Code..."
                        value={entryItem.code}
                        onChange={(e) => {
                          setEntryItem((p) => ({ ...p, code: e.target.value }));
                          setItemSuggestionsOpen(true);
                          setActiveSuggestionIdx(0);
                        }}
                        onFocus={() => setItemSuggestionsOpen(true)}
                        onClick={() => setItemSuggestionsOpen(true)}
                        onKeyDown={handleCodeKeyDown}
                        autoComplete="off"
                      />
                      <button
                        type="button"
                        className="est-ellipsis-btn"
                        title="Browse Item Master"
                        onClick={() => {
                          setItemModalSearch('');
                          setShowItemModal(true);
                        }}
                      >
                        ...
                      </button>
                    </div>

                    {itemSuggestionsOpen && itemSuggestions.length > 0 && (
                      <div className="est-autocomplete-dropdown">
                        <table className="est-autocomplete-table">
                          <thead>
                            <tr>
                              <th>Code</th>
                              <th>Description</th>
                              <th style={{ textAlign: 'right' }}>Selling Price</th>
                            </tr>
                          </thead>
                          <tbody>
                            {itemSuggestions.map((it, idx) => (
                              <tr
                                key={it._id || it.code}
                                className={idx === activeSuggestionIdx ? 'active' : ''}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  selectItem(it);
                                }}
                              >
                                <td style={{ fontWeight: 700 }}>{it.code}</td>
                                <td>{it.description}</td>
                                <td style={{ textAlign: 'right' }}>{fmtMoney(it.sellingPrice)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="est-field">
                    <label>Description</label>
                    <input type="text" className="est-input" value={entryItem.description} readOnly placeholder="Auto-loaded" />
                  </div>

                  <div className="est-field">
                    <label>Quantity</label>
                    <input
                      ref={qtyInputRef}
                      type="number"
                      step="any"
                      min="0"
                      className="est-input est-input-num"
                      value={entryItem.quantity}
                      onChange={(e) => setEntryItem((p) => ({ ...p, quantity: e.target.value }))}
                    />
                  </div>

                  <div className="est-field">
                    <label>Selling Price</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className="est-input est-input-num"
                      readOnly={entryItem.useSellingPrice}
                      value={entryItem.sellingPrice}
                      onChange={(e) => setEntryItem((p) => ({ ...p, sellingPrice: e.target.value }))}
                    />
                  </div>

                  <div className="est-field" style={{ justifyContent: 'flex-end', height: '100%' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer', height: '27px' }}>
                      <input
                        type="checkbox"
                        checked={entryItem.useSellingPrice}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setEntryItem((p) => ({
                            ...p,
                            useSellingPrice: checked,
                            sellingPrice: checked ? String(p.masterSellingPrice || 0) : p.sellingPrice,
                          }));
                        }}
                      />
                      Use Selling Price
                    </label>
                  </div>
                </div>

                <div className="est-entry-row-2">
                  <div className="est-field">
                    <label>Discount (%)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      className="est-input est-input-num"
                      value={entryItem.discountPercentage}
                      onChange={(e) => setEntryItem((p) => ({ ...p, discountPercentage: e.target.value }))}
                    />
                  </div>

                  <div className="est-field">
                    <label>Discount Amount</label>
                    <input type="text" className="est-input est-input-num" value={fmtMoney(entryCalc.discAmt)} readOnly />
                  </div>

                  <div className="est-field">
                    <label>Final Unit Price</label>
                    <input type="text" className="est-input est-input-num" value={fmtMoney(entryCalc.finalUnit)} readOnly />
                  </div>

                  <div className="est-field">
                    <label>Total Value</label>
                    <input
                      type="text"
                      className="est-input est-input-num"
                      style={{ fontWeight: 700, color: '#065f46' }}
                      value={fmtMoney(entryCalc.totalVal)}
                      readOnly
                    />
                  </div>

                  {/* Same style as "Use Selling Price": ticked = With Discount, unticked = Without Discount */}
                  <div className="est-field" style={{ justifyContent: 'flex-end', height: '100%' }}>
                    <label
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer', height: '27px' }}
                      title="Untick to show, save and print this estimate without discount"
                    >
                      <input
                        type="checkbox"
                        checked={withDiscount}
                        onChange={(e) => setWithDiscount(e.target.checked)}
                      />
                      With Discount
                    </label>
                  </div>

                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button type="button" className="est-btn" onClick={clearEntry}>
                      Clear Item
                    </button>
                    <button type="button" className="est-btn est-btn-success" onClick={handleAddItem}>
                      {editingRowIdx >= 0 ? 'Update Line' : '+ Add Item'}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Item Table */}
            <div className="est-card est-table-card">
              <div className="est-card-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                <span>Estimate Items ({lineItems.length})</span>
              </div>
              <div className="est-table-scroll">
                <table className="est-table">
                  <thead>
                    <tr>
                      <th>Item Code</th>
                      <th>Description</th>
                      <th className="num">Quantity</th>
                      <th className="num">Selling Price</th>
                      {withDiscount && <th className="num">Discount (%)</th>}
                      {withDiscount && <th className="num">Discount Amount</th>}
                      {withDiscount && <th className="num">Final Unit Price</th>}
                      <th className="num">Total Value</th>
                      <th style={{ textAlign: 'center', width: '110px' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lineItems.length === 0 ? (
                      <tr>
                        <td colSpan={withDiscount ? 9 : 6} style={{ textAlign: 'center', padding: '32px', color: '#64748b' }}>
                          No items added yet. Search an Item Code above and click &quot;+ Add Item&quot;.
                        </td>
                      </tr>
                    ) : (
                      lineItems.map((li, idx) => {
                        const rowGross = round2(Number(li.sellingPrice || 0) * Number(li.quantity || 0));
                        const displayTotal = withDiscount ? li.totalValue : rowGross;
                        return (
                          <tr key={`${li.code}-${idx}`}>
                            <td style={{ fontWeight: 700 }}>{li.code}</td>
                            <td>{li.description}</td>
                            <td className="num">{li.quantity}</td>
                            <td className="num">{fmtMoney(li.sellingPrice)}</td>
                            {withDiscount && <td className="num">{Number(li.discountPercentage || 0).toFixed(2)}%</td>}
                            {withDiscount && <td className="num">{fmtMoney(li.discountAmount)}</td>}
                            {withDiscount && <td className="num">{fmtMoney(li.finalUnitPrice)}</td>}
                            <td className="num" style={{ fontWeight: 700 }}>{fmtMoney(displayTotal)}</td>
                            <td style={{ textAlign: 'center' }}>
                              <button type="button" className="est-row-btn" onClick={() => handleEditLine(idx)}>
                                Edit
                              </button>
                              <button type="button" className="est-row-btn del" onClick={() => handleDeleteLine(idx)}>
                                Delete
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Bottom Actions & Totals */}
            <div className="est-bottom-bar">
              <div className="est-actions">
                <button type="button" className="est-btn" onClick={handleNewEstimate}>
                  New Estimate
                </button>
                <button
                  type="button"
                  className="est-btn est-btn-primary"
                  disabled={saving || isSavedRecord}
                  onClick={() => handleSaveOrUpdate(false)}
                >
                  {saving ? 'Saving...' : 'Save Estimate'}
                </button>
                <button
                  type="button"
                  className="est-btn est-btn-primary"
                  disabled={saving || !isSavedRecord}
                  onClick={() => handleSaveOrUpdate(true)}
                >
                  Update Estimate
                </button>
                <button
                  type="button"
                  className="est-btn est-btn-danger"
                  disabled={!isSavedRecord}
                  onClick={() => handleDeleteEstimate()}
                >
                  Delete Estimate
                </button>
                <button
                  type="button"
                  className="est-btn"
                  disabled={lineItems.length === 0}
                  onClick={handlePrintEstimate}
                >
                  Print Estimate
                </button>
                <button type="button" className="est-btn" onClick={handleNewEstimate}>
                  Clear
                </button>
              </div>

              <div className="est-totals">
                <div className="est-total-pill">
                  Subtotal: <strong>Rs. {fmtMoney(summaryTotals.subtotal)}</strong>
                </div>
                {withDiscount && (
                  <div className="est-total-pill">
                    Total Discount: <strong>Rs. {fmtMoney(summaryTotals.totalDiscount)}</strong>
                  </div>
                )}
                <div className="est-total-pill grand">
                  Grand Total: <strong>Rs. {fmtMoney(summaryTotals.grandTotal)}</strong>
                </div>
              </div>
            </div>
          </>
        ) : (
          /* Estimate History Tab */
          <>
            <div className="est-card">
              <div className="est-card-title">
                <span>Estimate Search &amp; History</span>
              </div>
              <div className="est-card-body" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: '8px' }}>
                <div className="est-field" style={{ width: '130px' }}>
                  <label>Estimate No</label>
                  <input type="text" className="est-input" value={histEstNo} onChange={(e) => setHistEstNo(e.target.value)} placeholder="EST-..." />
                </div>
                <div className="est-field" style={{ minWidth: '160px', flex: 1 }}>
                  <label>Customer Name</label>
                  <input type="text" className="est-input" value={histCust} onChange={(e) => setHistCust(e.target.value)} placeholder="Customer..." />
                </div>
                <div className="est-field" style={{ width: '130px' }}>
                  <label>Vehicle Number</label>
                  <input type="text" className="est-input" value={histVeh} onChange={(e) => setHistVeh(e.target.value)} placeholder="Vehicle..." />
                </div>
                <div className="est-field" style={{ minWidth: '150px' }}>
                  <label>Insurance Company</label>
                  <input type="text" className="est-input" value={histIns} onChange={(e) => setHistIns(e.target.value)} placeholder="Insurance..." />
                </div>
                <div className="est-field">
                  <label>From Date</label>
                  <input type="date" className="est-input" value={histStartDate} onChange={(e) => setHistStartDate(e.target.value)} />
                </div>
                <div className="est-field">
                  <label>To Date</label>
                  <input type="date" className="est-input" value={histEndDate} onChange={(e) => setHistEndDate(e.target.value)} />
                </div>
                <button type="button" className="est-btn est-btn-primary" onClick={fetchEstimates}>
                  {historyLoading ? 'Loading...' : 'Search'}
                </button>
              </div>
            </div>

            <div className="est-card est-table-card">
              <div className="est-table-scroll">
                <table className="est-table">
                  <thead>
                    <tr>
                      <th>Estimate Number</th>
                      <th>Date</th>
                      <th>Customer Name</th>
                      <th>Vehicle Number</th>
                      <th>Insurance Company</th>
                      <th className="num">Total Items</th>
                      <th>Discount</th>
                      <th className="num">Grand Total</th>
                      <th>Status</th>
                      <th style={{ textAlign: 'center' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyList.length === 0 ? (
                      <tr>
                        <td colSpan={10} style={{ textAlign: 'center', padding: '32px', color: '#64748b' }}>
                          No saved estimates found.
                        </td>
                      </tr>
                    ) : (
                      historyList.map((h) => (
                        <tr key={h._id || h.estimateNumber}>
                          <td style={{ fontWeight: 700 }}>{h.estimateNumber}</td>
                          <td>{h.date}</td>
                          <td>{h.customerName}</td>
                          <td>{h.vehicleNumber || '-'}</td>
                          <td>{h.insuranceCompany || '-'}</td>
                          <td className="num">{h.totalItems || (h.lineItems || []).length}</td>
                          <td>{h.withDiscount === false ? 'Without' : 'With'}</td>
                          <td className="num" style={{ fontWeight: 700 }}>Rs. {fmtMoney(h.grandTotal)}</td>
                          <td>{h.status || 'Active'}</td>
                          <td style={{ textAlign: 'center' }}>
                            <button type="button" className="est-row-btn" onClick={() => loadEstimateRecord(h, false)}>
                              View / Edit
                            </button>
                            <button type="button" className="est-row-btn" onClick={() => loadEstimateRecord(h, true)}>
                              Print
                            </button>
                            <button type="button" className="est-row-btn del" onClick={() => handleDeleteEstimate(h._id, h.estimateNumber)}>
                              Delete
                            </button>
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

      {/* A4 Printable ESTIMATE Document (Never Sales Invoice) */}
      <div className="est-print-only">
        <div style={{ textAlign: 'center', borderBottom: '2px solid #000', paddingBottom: '8px', marginBottom: '12px' }}>
          <div style={{ fontSize: '18px', fontWeight: 700 }}>SOFAST (PVT) LTD</div>
          <div style={{ fontSize: '11px' }}>7E, MADDEGODA ROAD, MATHUGAMA | Tel: 034-2210680, 074-0295088</div>
          <div style={{ fontSize: '16px', fontWeight: 700, marginTop: '6px', letterSpacing: '1px' }}>ESTIMATE</div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '12px' }}>
          <div>
            <div><strong>Estimate Number:</strong> {estimateNumber}</div>
            <div><strong>Customer Name:</strong> {customerName || '-'}</div>
            {customerTelephone && <div><strong>Telephone:</strong> {customerTelephone}</div>}
          </div>
          <div style={{ textAlign: 'right' }}>
            <div><strong>Estimate Date:</strong> {estimateDate}</div>
            <div><strong>Vehicle Number:</strong> {vehicleNumber || '-'}</div>
            <div><strong>Insurance Company:</strong> {insuranceCompany || '-'}</div>
          </div>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px', marginBottom: '12px' }}>
          <thead>
            <tr style={{ background: '#f1f5f9' }}>
              <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'left' }}>Item Code</th>
              <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'left' }}>Description</th>
              <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'right' }}>Quantity</th>
              <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'right' }}>Selling Price</th>
              {withDiscount && (
                <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'right' }}>Discount</th>
              )}
              {withDiscount && (
                <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'right' }}>Final Price</th>
              )}
              <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'right' }}>Total Value</th>
            </tr>
          </thead>
          <tbody>
            {lineItems.map((li, idx) => {
              const rowGross = round2(Number(li.sellingPrice || 0) * Number(li.quantity || 0));
              const displayTotal = withDiscount ? li.totalValue : rowGross;
              return (
                <tr key={`${li.code}-${idx}`}>
                  <td style={{ border: '1px solid #000', padding: '5px', fontWeight: 700 }}>{li.code}</td>
                  <td style={{ border: '1px solid #000', padding: '5px' }}>{li.description}</td>
                  <td style={{ border: '1px solid #000', padding: '5px', textAlign: 'right' }}>{li.quantity}</td>
                  <td style={{ border: '1px solid #000', padding: '5px', textAlign: 'right' }}>{fmtMoney(li.sellingPrice)}</td>
                  {withDiscount && (
                    <td style={{ border: '1px solid #000', padding: '5px', textAlign: 'right' }}>
                      {Number(li.discountPercentage || 0)}% ({fmtMoney(li.discountAmount)})
                    </td>
                  )}
                  {withDiscount && (
                    <td style={{ border: '1px solid #000', padding: '5px', textAlign: 'right' }}>{fmtMoney(li.finalUnitPrice)}</td>
                  )}
                  <td style={{ border: '1px solid #000', padding: '5px', textAlign: 'right', fontWeight: 700 }}>
                    {fmtMoney(displayTotal)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', fontSize: '12px' }}>
          <div style={{ maxWidth: '55%' }}>
            <strong>Remarks:</strong> {remarks || 'N/A'}
          </div>
          <div style={{ minWidth: '240px', border: '1px solid #000', padding: '6px 10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
              <span>Subtotal:</span>
              <span>Rs. {fmtMoney(summaryTotals.subtotal)}</span>
            </div>
            {withDiscount && (
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                <span>Total Discount:</span>
                <span>Rs. {fmtMoney(summaryTotals.totalDiscount)}</span>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #000', paddingTop: '4px', fontWeight: 700, fontSize: '13px' }}>
              <span>Grand Total:</span>
              <span>Rs. {fmtMoney(summaryTotals.grandTotal)}</span>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '44px', fontSize: '11px' }}>
          <div>Prepared By: _____________________</div>
          <div>Authorized Signature: _____________________</div>
          <div>Customer Acceptance: _____________________</div>
        </div>
      </div>

      {/* Item Master Lookup Modal */}
      {showItemModal && (
        <div className="est-modal-overlay" onClick={() => setShowItemModal(false)}>
          <div className="est-modal" onClick={(e) => e.stopPropagation()}>
            <div className="est-modal-header">
              <span>Select Item from Item Master</span>
              <button
                type="button"
                onClick={() => setShowItemModal(false)}
                style={{ background: 'none', border: 'none', color: '#fff', fontSize: '15px', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>
            <div className="est-modal-body">
              <input
                type="text"
                className="est-input"
                placeholder="Search Item Code, Description, or Barcode..."
                value={itemModalSearch}
                onChange={(e) => setItemModalSearch(e.target.value)}
                autoFocus
              />
              <div style={{ maxHeight: '340px', overflow: 'auto', border: '1px solid #cbd5e1' }}>
                <table className="est-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Description</th>
                      <th className="num">Selling Price</th>
                      <th className="num">Discount %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredModalItems.map((it) => (
                      <tr
                        key={it._id || it.code}
                        style={{ cursor: 'pointer' }}
                        onClick={() => {
                          setShowItemModal(false);
                          selectItem(it);
                        }}
                      >
                        <td style={{ fontWeight: 700 }}>{it.code}</td>
                        <td>{it.description}</td>
                        <td className="num">{fmtMoney(it.sellingPrice)}</td>
                        <td className="num">{Number(it.discountPercentage || 0)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="est-modal-footer">
              <button type="button" className="est-btn" onClick={() => setShowItemModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Estimate;
