import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import { useConfirm } from '../../context/ConfirmContext';
import api from '../../services/api';
import './StockAdjustment.css';

const fmtMoney = (n) =>
  Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

function StockAdjustment() {
  const navigate = useNavigate();
  const { confirm } = useConfirm();

  // Notification state
  const [notification, setNotification] = useState(null);
  const showNotification = (type, message) => {
    setNotification({ type, message });
    setTimeout(() => {
      setNotification((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  };

  // Header state
  const [adjustmentId, setAdjustmentId] = useState(null);
  const [adjustmentNumber, setAdjustmentNumber] = useState('');
  const [adjustDate, setAdjustDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [adjustType, setAdjustType] = useState('Manual Stock Add');
  const [adjustDirection, setAdjustDirection] = useState('add');
  const [remark, setRemark] = useState('');
  const [isSavedRecord, setIsSavedRecord] = useState(false);

  // Dropdown & lookup lists
  const [adjustTypes, setAdjustTypes] = useState([]);
  const [categories, setCategories] = useState([]);
  const [binsList, setBinsList] = useState([]);
  const [itemsList, setItemsList] = useState([]);

  // Add Adjust Type Modal (...)
  const [showTypeModal, setShowTypeModal] = useState(false);
  const [newTypeName, setNewTypeName] = useState('');
  const [newTypeDirection, setNewTypeDirection] = useState('add');
  const [newTypeDesc, setNewTypeDesc] = useState('');
  const [savingType, setSavingType] = useState(false);

  // Item Lookup Modal & History Modal
  const [showItemModal, setShowItemModal] = useState(false);
  const [itemModalSearch, setItemModalSearch] = useState('');
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyList, setHistoryList] = useState([]);
  const [historySearch, setHistorySearch] = useState('');

  // Line Item Entry State
  const [entryItem, setEntryItem] = useState({
    itemId: null,
    code: '',
    description: '',
    barcode: '',
    category: '',
    rackBin: '',
    quantity: '',
    currentStock: null,
  });

  // Autocomplete dropdown for Item Code
  const [itemSuggestionsOpen, setItemSuggestionsOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(0);
  const autocompleteRef = useRef(null);

  // Refs for Enter key navigation
  const codeInputRef = useRef(null);
  const barcodeInputRef = useRef(null);
  const qtyInputRef = useRef(null);

  // Added Adjustment Line Items
  const [lineItems, setLineItems] = useState([]);
  const [selectedRowIdx, setSelectedRowIdx] = useState(-1);
  const [saving, setSaving] = useState(false);

  const selectedTypeObj = useMemo(
    () => ({
      name: adjustType,
      direction: adjustDirection === 'deduct' ? 'deduct' : 'add',
    }),
    [adjustType, adjustDirection]
  );

  // Initial Data Load
  useEffect(() => {
    loadInitialData();
  }, []);

  // Close autocomplete on outside click
  useEffect(() => {
    const handleOutside = (e) => {
      if (autocompleteRef.current && !autocompleteRef.current.contains(e.target)) {
        setItemSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const loadInitialData = async () => {
    await Promise.all([
      fetchNextAdjustmentNumber(),
      fetchAdjustTypes(),
      fetchLookupOptions(),
      fetchItems(),
    ]);
  };

  const fetchNextAdjustmentNumber = async () => {
    try {
      const res = await api.get('/stock-adjustments/next-number');
      if (res.data?.success && res.data?.data?.adjustmentNumber) {
        setAdjustmentNumber(res.data.data.adjustmentNumber);
      }
    } catch {
      setAdjustmentNumber('ADJ-0001');
    }
  };

  const fetchAdjustTypes = async () => {
    try {
      const res = await api.get('/stock-adjustments/types');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setAdjustTypes(res.data.data);
        if (res.data.data.length > 0 && !res.data.data.some((t) => t.name === adjustType)) {
          setAdjustType(res.data.data[0].name);
        }
      }
    } catch {
      setAdjustTypes([
        { name: 'Manual Stock Add', direction: 'add' },
        { name: 'Opening Stock', direction: 'add' },
        { name: 'Stock Count Gain', direction: 'add' },
        { name: 'Stock Count Short', direction: 'deduct' },
      ]);
    }
  };

  const fetchLookupOptions = async () => {
    try {
      const res = await api.get('/items/lookup-options');
      if (res.data?.success && res.data?.data) {
        setCategories(res.data.data.categories || []);
        const combinedBins = Array.from(
          new Set([...(res.data.data.bins || []), ...(res.data.data.locations || [])])
        )
          .filter(Boolean)
          .sort();
        setBinsList(combinedBins);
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

  const populateEntryFromItem = (item) => {
    if (!item) return;
    const stock = Number(item.quantity !== undefined ? item.quantity : item.stockInHand || 0);
    setEntryItem({
      itemId: item._id || item.id || null,
      code: item.code || '',
      description: item.description || '',
      barcode: item.barcode || '',
      category: item.category || '',
      rackBin: item.rackBin || item.location || '',
      quantity: '',
      currentStock: stock,
    });
    setItemSuggestionsOpen(false);
    setTimeout(() => qtyInputRef.current?.focus(), 40);
  };

  const itemSuggestions = useMemo(() => {
    const q = String(entryItem.code || '').trim().toLowerCase();
    if (!q) return [];
    return itemsList
      .filter(
        (it) =>
          String(it.code || '').toLowerCase().includes(q) ||
          String(it.description || '').toLowerCase().includes(q) ||
          String(it.barcode || '').toLowerCase().includes(q)
      )
      .slice(0, 15);
  }, [entryItem.code, itemsList]);

  const handleCodeLookup = async (rawCode) => {
    const clean = String(rawCode || '').trim();
    if (!clean) return;

    // 1. Check local itemsList exact match by code or barcode
    const localMatch = itemsList.find(
      (it) =>
        String(it.code || '').trim().toLowerCase() === clean.toLowerCase() ||
        String(it.barcode || '').trim().toLowerCase() === clean.toLowerCase()
    );
    if (localMatch) {
      populateEntryFromItem(localMatch);
      return;
    }

    // 2. Fallback to backend check
    try {
      const res = await api.get(`/items/check/${encodeURIComponent(clean)}`);
      if (res.data?.exists && res.data?.data) {
        populateEntryFromItem(res.data.data);
        return;
      }
    } catch {
      // ignore
    }

    showNotification('error', `Item '${clean}' not found in Item Master`);
  };

  const handleCodeKeyDown = (e) => {
    if (itemSuggestionsOpen && itemSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveSuggestionIdx((prev) => Math.min(prev + 1, itemSuggestions.length - 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveSuggestionIdx((prev) => Math.max(prev - 1, 0));
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const exact = itemsList.find(
          (it) =>
            String(it.code || '').trim().toLowerCase() === entryItem.code.trim().toLowerCase() ||
            String(it.barcode || '').trim().toLowerCase() === entryItem.code.trim().toLowerCase()
        );
        if (exact) {
          populateEntryFromItem(exact);
        } else {
          populateEntryFromItem(itemSuggestions[activeSuggestionIdx] || itemSuggestions[0]);
        }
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

  const handleBarcodeKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!entryItem.code && entryItem.barcode) {
        handleCodeLookup(entryItem.barcode);
      } else {
        qtyInputRef.current?.focus();
      }
    }
  };

  const clearEntry = () => {
    setEntryItem({
      itemId: null,
      code: '',
      description: '',
      barcode: '',
      category: '',
      rackBin: '',
      quantity: '',
      currentStock: null,
    });
    setItemSuggestionsOpen(false);
    setTimeout(() => codeInputRef.current?.focus(), 30);
  };

  const handleAddLineItem = () => {
    const code = String(entryItem.code || '').trim();
    if (!code) {
      showNotification('error', 'Please select or enter an existing Item Code.');
      codeInputRef.current?.focus();
      return;
    }

    // Ensure the item exists in Item Master (never create new items here)
    let matchedItem = null;
    if (entryItem.itemId) {
      matchedItem = itemsList.find(
        (it) => String(it._id || it.id) === String(entryItem.itemId)
      );
    }
    if (!matchedItem) {
      matchedItem = itemsList.find(
        (it) =>
          String(it.code || '').trim().toLowerCase() === code.toLowerCase() ||
          String(it.barcode || '').trim().toLowerCase() === code.toLowerCase()
      );
    }

    if (!matchedItem && entryItem.currentStock === null) {
      showNotification(
        'error',
        `Item '${code}' not found in Item Master. Stock Adjustment only adjusts existing items.`
      );
      codeInputRef.current?.focus();
      return;
    }

    const qty = Number(entryItem.quantity);
    if (!qty || qty <= 0) {
      showNotification('error', 'Please enter a valid Quantity greater than 0.');
      qtyInputRef.current?.focus();
      return;
    }

    const currentStock =
      entryItem.currentStock !== null
        ? Number(entryItem.currentStock)
        : Number(matchedItem?.quantity !== undefined ? matchedItem.quantity : matchedItem?.stockInHand || 0);

    const sign = selectedTypeObj.direction === 'deduct' ? -1 : 1;
    const newStock = round2(currentStock + sign * qty);

    if (selectedTypeObj.direction === 'deduct' && newStock < 0) {
      showNotification(
        'error',
        `Cannot deduct ${qty} units. Current stock for ${code} is ${currentStock}.`
      );
      return;
    }

    const newLine = {
      itemId: entryItem.itemId || matchedItem?._id || matchedItem?.id || null,
      code: matchedItem?.code || code,
      description: (entryItem.description || matchedItem?.description || '').trim(),
      barcode: (entryItem.barcode || matchedItem?.barcode || '').trim(),
      category: (entryItem.category || matchedItem?.category || '').trim(),
      rackBin: (entryItem.rackBin || matchedItem?.rackBin || matchedItem?.location || '').trim(),
      quantity: qty,
      currentStock,
      previousStock: currentStock,
      newStock,
    };

    setLineItems((prev) => {
      const existingIdx = prev.findIndex(
        (li) => li.code.toLowerCase() === newLine.code.toLowerCase()
      );
      if (existingIdx >= 0) {
        const updated = [...prev];
        updated[existingIdx] = newLine;
        return updated;
      }
      return [...prev, newLine];
    });

    clearEntry();
  };

  const handleEditRow = (idx) => {
    const row = lineItems[idx];
    if (!row) return;
    setSelectedRowIdx(idx);
    setEntryItem({
      itemId: row.itemId,
      code: row.code,
      description: row.description,
      barcode: row.barcode || '',
      category: row.category || '',
      rackBin: row.rackBin || '',
      quantity: String(row.quantity),
      currentStock: row.currentStock ?? row.previousStock ?? null,
    });
    setTimeout(() => qtyInputRef.current?.focus(), 40);
  };

  const handleRemoveRow = (idx) => {
    setLineItems((prev) => prev.filter((_, i) => i !== idx));
    if (selectedRowIdx === idx) setSelectedRowIdx(-1);
  };

  const totals = useMemo(() => {
    return lineItems.reduce(
      (acc, li) => {
        acc.qty = round2(acc.qty + Number(li.quantity || 0));
        acc.value = round2(acc.value + Number(li.value || 0));
        return acc;
      },
      { qty: 0, value: 0 }
    );
  }, [lineItems]);

  // Add new Adjust Type from (...) modal
  const handleSaveNewAdjustType = async (e) => {
    e.preventDefault();
    const clean = newTypeName.trim();
    if (!clean) {
      showNotification('error', 'Please enter an Adjust Type name.');
      return;
    }

    setSavingType(true);
    try {
      const res = await api.post('/stock-adjustments/types', {
        name: clean,
        direction: newTypeDirection,
        description: newTypeDesc.trim(),
      });
      if (res.data?.success && res.data?.data) {
        const created = res.data.data;
        setAdjustTypes((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
        setAdjustType(created.name);
        setAdjustDirection(created.direction === 'deduct' ? 'deduct' : 'add');
        setShowTypeModal(false);
        setNewTypeName('');
        setNewTypeDesc('');
        setNewTypeDirection('add');
        showNotification('success', `Adjust Type '${created.name}' added.`);
      }
    } catch (err) {
      showNotification('error', err.response?.data?.message || 'Failed to add Adjust Type');
    } finally {
      setSavingType(false);
    }
  };

  // New / Reset Form
  const handleNewForm = () => {
    setAdjustmentId(null);
    setIsSavedRecord(false);
    setAdjustDate(new Date().toISOString().split('T')[0]);
    setRemark('');
    setLineItems([]);
    setSelectedRowIdx(-1);
    clearEntry();
    fetchNextAdjustmentNumber();
  };

  // Save or Update Stock Adjustment
  const handleSaveAdjustment = async () => {
    if (lineItems.length === 0) {
      showNotification('error', 'Please add at least one item before saving.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        adjustmentNumber,
        date: adjustDate,
        adjustType,
        adjustDirection: selectedTypeObj.direction || 'add',
        remark,
        lineItems,
      };

      const res = isSavedRecord && adjustmentId
        ? await api.put(`/stock-adjustments/${adjustmentId}`, payload)
        : await api.post('/stock-adjustments', payload);

      if (res.data?.success && res.data?.data) {
        const saved = res.data.data;
        setAdjustmentId(saved._id);
        setAdjustmentNumber(saved.adjustmentNumber);
        setIsSavedRecord(true);
        showNotification('success', res.data.message || 'Stock Adjustment saved!');
        await fetchItems();
      }
    } catch (err) {
      showNotification('error', err.response?.data?.message || 'Failed to save Stock Adjustment');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAdjustment = async () => {
    if (!isSavedRecord || !adjustmentId) return;
    const ok = await confirm({
      title: 'Delete Stock Adjustment',
      message: `Are you sure you want to delete ${adjustmentNumber}? This will revert the stock quantities on Item Master.`,
      icon: 'warning',
    });
    if (!ok) return;

    try {
      const res = await api.delete(`/stock-adjustments/${adjustmentId}`);
      if (res.data?.success) {
        showNotification('success', res.data.message || 'Stock Adjustment deleted');
        await fetchItems();
        handleNewForm();
      }
    } catch (err) {
      showNotification('error', err.response?.data?.message || 'Failed to delete adjustment');
    }
  };

  const openHistoryModal = async () => {
    setShowHistoryModal(true);
    try {
      const res = await api.get('/stock-adjustments');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setHistoryList(res.data.data);
      }
    } catch {
      setHistoryList([]);
    }
  };

  const loadAdjustmentRecord = (rec) => {
    setAdjustmentId(rec._id);
    setAdjustmentNumber(rec.adjustmentNumber);
    setAdjustDate(rec.date || new Date().toISOString().split('T')[0]);
    setAdjustType(rec.adjustType || 'Manual Stock Add');
    setAdjustDirection(rec.adjustDirection === 'deduct' ? 'deduct' : 'add');
    setRemark(rec.remark || '');
    setLineItems(rec.lineItems || []);
    setIsSavedRecord(true);
    setShowHistoryModal(false);
    setSelectedRowIdx(-1);
  };

  const filteredModalItems = useMemo(() => {
    const q = itemModalSearch.trim().toLowerCase();
    if (!q) return itemsList.slice(0, 80);
    return itemsList
      .filter(
        (it) =>
          String(it.code || '').toLowerCase().includes(q) ||
          String(it.description || '').toLowerCase().includes(q) ||
          String(it.barcode || '').toLowerCase().includes(q)
      )
      .slice(0, 80);
  }, [itemsList, itemModalSearch]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return historyList;
    return historyList.filter(
      (h) =>
        String(h.adjustmentNumber || '').toLowerCase().includes(q) ||
        String(h.adjustType || '').toLowerCase().includes(q) ||
        String(h.date || '').toLowerCase().includes(q)
    );
  }, [historyList, historySearch]);

  return (
    <div className="sa-window-wrapper">
      {/* Classic Title Bar */}
      <div className="sa-window-titlebar">
        <div className="sa-titlebar-left">
          <span className="sa-titlebar-text">SOFAST POS — Stock Adjustment (Manual Stock Entry)</span>
        </div>
        <div className="sa-titlebar-controls">
          <button
            type="button"
            className="sa-titlebar-btn close"
            onClick={() => navigate('/management')}
            title="Close"
          >
            &#x2715;
          </button>
        </div>
      </div>

      {/* Navigation Bar */}
      <ClassicNavbar activeMenu="stock-control" />

      {/* Main Content */}
      <div className="sa-main-content">
        {notification && (
          <div className={`sa-notification ${notification.type}`}>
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

        {/* Header Card */}
        <div className="sa-card">
          <div className="sa-card-title">
            <span>Stock Adjustment Details</span>
            <span className="sa-card-title-sub">
              {isSavedRecord ? `Loaded Record: ${adjustmentNumber}` : 'New Manual Stock Adjustment (No GRN Required)'}
            </span>
          </div>

          <div className="sa-header-body">
            <div className="sa-header-fields">
              <div className="sa-field" style={{ width: '140px' }}>
                <label htmlFor="sa-adj-no">Adjustment No</label>
                <div className="sa-input-group">
                  <input
                    id="sa-adj-no"
                    type="text"
                    className="sa-input"
                    style={{ width: '100%' }}
                    value={adjustmentNumber}
                    readOnly
                  />
                </div>
              </div>

              <div className="sa-field" style={{ width: '145px' }}>
                <label htmlFor="sa-date">Date</label>
                <input
                  id="sa-date"
                  type="date"
                  className="sa-input"
                  value={adjustDate}
                  onChange={(e) => setAdjustDate(e.target.value)}
                />
              </div>

              <div className="sa-field" style={{ minWidth: '250px' }}>
                <label htmlFor="sa-adjust-type">Adjust Type</label>
                <div className="sa-input-group">
                  <select
                    id="sa-adjust-type"
                    className="sa-select"
                    style={{ flex: 1 }}
                    value={adjustType}
                    onChange={(e) => {
                      const name = e.target.value;
                      setAdjustType(name);
                      const found = adjustTypes.find((t) => t.name === name);
                      if (found) setAdjustDirection(found.direction === 'deduct' ? 'deduct' : 'add');
                    }}
                  >
                    {adjustTypes.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name} ({t.direction === 'deduct' ? '-' : '+'})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="sa-ellipsis-btn"
                    title="Add new Adjust Type"
                    onClick={() => setShowTypeModal(true)}
                  >
                    ...
                  </button>
                </div>
              </div>

              <div className="sa-field" style={{ width: '150px' }}>
                <label htmlFor="sa-direction">Action (Add / Remove)</label>
                <select
                  id="sa-direction"
                  className="sa-select"
                  value={adjustDirection}
                  onChange={(e) => setAdjustDirection(e.target.value)}
                  style={{
                    fontWeight: 700,
                    color: adjustDirection === 'deduct' ? '#991b1b' : '#166534',
                    backgroundColor: adjustDirection === 'deduct' ? '#fef2f2' : '#f0fdf4',
                  }}
                >
                  <option value="add">+ Add Stock</option>
                  <option value="deduct">− Remove Stock</option>
                </select>
              </div>

              <div className="sa-field" style={{ flex: 1, minWidth: '180px' }}>
                <label htmlFor="sa-remark">Remarks</label>
                <input
                  id="sa-remark"
                  type="text"
                  className="sa-input"
                  placeholder="Optional reason / note..."
                  value={remark}
                  onChange={(e) => setRemark(e.target.value)}
                />
              </div>
            </div>

            <div className="sa-header-actions">
              <button type="button" className="sa-btn" onClick={handleNewForm}>
                New
              </button>
              <button type="button" className="sa-btn" onClick={openHistoryModal}>
                History
              </button>
              {isSavedRecord && (
                <button type="button" className="sa-btn sa-btn-danger" onClick={handleDeleteAdjustment}>
                  Delete
                </button>
              )}
              <button
                type="button"
                className="sa-btn sa-btn-primary"
                onClick={handleSaveAdjustment}
                disabled={saving}
              >
                {saving ? 'Saving...' : isSavedRecord ? 'Update' : 'Save'}
              </button>
            </div>
          </div>
        </div>

        {/* Item Entry Card */}
        <div className="sa-card">
          <div className="sa-card-title">
            <span>Item Entry</span>
            <span className="sa-card-title-sub">
              Search existing Item by Code or Bar Code — Add or Remove stock directly without GRN
            </span>
          </div>

          <div className="sa-entry-body">
            {/* Row 1: Item, Description, Bar code, Category, Rack/Bin */}
            <div className="sa-entry-row">
              <div className="sa-field sa-item-autocomplete-wrap" ref={autocompleteRef}>
                <label htmlFor="sa-item-code">Item (Code)</label>
                <div className="sa-input-group">
                  <input
                    ref={codeInputRef}
                    id="sa-item-code"
                    type="text"
                    className="sa-input"
                    style={{ width: '100%' }}
                    placeholder="Enter Item Code..."
                    value={entryItem.code}
                    onChange={(e) => {
                      setEntryItem((prev) => ({ ...prev, code: e.target.value }));
                      setItemSuggestionsOpen(true);
                      setActiveSuggestionIdx(0);
                    }}
                    onFocus={() => {
                      if (entryItem.code.trim()) setItemSuggestionsOpen(true);
                    }}
                    onKeyDown={handleCodeKeyDown}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="sa-ellipsis-btn"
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
                  <div className="sa-autocomplete-dropdown">
                    <table className="sa-autocomplete-table">
                      <thead>
                        <tr>
                          <th>Code</th>
                          <th>Description</th>
                          <th style={{ textAlign: 'right' }}>Stock</th>
                          <th style={{ textAlign: 'right' }}>Price</th>
                        </tr>
                      </thead>
                      <tbody>
                        {itemSuggestions.map((it, idx) => (
                          <tr
                            key={it._id || it.code}
                            className={idx === activeSuggestionIdx ? 'active' : ''}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              populateEntryFromItem(it);
                            }}
                          >
                            <td style={{ fontWeight: 700 }}>{it.code}</td>
                            <td>{it.description}</td>
                            <td style={{ textAlign: 'right' }}>
                              {it.quantity !== undefined ? it.quantity : it.stockInHand || 0}
                            </td>
                            <td style={{ textAlign: 'right' }}>{fmtMoney(it.sellingPrice)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="sa-field">
                <label htmlFor="sa-description">Description</label>
                <input
                  id="sa-description"
                  type="text"
                  className="sa-input"
                  value={entryItem.description}
                  onChange={(e) => setEntryItem((p) => ({ ...p, description: e.target.value }))}
                  placeholder="Item description"
                />
              </div>

              <div className="sa-field">
                <label htmlFor="sa-barcode">Bar Code</label>
                <input
                  ref={barcodeInputRef}
                  id="sa-barcode"
                  type="text"
                  className="sa-input"
                  placeholder="Scan / enter barcode"
                  value={entryItem.barcode}
                  onChange={(e) => setEntryItem((p) => ({ ...p, barcode: e.target.value }))}
                  onKeyDown={handleBarcodeKeyDown}
                />
              </div>

              <div className="sa-field">
                <label htmlFor="sa-category">Category</label>
                <input
                  id="sa-category"
                  list="sa-category-list"
                  type="text"
                  className="sa-input"
                  placeholder="Category"
                  value={entryItem.category}
                  onChange={(e) => setEntryItem((p) => ({ ...p, category: e.target.value }))}
                />
                <datalist id="sa-category-list">
                  {categories.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>

              <div className="sa-field">
                <label htmlFor="sa-rackbin">Rack / Bin</label>
                <input
                  id="sa-rackbin"
                  list="sa-rackbin-list"
                  type="text"
                  className="sa-input"
                  placeholder="Rack / Bin"
                  value={entryItem.rackBin}
                  onChange={(e) => setEntryItem((p) => ({ ...p, rackBin: e.target.value }))}
                />
                <datalist id="sa-rackbin-list">
                  {binsList.map((b) => (
                    <option key={b} value={b} />
                  ))}
                </datalist>
              </div>
            </div>

            {/* Row 2: Quantity, Stock Preview + Add Item */}
            <div className="sa-entry-row-2">
              <div className="sa-field">
                <label htmlFor="sa-qty">Quantity</label>
                <input
                  ref={qtyInputRef}
                  id="sa-qty"
                  type="number"
                  step="any"
                  min="0"
                  className="sa-input sa-input-num"
                  placeholder="0"
                  value={entryItem.quantity}
                  onChange={(e) => setEntryItem((p) => ({ ...p, quantity: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddLineItem();
                    }
                  }}
                />
              </div>

              <div className="sa-field">
                <label>Stock Preview (Current → New)</label>
                <span className="sa-stock-badge">
                  {entryItem.currentStock !== null
                    ? Number(entryItem.quantity) > 0
                      ? `In Stock: ${entryItem.currentStock} → New: ${round2(
                          entryItem.currentStock +
                            (selectedTypeObj.direction === 'deduct' ? -1 : 1) * Number(entryItem.quantity)
                        )}`
                      : `In Stock: ${entryItem.currentStock}`
                    : 'Select existing item'}
                </span>
              </div>

              <div />

              <div style={{ display: 'flex', gap: '6px' }}>
                <button type="button" className="sa-btn" onClick={clearEntry}>
                  Clear
                </button>
                <button type="button" className="sa-btn sa-btn-success" onClick={handleAddLineItem}>
                  {selectedTypeObj.direction === 'deduct' ? '− Remove Item' : '+ Add Item'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Adjustment Items Table */}
        <div className="sa-card sa-table-card">
          <div className="sa-card-title">
            <span>Stock Adjustment Items ({lineItems.length})</span>
            <span className="sa-card-title-sub">Click Edit to modify a line before saving</span>
          </div>

          <div className="sa-table-scroll">
            <table className="sa-table">
              <thead>
                <tr>
                  <th style={{ width: '40px' }}>#</th>
                  <th>Item Code</th>
                  <th>Description</th>
                  <th>Bar Code</th>
                  <th>Category</th>
                  <th>Rack / Bin</th>
                  <th className="num">Cur. Stock</th>
                  <th className="num">Adjust Qty</th>
                  <th className="num">New Stock</th>
                  <th style={{ width: '115px' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {lineItems.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="sa-table-empty">
                      No items added yet. Search an Item Code above, enter Quantity, and click &quot;+ Add Item&quot;.
                    </td>
                  </tr>
                ) : (
                  lineItems.map((li, idx) => {
                    const prevStk = li.previousStock ?? li.currentStock ?? 0;
                    const nextStk =
                      li.newStock !== undefined
                        ? li.newStock
                        : round2(prevStk + (selectedTypeObj.direction === 'deduct' ? -1 : 1) * Number(li.quantity || 0));
                    return (
                    <tr
                      key={`${li.code}-${idx}`}
                      className={idx === selectedRowIdx ? 'selected' : ''}
                      onClick={() => setSelectedRowIdx(idx)}
                    >
                      <td>{idx + 1}</td>
                      <td style={{ fontWeight: 700 }}>{li.code}</td>
                      <td>{li.description}</td>
                      <td>{li.barcode || '-'}</td>
                      <td>{li.category || '-'}</td>
                      <td>{li.rackBin || '-'}</td>
                      <td className="num">{prevStk}</td>
                      <td className="num" style={{ fontWeight: 700, color: selectedTypeObj.direction === 'deduct' ? '#b91c1c' : '#15803d' }}>
                        {selectedTypeObj.direction === 'deduct' ? `-${li.quantity}` : `+${li.quantity}`}
                      </td>
                      <td className="num" style={{ fontWeight: 700 }}>{nextStk}</td>
                      <td>
                        <button
                          type="button"
                          className="sa-row-action-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleEditRow(idx);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="sa-row-action-btn del"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveRow(idx);
                          }}
                        >
                          Del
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

        {/* Bottom Summary Bar */}
        <div className="sa-bottom-bar">
          <div style={{ fontSize: '11.5px', color: '#475569' }}>
            Mode: <strong>{adjustType}</strong> ({selectedTypeObj.direction === 'deduct' ? 'Deducts from inventory' : 'Adds directly to inventory without GRN'})
          </div>
          <div className="sa-summary-boxes">
            <div className="sa-summary-box">
              <span>Total Items:</span>
              <strong>{lineItems.length}</strong>
            </div>
            <div className="sa-summary-box total-val">
              <span>Total Adjust Qty:</span>
              <strong>
                {selectedTypeObj.direction === 'deduct' ? `-${totals.qty}` : `+${totals.qty}`}
              </strong>
            </div>
          </div>
        </div>
      </div>

      {/* Modal 1: Add New Adjust Type (...) */}
      {showTypeModal && (
        <div className="sa-modal-overlay" onClick={() => setShowTypeModal(false)}>
          <div className="sa-modal" onClick={(e) => e.stopPropagation()}>
            <div className="sa-modal-header">
              <span>Add New Adjust Type</span>
              <button type="button" className="sa-modal-close" onClick={() => setShowTypeModal(false)}>
                ✕
              </button>
            </div>
            <form onSubmit={handleSaveNewAdjustType}>
              <div className="sa-modal-body">
                <div className="sa-field">
                  <label htmlFor="new-type-name">Adjust Type Name</label>
                  <input
                    id="new-type-name"
                    type="text"
                    className="sa-input"
                    placeholder="e.g. Manual Stock Add, Opening Balance, Audit Gain"
                    value={newTypeName}
                    onChange={(e) => setNewTypeName(e.target.value)}
                    autoFocus
                    required
                  />
                </div>
                <div className="sa-field">
                  <label htmlFor="new-type-dir">Stock Direction</label>
                  <select
                    id="new-type-dir"
                    className="sa-select"
                    value={newTypeDirection}
                    onChange={(e) => setNewTypeDirection(e.target.value)}
                  >
                    <option value="add">+ Add Stock (Increase Inventory)</option>
                    <option value="deduct">− Deduct Stock (Decrease Inventory)</option>
                  </select>
                </div>
                <div className="sa-field">
                  <label htmlFor="new-type-desc">Description (Optional)</label>
                  <input
                    id="new-type-desc"
                    type="text"
                    className="sa-input"
                    placeholder="Short description..."
                    value={newTypeDesc}
                    onChange={(e) => setNewTypeDesc(e.target.value)}
                  />
                </div>
              </div>
              <div className="sa-modal-footer">
                <button type="button" className="sa-btn" onClick={() => setShowTypeModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="sa-btn sa-btn-primary" disabled={savingType}>
                  {savingType ? 'Saving...' : 'Save Type'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Item Master Lookup (...) */}
      {showItemModal && (
        <div className="sa-modal-overlay" onClick={() => setShowItemModal(false)}>
          <div className="sa-modal wide" onClick={(e) => e.stopPropagation()}>
            <div className="sa-modal-header">
              <span>Select Item from Item Master</span>
              <button type="button" className="sa-modal-close" onClick={() => setShowItemModal(false)}>
                ✕
              </button>
            </div>
            <div className="sa-modal-body">
              <input
                type="text"
                className="sa-input"
                placeholder="Search by Item Code, Description, or Bar Code..."
                value={itemModalSearch}
                onChange={(e) => setItemModalSearch(e.target.value)}
                autoFocus
              />
              <div style={{ maxHeight: '340px', overflow: 'auto', border: '1px solid #cbd5e1' }}>
                <table className="sa-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Description</th>
                      <th>Category</th>
                      <th>Rack/Bin</th>
                      <th className="num">Stock</th>
                      <th className="num">Cost</th>
                      <th className="num">Selling</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredModalItems.map((it) => (
                      <tr
                        key={it._id || it.code}
                        style={{ cursor: 'pointer' }}
                        onClick={() => {
                          populateEntryFromItem(it);
                          setShowItemModal(false);
                        }}
                      >
                        <td style={{ fontWeight: 700 }}>{it.code}</td>
                        <td>{it.description}</td>
                        <td>{it.category || '-'}</td>
                        <td>{it.rackBin || it.location || '-'}</td>
                        <td className="num">{it.quantity !== undefined ? it.quantity : it.stockInHand || 0}</td>
                        <td className="num">{fmtMoney(it.costPrice)}</td>
                        <td className="num">{fmtMoney(it.sellingPrice)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="sa-modal-footer">
              <button type="button" className="sa-btn" onClick={() => setShowItemModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Saved Adjustments History */}
      {showHistoryModal && (
        <div className="sa-modal-overlay" onClick={() => setShowHistoryModal(false)}>
          <div className="sa-modal wide" onClick={(e) => e.stopPropagation()}>
            <div className="sa-modal-header">
              <span>Saved Stock Adjustments</span>
              <button type="button" className="sa-modal-close" onClick={() => setShowHistoryModal(false)}>
                ✕
              </button>
            </div>
            <div className="sa-modal-body">
              <input
                type="text"
                className="sa-input"
                placeholder="Search by Adjustment No, Date, or Type..."
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                autoFocus
              />
              <div style={{ maxHeight: '340px', overflow: 'auto', border: '1px solid #cbd5e1' }}>
                <table className="sa-table">
                  <thead>
                    <tr>
                      <th>Adjustment No</th>
                      <th>Date</th>
                      <th>Adjust Type</th>
                      <th className="num">Items</th>
                      <th className="num">Total Qty</th>
                      <th className="num">Total Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredHistory.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="sa-table-empty">
                          No saved stock adjustments found.
                        </td>
                      </tr>
                    ) : (
                      filteredHistory.map((h) => (
                        <tr
                          key={h._id}
                          style={{ cursor: 'pointer' }}
                          onClick={() => loadAdjustmentRecord(h)}
                        >
                          <td style={{ fontWeight: 700 }}>{h.adjustmentNumber}</td>
                          <td>{h.date}</td>
                          <td>{h.adjustType}</td>
                          <td className="num">{(h.lineItems || []).length}</td>
                          <td className="num">{h.totalQuantity}</td>
                          <td className="num">{fmtMoney(h.totalValue)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="sa-modal-footer">
              <button type="button" className="sa-btn" onClick={() => setShowHistoryModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default StockAdjustment;
