import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import { useConfirm } from '../../context/ConfirmContext';
import api from '../../services/api';
import './GoodTransferNote.css';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

function GoodTransferNote() {
  const navigate = useNavigate();
  const { confirm } = useConfirm();

  // Notification
  const [notification, setNotification] = useState(null);
  const showNotification = (type, message) => {
    setNotification({ type, message });
    setTimeout(() => {
      setNotification((prev) => (prev?.message === message ? null : prev));
    }, 5000);
  };

  // Header State
  const [gtnId, setGtnId] = useState(null);
  const [gtnNumber, setGtnNumber] = useState('');
  const [gtnDate, setGtnDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [referenceNumber, setReferenceNumber] = useState('');
  const [remarks, setRemarks] = useState('');
  const [isSavedRecord, setIsSavedRecord] = useState(false);
  const [savedStatus, setSavedStatus] = useState('Posted');

  // Master Data
  const [itemsList, setItemsList] = useState([]);
  const [allSystemLocations, setAllSystemLocations] = useState([
    'Main Store',
    'Store 2',
    'Shop Floor',
    'Main Warehouse',
  ]);

  // Item Entry State
  const [entryItem, setEntryItem] = useState({
    itemId: null,
    code: '',
    description: '',
    totalStock: 0,
    locationStocks: [],
    fromLocation: '',
    toLocation: '',
    transferQuantity: '',
  });

  // Autocomplete
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(0);
  const autocompleteRef = useRef(null);
  const codeInputRef = useRef(null);
  const qtyInputRef = useRef(null);

  // Transfer Lines Table
  const [lineItems, setLineItems] = useState([]);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  // Modals
  const [showItemModal, setShowItemModal] = useState(false);
  const [itemModalSearch, setItemModalSearch] = useState('');
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyList, setHistoryList] = useState([]);
  const [historySearch, setHistorySearch] = useState('');

  useEffect(() => {
    loadInitialData();
  }, []);

  useEffect(() => {
    const handleOutside = (e) => {
      if (autocompleteRef.current && !autocompleteRef.current.contains(e.target)) {
        setSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const loadInitialData = async () => {
    await Promise.all([fetchNextGtnNumber(), fetchItems(), fetchLookupLocations()]);
  };

  const fetchNextGtnNumber = async () => {
    try {
      const res = await api.get('/gtn/next-number');
      if (res.data?.success && res.data?.data?.gtnNumber) {
        setGtnNumber(res.data.data.gtnNumber);
      }
    } catch {
      setGtnNumber('GTN-0001');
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

  const fetchLookupLocations = async () => {
    try {
      const res = await api.get('/items/lookup-options');
      if (res.data?.success && res.data?.data) {
        const combined = Array.from(
          new Set([
            'Main Store',
            'Store 2',
            'Shop Floor',
            'Main Warehouse',
            ...(res.data.data.locations || []),
            ...(res.data.data.bins || []),
          ])
        )
          .filter(Boolean)
          .sort();
        setAllSystemLocations(combined);
      }
    } catch {
      // ignore
    }
  };

  // Compute remaining available quantity at a location considering already-staged lines in current GTN
  const getStagedDeltaForLocation = (code, loc) => {
    if (!code || !loc) return 0;
    const cKey = code.trim().toUpperCase();
    const lKey = loc.trim().toUpperCase();
    return lineItems.reduce((delta, li) => {
      if (String(li.code || '').trim().toUpperCase() !== cKey) return delta;
      if (String(li.fromLocation || '').trim().toUpperCase() === lKey) {
        delta -= Number(li.transferQuantity || 0);
      }
      if (String(li.toLocation || '').trim().toUpperCase() === lKey) {
        delta += Number(li.transferQuantity || 0);
      }
      return delta;
    }, 0);
  };

  const loadItemLocationBreakdown = async (codeOrBarcode) => {
    const clean = String(codeOrBarcode || '').trim();
    if (!clean) return;

    try {
      const res = await api.get(`/gtn/item-locations/${encodeURIComponent(clean)}`);
      if (res.data?.success && res.data?.data) {
        const d = res.data.data;
        const locStocks = d.locationStocks || [];
        if (Array.isArray(d.allLocations) && d.allLocations.length > 0) {
          setAllSystemLocations(d.allLocations);
        }

        // Default From Location to the location with highest stock
        const sortedLocs = [...locStocks].sort((a, b) => b.quantity - a.quantity);
        const defaultFrom = sortedLocs[0]?.location || d.primaryLocation || '';
        const defaultTo =
          locStocks.find((l) => l.location !== defaultFrom)?.location || '';

        setEntryItem({
          itemId: d.itemId,
          code: d.code,
          description: d.description,
          totalStock: d.totalStock,
          locationStocks: locStocks,
          fromLocation: defaultFrom,
          toLocation: defaultTo,
          transferQuantity: '',
        });
        setSuggestionsOpen(false);
        setTimeout(() => qtyInputRef.current?.focus(), 40);
      }
    } catch (err) {
      showNotification(
        'error',
        err.response?.data?.message || `Item '${clean}' not found in Item Master`
      );
    }
  };

  const itemSuggestions = useMemo(() => {
    const q = String(entryItem.code || '').trim().toLowerCase();
    if (!q) {
      return itemsList.slice(0, 25);
    }
    return itemsList
      .filter(
        (it) =>
          String(it.code || '').toLowerCase().includes(q) ||
          String(it.description || '').toLowerCase().includes(q) ||
          String(it.barcode || '').toLowerCase().includes(q)
      )
      .slice(0, 25);
  }, [entryItem.code, itemsList]);

  const handleCodeKeyDown = (e) => {
    if (suggestionsOpen && itemSuggestions.length > 0) {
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
            String(it.barcode || '').trim().toLowerCase() === entryItem.code.trim().toLowerCase()
        );
        const target = exact || itemSuggestions[activeSuggestionIdx] || itemSuggestions[0];
        if (target) {
          loadItemLocationBreakdown(target.code);
        }
        return;
      }
      if (e.key === 'Escape') {
        setSuggestionsOpen(false);
        return;
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      loadItemLocationBreakdown(entryItem.code);
    }
  };

  const availableFromQty = useMemo(() => {
    if (!entryItem.code || !entryItem.fromLocation) return 0;
    const found = (entryItem.locationStocks || []).find(
      (l) => l.location.toUpperCase() === entryItem.fromLocation.trim().toUpperCase()
    );
    const base = found ? Number(found.quantity || 0) : 0;
    return Math.max(0, round2(base + getStagedDeltaForLocation(entryItem.code, entryItem.fromLocation)));
  }, [entryItem, lineItems]);

  const availableToQty = useMemo(() => {
    if (!entryItem.code || !entryItem.toLocation) return 0;
    const found = (entryItem.locationStocks || []).find(
      (l) => l.location.toUpperCase() === entryItem.toLocation.trim().toUpperCase()
    );
    const base = found ? Number(found.quantity || 0) : 0;
    return Math.max(0, round2(base + getStagedDeltaForLocation(entryItem.code, entryItem.toLocation)));
  }, [entryItem, lineItems]);

  const toLocationOptions = useMemo(() => {
    const set = new Set([
      ...allSystemLocations,
      ...(entryItem.locationStocks || []).map((l) => l.location),
    ]);
    return Array.from(set).filter(Boolean).sort();
  }, [allSystemLocations, entryItem.locationStocks]);

  const clearEntry = () => {
    setEntryItem({
      itemId: null,
      code: '',
      description: '',
      totalStock: 0,
      locationStocks: [],
      fromLocation: '',
      toLocation: '',
      transferQuantity: '',
    });
    setSuggestionsOpen(false);
    setTimeout(() => codeInputRef.current?.focus(), 30);
  };

  const handleAddLineItem = () => {
    if (isSavedRecord) {
      showNotification('info', 'Saved GTN is read-only. Click New to create a new transfer.');
      return;
    }

    const code = String(entryItem.code || '').trim();
    if (!code || !entryItem.itemId) {
      showNotification('error', 'Please select a valid Item from Item Master.');
      codeInputRef.current?.focus();
      return;
    }

    const fromLoc = String(entryItem.fromLocation || '').trim();
    const toLoc = String(entryItem.toLocation || '').trim();
    if (!fromLoc) {
      showNotification('error', 'Please select a From Location.');
      return;
    }
    if (!toLoc) {
      showNotification('error', 'Please select a To Location.');
      return;
    }
    if (fromLoc.toUpperCase() === toLoc.toUpperCase()) {
      showNotification('error', 'From Location and To Location cannot be the same.');
      return;
    }

    const qty = Number(entryItem.transferQuantity);
    if (!qty || qty <= 0) {
      showNotification('error', 'Transfer Quantity must be greater than zero.');
      qtyInputRef.current?.focus();
      return;
    }

    if (qty > availableFromQty) {
      showNotification(
        'error',
        `Cannot transfer ${qty} units. Location '${fromLoc}' only has ${availableFromQty} available.`
      );
      qtyInputRef.current?.focus();
      return;
    }

    const newLine = {
      itemId: entryItem.itemId,
      code,
      description: entryItem.description,
      fromLocation: fromLoc,
      availableSourceBefore: availableFromQty,
      toLocation: toLoc,
      availableDestBefore: availableToQty,
      transferQuantity: round2(qty),
    };

    setLineItems((prev) => [...prev, newLine]);
    clearEntry();
  };

  const handleRemoveLine = (idx) => {
    if (isSavedRecord) return;
    setLineItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const totals = useMemo(() => {
    return lineItems.reduce(
      (acc, li) => {
        acc.totalItems += 1;
        acc.totalTransferQty = round2(acc.totalTransferQty + Number(li.transferQuantity || 0));
        return acc;
      },
      { totalItems: 0, totalTransferQty: 0 }
    );
  }, [lineItems]);

  const handleValidate = async () => {
    if (lineItems.length === 0) {
      await confirm({
        title: 'GTN Validation',
        message: 'No transfer items added yet. Please add at least one item.',
        icon: 'warning',
        okOnly: true,
      });
      return false;
    }

    for (let i = 0; i < lineItems.length; i++) {
      const li = lineItems[i];
      if (li.fromLocation.toUpperCase() === li.toLocation.toUpperCase()) {
        await confirm({
          title: 'GTN Validation Failed',
          message: `Row ${i + 1} (${li.code}): From Location and To Location cannot be the same.`,
          icon: 'error',
          okOnly: true,
        });
        return false;
      }
      if (li.transferQuantity <= 0 || li.transferQuantity > li.availableSourceBefore) {
        await confirm({
          title: 'GTN Validation Failed',
          message: `Row ${i + 1} (${li.code}): Invalid transfer quantity (${li.transferQuantity}). Available at ${li.fromLocation}: ${li.availableSourceBefore}.`,
          icon: 'error',
          okOnly: true,
        });
        return false;
      }
    }

    await confirm({
      title: 'GTN Validation Passed',
      message: `All ${lineItems.length} transfer line(s) (${totals.totalTransferQty} total units) are valid and ready to save.`,
      icon: 'success',
      okOnly: true,
    });
    return true;
  };

  const handleSaveGtn = async () => {
    if (isSavedRecord) {
      showNotification('info', 'This GTN is already saved. Click New to create another transfer.');
      return;
    }
    if (savingRef.current) return;

    if (lineItems.length === 0) {
      showNotification('error', 'Please add at least one item to transfer before saving.');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      const res = await api.post('/gtn', {
        gtnNumber,
        date: gtnDate,
        referenceNumber,
        remarks,
        lineItems,
      });

      if (res.data?.success && res.data?.data) {
        const saved = res.data.data;
        setGtnId(saved._id);
        setGtnNumber(saved.gtnNumber);
        setLineItems(saved.lineItems || []);
        setSavedStatus(saved.status || 'Posted');
        setIsSavedRecord(true);
        showNotification('success', res.data.message || `GTN ${saved.gtnNumber} saved!`);
        await fetchItems();
      }
    } catch (err) {
      showNotification(
        'error',
        err.response?.data?.message || 'Failed to save Good Transfer Note'
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleDeleteGtn = async () => {
    if (!isSavedRecord || !gtnId) return;
    const ok = await confirm({
      title: 'Delete Good Transfer Note',
      message: `Delete ${gtnNumber}? This will reverse the location transfers and restore previous location quantities.`,
      icon: 'warning',
    });
    if (!ok) return;

    try {
      const res = await api.delete(`/gtn/${gtnId}`);
      if (res.data?.success) {
        showNotification('success', res.data.message || 'GTN deleted and stock locations restored.');
        await fetchItems();
        handleNewForm();
      }
    } catch (err) {
      showNotification('error', err.response?.data?.message || 'Failed to delete GTN');
    }
  };

  const handleNewForm = () => {
    setGtnId(null);
    setIsSavedRecord(false);
    setSavedStatus('Posted');
    setGtnDate(new Date().toISOString().split('T')[0]);
    setReferenceNumber('');
    setRemarks('');
    setLineItems([]);
    clearEntry();
    fetchNextGtnNumber();
  };

  const openHistoryModal = async () => {
    setShowHistoryModal(true);
    try {
      const res = await api.get('/gtn');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setHistoryList(res.data.data);
      }
    } catch {
      setHistoryList([]);
    }
  };

  const handlePrintGtn = () => {
    const pageStyleId = 'sofast-gtn-print-page-style';
    let styleTag = document.getElementById(pageStyleId);
    if (!styleTag) {
      styleTag = document.createElement('style');
      styleTag.id = pageStyleId;
      document.head.appendChild(styleTag);
    }
    styleTag.innerHTML = `@page { size: A4 portrait; margin: 12mm; }`;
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
      }, 100);
    });
  };

  const loadSavedGtn = (rec, printAfterLoad = false) => {
    setGtnId(rec._id);
    setGtnNumber(rec.gtnNumber);
    setGtnDate(rec.date || '');
    setReferenceNumber(rec.referenceNumber || '');
    setRemarks(rec.remarks || '');
    setLineItems(rec.lineItems || []);
    setSavedStatus(rec.status || 'Posted');
    setIsSavedRecord(true);
    setShowHistoryModal(false);
    if (printAfterLoad) {
      setTimeout(() => handlePrintGtn(), 150);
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
          String(it.barcode || '').toLowerCase().includes(q)
      )
      .slice(0, 80);
  }, [itemsList, itemModalSearch]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return historyList;
    return historyList.filter(
      (h) =>
        String(h.gtnNumber || '').toLowerCase().includes(q) ||
        String(h.referenceNumber || '').toLowerCase().includes(q) ||
        String(h.date || '').toLowerCase().includes(q) ||
        (h.lineItems || []).some((li) => String(li.code || '').toLowerCase().includes(q))
    );
  }, [historyList, historySearch]);

  return (
    <div className="gtn-window-wrapper">
      {/* Title Bar */}
      <div className="gtn-window-titlebar no-print">
        <span className="gtn-titlebar-text">SOFAST POS — Good Transfer Note (GTN)</span>
        <button
          type="button"
          className="gtn-titlebar-btn close"
          onClick={() => navigate('/management')}
          title="Close"
        >
          &#x2715;
        </button>
      </div>

      {/* Classic Navbar */}
      <div className="no-print">
        <ClassicNavbar activeMenu="stock-control" />
      </div>

      {/* Main Content */}
      <div className="gtn-main-content no-print">
        {notification && (
          <div className={`gtn-notification ${notification.type}`}>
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
        <div className="gtn-card">
          <div className="gtn-card-title">
            <span>Good Transfer Note (GTN) Header</span>
            <span className="gtn-card-title-sub">
              {isSavedRecord
                ? `Viewing Saved GTN: ${gtnNumber} (${savedStatus})`
                : 'Transfer stock between locations without changing total item stock'}
            </span>
          </div>

          <div className="gtn-header-body">
            <div className="gtn-field">
              <label htmlFor="gtn-no">GTN Number</label>
              <input id="gtn-no" type="text" className="gtn-input" value={gtnNumber} readOnly />
            </div>

            <div className="gtn-field">
              <label htmlFor="gtn-date">Date</label>
              <input
                id="gtn-date"
                type="date"
                className="gtn-input"
                value={gtnDate}
                disabled={isSavedRecord}
                onChange={(e) => setGtnDate(e.target.value)}
              />
            </div>

            <div className="gtn-field">
              <label htmlFor="gtn-ref">Reference Number (Optional)</label>
              <input
                id="gtn-ref"
                type="text"
                className="gtn-input"
                placeholder="Ref No..."
                value={referenceNumber}
                disabled={isSavedRecord}
                onChange={(e) => setReferenceNumber(e.target.value)}
              />
            </div>

            <div className="gtn-field">
              <label htmlFor="gtn-remarks">Remarks</label>
              <input
                id="gtn-remarks"
                type="text"
                className="gtn-input"
                placeholder="Transfer reason / remarks..."
                value={remarks}
                disabled={isSavedRecord}
                onChange={(e) => setRemarks(e.target.value)}
              />
            </div>

            <button type="button" className="gtn-btn" onClick={openHistoryModal}>
              History ({historyList.length > 0 ? historyList.length : 'View'})
            </button>
          </div>
        </div>

        {/* Item Entry Card */}
        <div className="gtn-card">
          <div className="gtn-card-title">
            <span>Item Entry</span>
            <span className="gtn-card-title-sub">
              Select Item Code or Scan Barcode to view location-wise available stock
            </span>
          </div>

          <div className="gtn-entry-body">
            {/* Row 1 */}
            <div className="gtn-entry-row-1">
              <div className="gtn-field gtn-autocomplete-wrap" ref={autocompleteRef}>
                <label htmlFor="gtn-item-code">Item Code / Barcode</label>
                <div className="gtn-input-group">
                  <input
                    ref={codeInputRef}
                    id="gtn-item-code"
                    type="text"
                    className="gtn-input"
                    placeholder="Enter Item Code..."
                    value={entryItem.code}
                    disabled={isSavedRecord}
                    onChange={(e) => {
                      setEntryItem((p) => ({ ...p, code: e.target.value }));
                      setSuggestionsOpen(true);
                      setActiveSuggestionIdx(0);
                    }}
                    onFocus={() => {
                      setSuggestionsOpen(true);
                    }}
                    onClick={() => {
                      setSuggestionsOpen(true);
                    }}
                    onKeyDown={handleCodeKeyDown}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="gtn-ellipsis-btn"
                    disabled={isSavedRecord}
                    title="Browse Item Master"
                    onClick={() => {
                      if (itemsList.length === 0) fetchItems();
                      setItemModalSearch('');
                      setShowItemModal(true);
                    }}
                  >
                    ...
                  </button>
                </div>

                {suggestionsOpen && itemSuggestions.length > 0 && (
                  <div className="gtn-autocomplete-dropdown">
                    <table className="gtn-autocomplete-table">
                      <thead>
                        <tr>
                          <th>Code</th>
                          <th>Description</th>
                          <th>Location</th>
                          <th style={{ textAlign: 'right' }}>Total Stock</th>
                        </tr>
                      </thead>
                      <tbody>
                        {itemSuggestions.map((it, idx) => (
                          <tr
                            key={it._id || it.code}
                            className={idx === activeSuggestionIdx ? 'active' : ''}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              loadItemLocationBreakdown(it.code);
                            }}
                          >
                            <td style={{ fontWeight: 700 }}>{it.code}</td>
                            <td>{it.description}</td>
                            <td>{it.location || 'Main Store'}</td>
                            <td style={{ textAlign: 'right' }}>
                              {it.quantity !== undefined ? it.quantity : it.stockInHand || 0}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="gtn-field">
                <label>Item Description</label>
                <input
                  type="text"
                  className="gtn-input"
                  value={entryItem.description}
                  readOnly
                  placeholder="Item description loads automatically..."
                />
              </div>

              <div className="gtn-field">
                <label>Total Available Stock</label>
                <input
                  type="text"
                  className="gtn-input gtn-input-num"
                  value={entryItem.itemId ? entryItem.totalStock : ''}
                  readOnly
                  placeholder="0"
                />
              </div>

              <button type="button" className="gtn-btn" onClick={clearEntry} disabled={isSavedRecord}>
                Clear
              </button>
            </div>

            {/* Live Location-Wise Breakdown Pills */}
            {entryItem.itemId && (
              <div className="gtn-loc-pills">
                <span style={{ fontWeight: 700, color: '#0f2a4a' }}>Location-Wise Stock:</span>
                {(entryItem.locationStocks || []).map((ls) => {
                  const effQty = round2(
                    Number(ls.quantity || 0) + getStagedDeltaForLocation(entryItem.code, ls.location)
                  );
                  return (
                    <span key={ls.location} className="gtn-loc-pill">
                      {ls.location}: <strong>{effQty}</strong>
                    </span>
                  );
                })}
                <span className="gtn-loc-pill total">Total: {entryItem.totalStock}</span>
              </div>
            )}

            {/* Row 2: From Location, Available From, To Location, Available To, Transfer Qty, Add Item */}
            <div className="gtn-entry-row-2">
              <div className="gtn-field">
                <label htmlFor="gtn-from-loc">From Location</label>
                <select
                  id="gtn-from-loc"
                  className="gtn-select"
                  value={entryItem.fromLocation}
                  disabled={isSavedRecord || !entryItem.itemId}
                  onChange={(e) => setEntryItem((p) => ({ ...p, fromLocation: e.target.value }))}
                >
                  <option value="">-- Select Source --</option>
                  {(entryItem.locationStocks || []).map((ls) => {
                    const eff = round2(
                      Number(ls.quantity || 0) + getStagedDeltaForLocation(entryItem.code, ls.location)
                    );
                    return (
                      <option key={ls.location} value={ls.location}>
                        {ls.location} ({eff})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="gtn-field">
                <label>Avail. at From</label>
                <input
                  type="text"
                  className="gtn-input gtn-input-num"
                  value={entryItem.fromLocation ? availableFromQty : ''}
                  readOnly
                  placeholder="0"
                />
              </div>

              <div className="gtn-field">
                <label htmlFor="gtn-to-loc">To Location</label>
                <input
                  id="gtn-to-loc"
                  list="gtn-to-loc-list"
                  type="text"
                  className="gtn-input"
                  placeholder="Select / type destination..."
                  value={entryItem.toLocation}
                  disabled={isSavedRecord || !entryItem.itemId}
                  onChange={(e) => setEntryItem((p) => ({ ...p, toLocation: e.target.value }))}
                />
                <datalist id="gtn-to-loc-list">
                  {toLocationOptions.map((loc) => (
                    <option key={loc} value={loc} />
                  ))}
                </datalist>
              </div>

              <div className="gtn-field">
                <label>Avail. at To</label>
                <input
                  type="text"
                  className="gtn-input gtn-input-num"
                  value={entryItem.toLocation ? availableToQty : ''}
                  readOnly
                  placeholder="0"
                />
              </div>

              <div className="gtn-field">
                <label htmlFor="gtn-transfer-qty">Transfer Quantity</label>
                <input
                  ref={qtyInputRef}
                  id="gtn-transfer-qty"
                  type="number"
                  step="any"
                  min="0"
                  className="gtn-input gtn-input-num"
                  placeholder="0"
                  value={entryItem.transferQuantity}
                  disabled={isSavedRecord || !entryItem.itemId}
                  onChange={(e) => setEntryItem((p) => ({ ...p, transferQuantity: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddLineItem();
                    }
                  }}
                />
              </div>

              <button
                type="button"
                className="gtn-btn gtn-btn-success"
                disabled={isSavedRecord}
                onClick={handleAddLineItem}
              >
                + Add Item
              </button>
            </div>
          </div>
        </div>

        {/* GTN Items Table */}
        <div className="gtn-card gtn-table-card">
          <div className="gtn-card-title">
            <span>GTN Transfer Items ({lineItems.length})</span>
            <span className="gtn-card-title-sub">
              Overall item stock remains unchanged — quantities move between locations only
            </span>
          </div>

          <div className="gtn-table-scroll">
            <table className="gtn-table">
              <thead>
                <tr>
                  <th style={{ width: '40px' }}>#</th>
                  <th>Item Code</th>
                  <th>Description</th>
                  <th>From Location</th>
                  <th className="num">Available Stock</th>
                  <th>To Location</th>
                  <th className="num">Current Destination Stock</th>
                  <th className="num">Transfer Quantity</th>
                  <th style={{ width: '80px', textAlign: 'center' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {lineItems.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="gtn-table-empty">
                      No transfer items added yet. Search an Item Code above, select From &amp; To locations, enter Transfer Quantity, and click &quot;+ Add Item&quot;.
                    </td>
                  </tr>
                ) : (
                  lineItems.map((li, idx) => (
                    <tr key={`${li.code}-${li.fromLocation}-${li.toLocation}-${idx}`}>
                      <td>{idx + 1}</td>
                      <td style={{ fontWeight: 700 }}>{li.code}</td>
                      <td>{li.description}</td>
                      <td style={{ fontWeight: 600, color: '#b91c1c' }}>{li.fromLocation}</td>
                      <td className="num">{li.availableSourceBefore}</td>
                      <td style={{ fontWeight: 600, color: '#15803d' }}>{li.toLocation}</td>
                      <td className="num">{li.availableDestBefore}</td>
                      <td className="num" style={{ fontWeight: 700, color: '#1f5fae' }}>
                        {li.transferQuantity}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        {!isSavedRecord ? (
                          <button
                            type="button"
                            className="gtn-row-del-btn"
                            onClick={() => handleRemoveLine(idx)}
                          >
                            Delete
                          </button>
                        ) : (
                          <span style={{ fontSize: '11px', color: '#64748b' }}>Posted</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Bottom Actions & Totals */}
        <div className="gtn-bottom-bar">
          <div className="gtn-bottom-actions">
            <button type="button" className="gtn-btn" onClick={handleNewForm}>
              New
            </button>
            <button
              type="button"
              className="gtn-btn gtn-btn-danger"
              disabled={!isSavedRecord}
              onClick={handleDeleteGtn}
            >
              Delete
            </button>
            <button
              type="button"
              className="gtn-btn"
              disabled={isSavedRecord}
              onClick={handleValidate}
            >
              Validate
            </button>
            <button
              type="button"
              className="gtn-btn gtn-btn-primary"
              disabled={saving || isSavedRecord}
              onClick={handleSaveGtn}
            >
              {saving ? 'Saving...' : isSavedRecord ? 'Saved' : 'Save'}
            </button>
            <button
              type="button"
              className="gtn-btn"
              disabled={lineItems.length === 0}
              onClick={handlePrintGtn}
            >
              Print
            </button>
          </div>

          <div className="gtn-bottom-totals">
            <div className="gtn-total-pill">
              Total Items: <strong>{totals.totalItems}</strong>
            </div>
            <div className="gtn-total-pill highlight">
              Total Transfer Qty: <strong>{totals.totalTransferQty}</strong>
            </div>
          </div>
        </div>
      </div>

      {/* Printable GTN Document */}
      <div className="gtn-print-only">
        <div style={{ textAlign: 'center', borderBottom: '2px solid #000', paddingBottom: '8px', marginBottom: '12px' }}>
          <div style={{ fontSize: '18px', fontWeight: 700 }}>SOFAST (PVT) LTD</div>
          <div style={{ fontSize: '11px' }}>7E, MADDEGODA ROAD, MATHUGAMA | Tel: 034-2210680, 074-0295088</div>
          <div style={{ fontSize: '15px', fontWeight: 700, marginTop: '6px' }}>GOOD TRANSFER NOTE (GTN)</div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '12px' }}>
          <div>
            <div><strong>GTN Number:</strong> {gtnNumber}</div>
            <div><strong>Reference No:</strong> {referenceNumber || '-'}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div><strong>Date:</strong> {gtnDate}</div>
            <div><strong>Status:</strong> {isSavedRecord ? savedStatus : 'Draft'}</div>
          </div>
        </div>
        {remarks && (
          <div style={{ fontSize: '12px', marginBottom: '10px' }}>
            <strong>Remarks:</strong> {remarks}
          </div>
        )}
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
          <thead>
            <tr style={{ background: '#f1f5f9' }}>
              <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'left' }}>#</th>
              <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'left' }}>Item Code</th>
              <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'left' }}>Description</th>
              <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'left' }}>From Location</th>
              <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'left' }}>To Location</th>
              <th style={{ border: '1px solid #000', padding: '5px', textAlign: 'right' }}>Transfer Qty</th>
            </tr>
          </thead>
          <tbody>
            {lineItems.map((li, idx) => (
              <tr key={`${li.code}-${idx}`}>
                <td style={{ border: '1px solid #000', padding: '5px' }}>{idx + 1}</td>
                <td style={{ border: '1px solid #000', padding: '5px', fontWeight: 700 }}>{li.code}</td>
                <td style={{ border: '1px solid #000', padding: '5px' }}>{li.description}</td>
                <td style={{ border: '1px solid #000', padding: '5px' }}>{li.fromLocation}</td>
                <td style={{ border: '1px solid #000', padding: '5px' }}>{li.toLocation}</td>
                <td style={{ border: '1px solid #000', padding: '5px', textAlign: 'right', fontWeight: 700 }}>
                  {li.transferQuantity}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '36px', fontSize: '11px' }}>
          <div>Prepared By: _____________________</div>
          <div>Transferred By: _____________________</div>
          <div>Received By: _____________________</div>
        </div>
      </div>

      {/* Modal: Item Master Lookup */}
      {showItemModal && (
        <div className="gtn-modal-overlay" onClick={() => setShowItemModal(false)}>
          <div className="gtn-modal" onClick={(e) => e.stopPropagation()}>
            <div className="gtn-modal-header">
              <span>Select Item from Item Master</span>
              <button type="button" className="gtn-modal-close" onClick={() => setShowItemModal(false)}>
                ✕
              </button>
            </div>
            <div className="gtn-modal-body">
              <input
                type="text"
                className="gtn-input"
                placeholder="Search by Item Code, Description, or Bar Code..."
                value={itemModalSearch}
                onChange={(e) => setItemModalSearch(e.target.value)}
                autoFocus
              />
              <div style={{ maxHeight: '340px', overflow: 'auto', border: '1px solid #cbd5e1' }}>
                <table className="gtn-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Description</th>
                      <th>Primary Location</th>
                      <th className="num">Total Stock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredModalItems.map((it) => (
                      <tr
                        key={it._id || it.code}
                        style={{ cursor: 'pointer' }}
                        onClick={() => {
                          setShowItemModal(false);
                          loadItemLocationBreakdown(it.code);
                        }}
                      >
                        <td style={{ fontWeight: 700 }}>{it.code}</td>
                        <td>{it.description}</td>
                        <td>{it.location || 'Main Store'}</td>
                        <td className="num">{it.quantity !== undefined ? it.quantity : it.stockInHand || 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="gtn-modal-footer">
              <button type="button" className="gtn-btn" onClick={() => setShowItemModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: GTN History */}
      {showHistoryModal && (
        <div className="gtn-modal-overlay" onClick={() => setShowHistoryModal(false)}>
          <div className="gtn-modal" onClick={(e) => e.stopPropagation()}>
            <div className="gtn-modal-header">
              <span>Good Transfer Note (GTN) History</span>
              <button type="button" className="gtn-modal-close" onClick={() => setShowHistoryModal(false)}>
                ✕
              </button>
            </div>
            <div className="gtn-modal-body">
              <input
                type="text"
                className="gtn-input"
                placeholder="Search by GTN Number, Date, Reference No, or Item Code..."
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                autoFocus
              />
              <div style={{ maxHeight: '350px', overflow: 'auto', border: '1px solid #cbd5e1' }}>
                <table className="gtn-table">
                  <thead>
                    <tr>
                      <th>GTN Number</th>
                      <th>Date</th>
                      <th className="num">Item Count</th>
                      <th>Reference Number</th>
                      <th className="num">Total Transfer Qty</th>
                      <th>Status</th>
                      <th style={{ textAlign: 'center' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredHistory.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="gtn-table-empty">
                          No saved GTNs found.
                        </td>
                      </tr>
                    ) : (
                      filteredHistory.map((h) => (
                        <tr key={h._id || h.gtnNumber}>
                          <td style={{ fontWeight: 700 }}>{h.gtnNumber}</td>
                          <td>{h.date}</td>
                          <td className="num">{h.totalItems || (h.lineItems || []).length}</td>
                          <td>{h.referenceNumber || '-'}</td>
                          <td className="num" style={{ fontWeight: 700 }}>{h.totalTransferQuantity}</td>
                          <td>
                            <span
                              style={{
                                padding: '1px 6px',
                                borderRadius: '3px',
                                fontSize: '11px',
                                fontWeight: 700,
                                background: h.status === 'Deleted' ? '#fee2e2' : '#dcfce7',
                                color: h.status === 'Deleted' ? '#991b1b' : '#166534',
                              }}
                            >
                              {h.status || 'Posted'}
                            </span>
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              type="button"
                              className="gtn-btn"
                              style={{ height: '22px', padding: '0 8px', fontSize: '11px', marginRight: '4px' }}
                              onClick={() => loadSavedGtn(h, false)}
                            >
                              View
                            </button>
                            <button
                              type="button"
                              className="gtn-btn"
                              style={{ height: '22px', padding: '0 8px', fontSize: '11px' }}
                              onClick={() => loadSavedGtn(h, true)}
                            >
                              Print
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="gtn-modal-footer">
              <button type="button" className="gtn-btn" onClick={() => setShowHistoryModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default GoodTransferNote;
