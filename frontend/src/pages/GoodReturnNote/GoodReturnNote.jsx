import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { handleEnterNavigation } from '../../hooks/useEnterKeyNavigation';
import api from '../../services/api';
import { useConfirm } from '../../context/ConfirmContext';
import './GoodReturnNote.css';

/**
 * SOFAST POS — Good Return Note (GREN)
 *
 * Implements the classic Windows ERP Good Return Note form under Stock Control System.
 * Matches the exact UI layout from the legacy VB6 reference:
 *  - Header: GREN No (auto-sequential from 0), Date, GRN selection, Supplier details display text
 *  - Top Table: Return Entry (CODE, DESCRIPTION, PRICE, QUANTITY, DISCOUNT, VALUE, QTY RETURN)
 *  - Middle Section: "Details of the Current G.R.E.N." with buttons: New, Delete, Update, Validate, Save
 *  - Bottom Section: "Details of the G.R.N."
 *
 * Stock Management:
 *  - Deducts sellable inventory (quantity & stockInHand) exactly once upon Save/Update.
 *  - Restores inventory when a return note is Deleted.
 *  - Prevents returning more than the eligible quantity or current sellable stock.
 */
function GoodReturnNote() {
  const navigate = useNavigate();
  const { confirm } = useConfirm();

  // Notification State
  const [notification, setNotification] = useState(null);
  const showNotification = (type, message) => {
    setNotification({ type, message });
    setTimeout(() => {
      setNotification((prev) => (prev?.message === message ? null : prev));
    }, 5000);
  };

  // Confirmation Modal State (for Delete, Validate)
  const [modalState, setModalState] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmAction: null,
    isAlertOnly: false,
  });

  // Top File Menu state
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const fileMenuRef = useRef(null);

  // Form Header State
  const [grenNumber, setGrenNumber] = useState('');
  const [returnDate, setReturnDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [selectedGrnNumber, setSelectedGrnNumber] = useState('');
  const [note, setNote] = useState('');

  // Dropdown Lists
  const [grnList, setGrnList] = useState([]);

  // GRN search box (search GRN history by number, supplier, invoice no or date)
  const [grnSearch, setGrnSearch] = useState('');
  const [grnSearchOpen, setGrnSearchOpen] = useState(false);
  const [grnSearchIndex, setGrnSearchIndex] = useState(0);
  const grnSearchRef = useRef(null);
  const [existingGrenList, setExistingGrenList] = useState([]);

  // Full Data Objects
  const [selectedGrnData, setSelectedGrnData] = useState(null);
  const [currentGrenRecord, setCurrentGrenRecord] = useState(null);
  const [isSavedRecord, setIsSavedRecord] = useState(false);
  const [loading, setLoading] = useState(false);
  // Blocks a second Save while one is running (prevents duplicate return transactions)
  const savingRef = useRef(false);

  // Tables State
  // 1. Top Table: Items available for return entry with user input for qtyReturn
  const [returnEntryLines, setReturnEntryLines] = useState([]);

  // 2. Middle Table: Items in current GREN
  // 3. Bottom Table: Original GRN items
  // Selected row highlight state
  const [selectedTopRow, setSelectedTopRow] = useState(-1);
  const [selectedMidRow, setSelectedMidRow] = useState(-1);
  const [selectedBotRow, setSelectedBotRow] = useState(-1);

  // Close menus when clicking outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (fileMenuRef.current && !fileMenuRef.current.contains(e.target)) {
        setFileMenuOpen(false);
      }
      if (grnSearchRef.current && !grnSearchRef.current.contains(e.target)) {
        setGrnSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Fetch initial next GREN number, existing returns, and GRNs on load
  useEffect(() => {
    initNewReturnNote();
    fetchGrnList();
    fetchExistingGrenList();
  }, []);

  /**
   * Initialize a new Good Return Note
   * Requirement 1: Sequential number starts from 0, then 1, 2, 3...
   */
  const initNewReturnNote = async () => {
    // Next number = highest of (server's next number, last saved G.R.E.N. + 1).
    // Never falls back to 0, even if the server is old or one request fails.
    try {
      setLoading(true);
      const [nextRes, listRes] = await Promise.allSettled([
        api.get('/good-returns/next-number'),
        api.get('/good-returns?limit=200'),
      ]);

      let serverNext = 0;
      if (nextRes.status === 'fulfilled' && nextRes.value.data?.success) {
        const d = nextRes.value.data;
        serverNext = parseInt(String(d.grenNumber ?? d.nextNumber ?? d.returnNumber ?? '').replace(/\D/g, ''), 10) || 0;
      }

      let maxSaved = 0;
      if (listRes.status === 'fulfilled' && listRes.value.data?.success) {
        const list = listRes.value.data.data || [];
        setExistingGrenList(list);
        list.forEach((g) => {
          [g.returnNumber, g.grenNumber, g.no].forEach((v) => {
            const n = parseInt(String(v ?? '').replace(/\D/g, ''), 10);
            if (!isNaN(n) && n > maxSaved) maxSaved = n;
          });
        });
      }

      const nextNum = Math.max(serverNext, maxSaved + 1);
      setGrenNumber(String(nextNum));
      if (nextRes.status === 'rejected' && listRes.status === 'rejected') {
        showNotification('error', 'Could not reach the server to get the next G.R.E.N. number.');
      }
    } finally {
      setLoading(false);
    }

    setReturnDate(new Date().toISOString().split('T')[0]);
    setSelectedGrnNumber('');
    setGrnSearch('');
    setGrnSearchOpen(false);
    setNote('');
    setSelectedGrnData(null);
    setCurrentGrenRecord(null);
    setIsSavedRecord(false);
    setReturnEntryLines([]);
    setSelectedTopRow(-1);
    setSelectedMidRow(-1);
    setSelectedBotRow(-1);
  };

  /**
   * Fetch list of available GRNs
   */
  const fetchGrnList = async (supplier = '', invoice = '') => {
    try {
      const params = {};
      if (supplier && supplier !== 'All') params.supplier = supplier;
      if (invoice) params.invoice = invoice;
      const res = await api.get('/good-returns/grns', { params });
      if (res.data && res.data.success) {
        setGrnList(res.data.data || []);
      }
    } catch (err) {
      console.error('Error fetching GRN list:', err);
    }
  };

  /**
   * Fetch list of existing GRENs for dropdown selection
   */
  const fetchExistingGrenList = async () => {
    try {
      const res = await api.get('/good-returns?limit=200');
      if (res.data && res.data.success) {
        setExistingGrenList(res.data.data || []);
      }
    } catch (err) {
      console.error('Error fetching existing GREN list:', err);
    }
  };

  /**
   * Handle GRN Selection from Grn dropdown
   * Loads real items recorded in that GRN and populates Top & Bottom tables
   */
  const handleGrnChange = async (grnNum) => {
    const cleanNum = String(grnNum).trim();
    setSelectedGrnNumber(cleanNum);

    if (!cleanNum) {
        setSelectedGrnData(null);
      setReturnEntryLines([]);
      return;
    }

    try {
      setLoading(true);
      const res = await api.get(`/good-returns/grn/${encodeURIComponent(cleanNum)}`);
      if (res.data && res.data.success && res.data.data) {
        const grnData = res.data.data;
        setSelectedGrnData(grnData);

        // Populate return entry lines for top table
        const lines = (grnData.lineItems || []).map((li) => {
          const originalQty = Number(li.quantity !== undefined ? li.quantity : li.qty || 0);
          const alreadyReturned = Number(li.alreadyReturnedQty || 0);
          const eligibleQty = Math.max(0, Math.round((originalQty - alreadyReturned) * 100) / 100);
          const price = Number(li.unitPrice !== undefined ? li.unitPrice : li.price || 0);
          const discount = Number(li.discount || 0);
          const originalValue = Number(li.totalValue !== undefined ? li.totalValue : li.value || 0);

          return {
            code: li.code || li.itemCode || '',
            description: li.description || '',
            price,
            quantity: originalQty,
            discount,
            value: originalValue,
            qtyReturn: '', // user will enter this
            alreadyReturnedQty: alreadyReturned,
            eligibleReturnQty: eligibleQty,
            currentStock: Number(li.currentStock || 0),
            locationCode: li.locationCode || 'MAIN',
          };
        });

        setReturnEntryLines(lines);
      } else {
        showNotification('error', `Failed to load details for GRN ${cleanNum}`);
      }
    } catch (err) {
      console.error('Error fetching GRN details:', err);
      showNotification('error', err.response?.data?.message || `GRN ${cleanNum} not found`);
    } finally {
      setLoading(false);
    }
  };

  const formatGrnDate = (d) => {
    if (!d) return '';
    const dt = new Date(d);
    return Number.isNaN(dt.getTime()) ? '' : dt.toISOString().split('T')[0];
  };

  // GRN history filtered by the search text (GRN no, supplier, invoice no, date)
  const filteredGrnList = useMemo(() => {
    const q = grnSearch.trim().toLowerCase();
    const list = !q || q === String(selectedGrnNumber).toLowerCase()
      ? grnList
      : grnList.filter((g) => {
          const hay = [
            g.grnNumber,
            g.no,
            g.supplierCode,
            g.supplierName,
            g.supplierInvoiceNo,
            formatGrnDate(g.date),
          ].join(' ').toLowerCase();
          return q.split(/\s+/).every((part) => hay.includes(part));
        });
    return list.slice(0, 100);
  }, [grnList, grnSearch, selectedGrnNumber]);

  const selectGrnFromSearch = (g) => {
    if (!g) return;
    const gNum = String(g.grnNumber !== undefined ? g.grnNumber : g.no);
    if (g.isFullyReturned) {
      showNotification('info', `GRN ${gNum} is already fully returned.`);
    }
    setGrnSearch(gNum);
    setGrnSearchOpen(false);
    handleGrnChange(gNum);
  };

  const handleGrnSearchKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      setGrnSearchOpen(true);
      setGrnSearchIndex((i) => Math.min(i + 1, Math.max(0, filteredGrnList.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      setGrnSearchIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const exact = grnList.find((g) => String(g.grnNumber) === grnSearch.trim() || String(g.no) === grnSearch.trim());
      selectGrnFromSearch(exact || filteredGrnList[grnSearchIndex]);
    } else if (e.key === 'Escape') {
      setGrnSearchOpen(false);
    }
  };

  /**
   * Handle selecting an existing GREN from Gren dropdown
   */
  const handleGrenSelect = async (gNum) => {
    const cleanNum = String(gNum).trim();
    if (!cleanNum) return;

    // Check if this matches a saved GREN
    const exists = existingGrenList.find(
      (e) => String(e.returnNumber) === cleanNum || String(e.grenNumber) === cleanNum || String(e.no) === cleanNum
    );

    if (!exists) {
      // User typed a custom or new number
      setGrenNumber(cleanNum);
      setIsSavedRecord(false);
      setCurrentGrenRecord(null);
      return;
    }

    await loadSavedGren(cleanNum);
  };

  // Open a saved return note: header, its linked GRN and its own return quantities
  const loadSavedGren = async (cleanNum, { quiet = false } = {}) => {
    try {
      setLoading(true);
      const res = await api.get(`/good-returns/${encodeURIComponent(cleanNum)}`);
      if (res.data && res.data.success && res.data.data) {
        const record = res.data.data;
        setCurrentGrenRecord(record);
        setIsSavedRecord(true);
        setGrenNumber(String(record.returnNumber || record.grenNumber || record.no));
        if (record.date) {
          setReturnDate(new Date(record.date).toISOString().split('T')[0]);
        }
        setNote(record.note || record.remarks || '');

        const linkedGrn = String(record.grnReference || record.grnNumber || '');
        setSelectedGrnNumber(linkedGrn);
        setGrnSearch(linkedGrn);

        // Fetch GRN details to populate bottom table and baseline
        if (linkedGrn) {
          const grnRes = await api.get(`/good-returns/grn/${encodeURIComponent(linkedGrn)}?excludeGrenNumber=${encodeURIComponent(cleanNum)}`);
          if (grnRes.data && grnRes.data.success && grnRes.data.data) {
            const grnData = grnRes.data.data;
            setSelectedGrnData(grnData);

            // Pre-fill top table with the saved returned quantities
            const savedItemsMap = new Map();
            (record.lineItems || []).forEach((li) => {
              const code = String(li.itemCode || li.code || '').trim().toLowerCase();
              savedItemsMap.set(code, Number(li.qtyReturn !== undefined ? li.qtyReturn : li.returnQuantity || 0));
            });

            const lines = (grnData.lineItems || []).map((li) => {
              const originalQty = Number(li.quantity !== undefined ? li.quantity : li.qty || 0);
              const alreadyReturned = Number(li.alreadyReturnedQty || 0);
              const eligibleQty = Math.max(0, Math.round((originalQty - alreadyReturned) * 100) / 100);
              const price = Number(li.unitPrice !== undefined ? li.unitPrice : li.price || 0);
              const discount = Number(li.discount || 0);
              const originalValue = Number(li.totalValue !== undefined ? li.totalValue : li.value || 0);
              const codeKey = String(li.code || li.itemCode || '').trim().toLowerCase();
              const savedQty = savedItemsMap.get(codeKey);

              return {
                code: li.code || li.itemCode || '',
                description: li.description || '',
                price,
                quantity: originalQty,
                discount,
                value: originalValue,
                qtyReturn: savedQty !== undefined ? String(savedQty) : '',
                alreadyReturnedQty: alreadyReturned,
                eligibleReturnQty: eligibleQty, // GRN details were loaded excluding this note, so its own qty is already inside eligibleQty
                // this note's qty is already out of stock, so it can be kept on update
                currentStock: Number(li.currentStock || 0) + (savedQty || 0),
                locationCode: li.locationCode || 'MAIN',
              };
            });

            setReturnEntryLines(lines);
          }
        }

        if (!quiet) showNotification('info', `Loaded Good Return Note #${cleanNum}`);
      }
    } catch (err) {
      console.error('Error fetching GREN details:', err);
      showNotification('error', err.response?.data?.message || `Failed to load GREN #${cleanNum}`);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Handle user typing in QTY RETURN column in Top Table
   */
  const handleQtyReturnChange = (index, value) => {
    if (value !== '' && Number(value) < 0) return;
    setReturnEntryLines((prev) => {
      const updated = [...prev];
      const target = { ...updated[index] };
      target.qtyReturn = value;
      updated[index] = target;
      return updated;
    });
  };

  /**
   * Derive items to show in Middle Table ("Details of the Current G.R.E.N.")
   * Shows active staged return lines if new, or saved lines if record is saved.
   */
  // Saved return lines whose item is not in the linked GRN (older imported notes)
  const savedLinesNotInGrn = useMemo(() => {
    if (!isSavedRecord || !currentGrenRecord || !Array.isArray(currentGrenRecord.lineItems)) return [];
    const grnCodes = new Set(returnEntryLines.map((l) => String(l.code).trim().toLowerCase()));
    return currentGrenRecord.lineItems.filter(
      (li) => !grnCodes.has(String(li.itemCode || li.code || '').trim().toLowerCase())
    );
  }, [isSavedRecord, currentGrenRecord, returnEntryLines]);

  const middleTableItems = useMemo(() => {
    // Staged rows: GRN lines where qtyReturn > 0 (one row per GRN line, so no duplicates)
    const staged = returnEntryLines
      .map((line, srcIndex) => ({ line, srcIndex }))
      .filter(({ line }) => {
        const q = parseFloat(line.qtyReturn);
        return !isNaN(q) && q > 0;
      })
      .map(({ line, srcIndex }) => {
        const q = parseFloat(line.qtyReturn);
        const lineVal = Math.round(q * line.price * (1 - line.discount / 100) * 100) / 100;
        return {
          srcIndex,
          code: line.code,
          description: line.description,
          price: line.price,
          quantity: line.quantity,
          discount: line.discount,
          value: lineVal,
          qtyReturn: q,
        };
      });

    // Saved lines that cannot be matched to the GRN are shown read-only
    const unmatched = savedLinesNotInGrn.map((li) => ({
      code: li.itemCode || li.code || '',
      description: li.description || '',
      price: Number(li.unitPrice !== undefined ? li.unitPrice : li.price || 0),
      quantity: Number(li.quantity !== undefined ? li.quantity : li.qty || 0),
      discount: Number(li.discount || 0),
      value: Number(li.totalValue !== undefined ? li.totalValue : li.value || 0),
      qtyReturn: Number(li.qtyReturn !== undefined ? li.qtyReturn : li.returnQuantity || 0),
      notInGrn: true,
    }));

    return [...staged, ...unmatched].map((r, idx) => ({ ...r, no: idx + 1 }));
  }, [returnEntryLines, savedLinesNotInGrn]);

  // Header details of the selected GRN (supplier, invoice, total)
  const grnInfo = useMemo(() => {
    const rec = isSavedRecord ? currentGrenRecord : null;
    const g = selectedGrnData || {};
    return {
      supplierName: rec?.supplierName || g.supplierName || '',
      supplierCode: rec?.supplierCode || g.supplierCode || '',
      invoiceNo: g.supplierInvoiceNo || '',
      grnDate: formatGrnDate(g.date || g.grnDate || g.createdAt),
      total: g.totalValue !== undefined && g.totalValue !== null && g.totalValue !== '' ? Number(g.totalValue) : null,
    };
  }, [isSavedRecord, currentGrenRecord, selectedGrnData]);

  // Qty Return is over the returnable qty (or the stock on hand)
  const qtyReturnError = (row) => {
    const q = parseFloat(row.qtyReturn);
    if (isNaN(q) || q <= 0) return '';
    if (q > row.eligibleReturnQty) return `Max returnable from this GRN is ${row.eligibleReturnQty}`;
    if (q > row.currentStock) return `Only ${row.currentStock} in stock`;
    return '';
  };
  const hasQtyErrors = returnEntryLines.some((r) => qtyReturnError(r));

  const currentTotals = useMemo(
    () =>
      middleTableItems.reduce(
        (acc, r) => ({ qty: acc.qty + Number(r.qtyReturn || 0), value: acc.value + Number(r.value || 0) }),
        { qty: 0, value: 0 }
      ),
    [middleTableItems]
  );

  // Take a line out of the current G.R.E.N. (nothing is saved until Save / Update)
  const removeReturnLine = (srcIndex) => {
    if (srcIndex === undefined || srcIndex < 0) return;
    handleQtyReturnChange(srcIndex, '');
    setSelectedMidRow(-1);
  };

  /**
   * Delete button: removes the selected line from an unsaved return,
   * or deletes the whole saved return note (stock restored by the backend).
   */
  const handleDeleteButton = () => {
    if (isSavedRecord) {
      handleDeletePrompt();
      return;
    }
    const row = middleTableItems[selectedMidRow];
    if (!row) {
      showNotification('info', 'Select a line in "Details of the Current G.R.E.N." to remove it.');
      return;
    }
    if (row.srcIndex === undefined) {
      showNotification('info', `Item ${row.code} is part of the saved note and cannot be removed here.`);
      return;
    }
    removeReturnLine(row.srcIndex);
    showNotification('info', `Item ${row.code} removed from this return.`);
  };

  /**
   * Derive items to show in Bottom Table ("Details of the G.R.N.")
   * Shows the original GRN line items with original qty, price, discount, value, and cumulative qty returned.
   */
  const bottomTableItems = useMemo(() => {
    if (!selectedGrnData || !Array.isArray(selectedGrnData.lineItems)) {
      return [];
    }

    return selectedGrnData.lineItems.map((li, idx) => ({
      no: idx + 1,
      code: li.code || li.itemCode || '',
      description: li.description || '',
      price: Number(li.unitPrice !== undefined ? li.unitPrice : li.price || 0),
      quantity: Number(li.quantity !== undefined ? li.quantity : li.qty || 0),
      discount: Number(li.discount || 0),
      value: Number(li.totalValue !== undefined ? li.totalValue : li.value || 0),
      qtyReturn: Number(li.alreadyReturnedQty || 0),
    }));
  }, [selectedGrnData]);

  /**
   * Action: Validate Button
   * Pre-flight checks without modifying inventory
   */
  const handleValidate = async () => {
    if (!selectedGrnNumber) {
      showNotification('error', 'Please select a GRN first.');
      return;
    }

    const validLines = returnEntryLines.filter((l) => {
      const q = parseFloat(l.qtyReturn);
      return !isNaN(q) && q > 0;
    });

    if (validLines.length === 0) {
      showNotification('error', 'Please enter a return quantity (QTY RETURN > 0) for at least one item.');
      return;
    }

    try {
      setLoading(true);
      const payload = {
        grnNumber: selectedGrnNumber,
        lineItems: validLines.map((l) => ({
          code: l.code,
          itemCode: l.code,
          qtyReturn: parseFloat(l.qtyReturn),
        })),
      };

      const res = await api.post('/good-returns/validate', payload);
      if (res.data && res.data.success) {
        setModalState({
          isOpen: true,
          title: 'G.R.E.N. Validation Result',
          message: `${res.data.message}\n\nAll items belong to GRN ${selectedGrnNumber}, quantities are within eligible limits, and current sellable inventory is confirmed. Ready to Save.`,
          isAlertOnly: true,
          confirmAction: null,
        });
      }
    } catch (err) {
      const errMsg = err.response?.data?.message || 'Validation failed. Please check quantities.';
      setModalState({
        isOpen: true,
        title: 'Validation Warning',
        message: errMsg,
        isAlertOnly: true,
        confirmAction: null,
      });
    } finally {
      setLoading(false);
    }
  };

  /**
   * Action: Save Button
   * Removes returned goods from sellable stock exactly once and saves GREN
   */
  const handleSave = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      await doSave();
    } finally {
      savingRef.current = false;
    }
  };

  const doSave = async () => {
    if (isSavedRecord) {
      showNotification('info', `Good Return Note #${grenNumber} is already saved. Use Update to modify it.`);
      return;
    }

    if (!grenNumber || !grenNumber.trim()) {
      showNotification('error', 'Good Return Note (GREN) Number is required.');
      return;
    }

    if (!selectedGrnNumber) {
      showNotification('error', 'Please select a Goods Received Note (GRN).');
      return;
    }

    const itemsToSave = returnEntryLines.filter((l) => {
      const q = parseFloat(l.qtyReturn);
      return !isNaN(q) && q > 0;
    });

    if (itemsToSave.length === 0) {
      showNotification('error', 'Please enter a return quantity (QTY RETURN > 0) for at least one item.');
      return;
    }

    const confirmed = await confirm({
      title: 'SOFAST POS - Save Good Return Note',
      message: `Save Good Return Note #${grenNumber} for GRN ${selectedGrnNumber}?\n\n${itemsToSave.length} item(s) will be removed from stock and returned to the supplier.`,
      icon: 'question',
      defaultFocus: 'yes',
    });
    if (!confirmed) return;

    // Client-side quick check on eligible quantity
    for (const item of itemsToSave) {
      const q = parseFloat(item.qtyReturn);
      if (q > item.eligibleReturnQty) {
        showNotification(
          'error',
          `Item '${item.code}': Return quantity (${q}) exceeds eligible return quantity (${item.eligibleReturnQty})`
        );
        return;
      }
      if (q > item.currentStock) {
        showNotification(
          'error',
          `Item '${item.code}': Insufficient current sellable stock in inventory (Available: ${item.currentStock})`
        );
        return;
      }
    }

    try {
      setLoading(true);
      const payload = {
        grenNumber: grenNumber.trim(),
        returnNumber: grenNumber.trim(),
        no: !isNaN(Number(grenNumber)) ? Number(grenNumber) : 0,
        date: returnDate,
        grnNumber: selectedGrnNumber,
        grnReference: selectedGrnNumber,
        supplierCode: selectedGrnData?.supplierCode || '',
        supplierName: selectedGrnData?.supplierName || '',
        note: note.trim(),
        remarks: note.trim(),
        lineItems: itemsToSave.map((item) => ({
          code: item.code,
          itemCode: item.code,
          description: item.description,
          unitPrice: item.price,
          quantity: item.quantity,
          discount: item.discount,
          qtyReturn: parseFloat(item.qtyReturn),
          locationCode: item.locationCode || 'MAIN',
        })),
      };

      const res = await api.post('/good-returns', payload);
      if (res.data && res.data.success) {
        const finalNo = String(res.data.data?.returnNumber || grenNumber);
        showNotification(
          'success',
          finalNo !== String(grenNumber)
            ? `No. ${grenNumber} was already used, so it was saved as Good Return Note #${finalNo}. Stock deducted.`
            : `Good Return Note #${finalNo} saved successfully and inventory stock deducted.`
        );
        setIsSavedRecord(true);
        setCurrentGrenRecord(res.data.data);

        // Refresh dropdown lists and reopen the saved note (its lines + updated GRN returned qty)
        const savedNo = String(res.data.data?.returnNumber || grenNumber);
        await fetchExistingGrenList();
        await fetchGrnList();
        await loadSavedGren(savedNo, { quiet: true });
      }
    } catch (err) {
      console.error('Error saving Good Return Note:', err);
      showNotification('error', err.response?.data?.message || 'Failed to save Good Return Note');
    } finally {
      setLoading(false);
    }
  };

  /**
   * Action: Update Button
   * Updates an existing GREN and recalculates stock differences safely
   */
  const handleUpdate = async () => {
    if (!isSavedRecord) {
      showNotification('info', 'Please select or save an existing Good Return Note to update.');
      return;
    }

    if (savedLinesNotInGrn.length > 0) {
      showNotification(
        'error',
        `This return note has ${savedLinesNotInGrn.length} item(s) that are not in GRN ${selectedGrnNumber}, so it cannot be edited here.`
      );
      return;
    }

    const itemsToUpdate = returnEntryLines.filter((l) => {
      const q = parseFloat(l.qtyReturn);
      return !isNaN(q) && q > 0;
    });

    if (itemsToUpdate.length === 0) {
      showNotification('error', 'A Good Return Note must have at least one returned item.');
      return;
    }

    try {
      setLoading(true);
      const payload = {
        date: returnDate,
        note: note.trim(),
        remarks: note.trim(),
        lineItems: itemsToUpdate.map((item) => ({
          code: item.code,
          itemCode: item.code,
          description: item.description,
          unitPrice: item.price,
          quantity: item.quantity,
          discount: item.discount,
          qtyReturn: parseFloat(item.qtyReturn),
          locationCode: item.locationCode || 'MAIN',
        })),
      };

      const res = await api.put(`/good-returns/${encodeURIComponent(grenNumber)}`, payload);
      if (res.data && res.data.success) {
        showNotification('success', `Good Return Note #${grenNumber} updated successfully and stock adjusted.`);
        setCurrentGrenRecord(res.data.data);
        await fetchExistingGrenList();
        await fetchGrnList();
        await loadSavedGren(String(grenNumber), { quiet: true });
      }
    } catch (err) {
      console.error('Error updating Good Return Note:', err);
      showNotification('error', err.response?.data?.message || 'Failed to update Good Return Note');
    } finally {
      setLoading(false);
    }
  };

  /**
   * Action: Delete Button
   * Confirms and deletes a saved GREN, safely reversing its stock deductions
   */
  const handleDeletePrompt = async () => {
    if (!isSavedRecord) {
      showNotification('info', 'Delete is only available for saved Good Return Notes.');
      return;
    }

    const confirmed = await confirm({
      title: 'SOFAST POS - Delete Good Return Note',
      message: `Are you sure you want to delete Good Return Note #${grenNumber}?\n\nThis will safely reverse its stock deductions and restore returned items back to sellable inventory.`,
      icon: 'warning',
      defaultFocus: 'no',
    });

    if (confirmed) {
      await executeDelete();
    }
  };

  const executeDelete = async () => {
    setModalState({ isOpen: false, title: '', message: '', confirmAction: null, isAlertOnly: false });

    try {
      setLoading(true);
      const res = await api.delete(`/good-returns/${encodeURIComponent(grenNumber)}`);
      if (res.data && res.data.success) {
        showNotification('success', `Good Return Note #${grenNumber} deleted and returned items restored to inventory.`);
        await fetchExistingGrenList();
        await fetchGrnList();
        await initNewReturnNote();
      }
    } catch (err) {
      console.error('Error deleting Good Return Note:', err);
      showNotification('error', err.response?.data?.message || 'Failed to delete Good Return Note');
    } finally {
      setLoading(false);
    }
  };

  // Shared grid for the three sections (# | Code | Description | Price | Quantity | Discount | Value | Qty Return)
  const GRID_COLS = [
    { key: 'no', label: '#', width: 38, align: 'center' },
    { key: 'code', label: 'Code', width: 130 },
    { key: 'description', label: 'Description' },
    { key: 'price', label: 'Price', width: 100, align: 'right' },
    { key: 'quantity', label: 'Quantity', width: 85, align: 'right' },
    { key: 'discount', label: 'Discount', width: 80, align: 'right' },
    { key: 'value', label: 'Value', width: 115, align: 'right' },
    { key: 'qtyReturn', label: 'Qty Return', width: 110, align: 'right' },
    { key: 'action', label: '', width: 34, align: 'center' },
  ];

  const renderColGroup = () => (
    <colgroup>
      {GRID_COLS.map((c) => (
        <col key={c.key} style={c.width ? { width: c.width } : undefined} />
      ))}
    </colgroup>
  );

  const renderHead = (qtyLabel = 'Qty Return') => (
    <thead>
      <tr>
        {GRID_COLS.map((c) => (
          <th key={c.key} className={c.align ? `align-${c.align}` : ''}>
            {c.key === 'qtyReturn' ? qtyLabel : c.label}
          </th>
        ))}
      </tr>
    </thead>
  );

  // Helper to render empty grid rows to fill table areas
  const renderEmptyRows = (currentCount, targetCount = 6, message = '') => {
    const emptyCount = Math.max(0, targetCount - currentCount);
    const rows = [];
    for (let i = 0; i < emptyCount; i++) {
      rows.push(
        <tr key={`empty-${i}`} className="empty-row">
          {i === 0 && message ? (
            <td colSpan={GRID_COLS.length} className="gren-empty-message">{message}</td>
          ) : (
            GRID_COLS.map((c) => <td key={c.key}>&nbsp;</td>)
          )}
        </tr>
      );
    }
    return rows;
  };

  const fmtMoney = (n) =>
    Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <div className="gren-window-container">
      {/* 1. Window Title Bar */}
      <div className="gren-titlebar">
        <div className="gren-titlebar-left">
          <span className="gren-titlebar-title">G.R.E.N. &mdash; Goods Return to Supplier</span>
        </div>
        <div className="gren-titlebar-controls">
          <button
            type="button"
            className="gren-titlebar-btn-close"
            onClick={() => navigate('/management')}
            title="Close"
          >
            &#x2715;
          </button>
        </div>
      </div>

      {/* 2. Standard ERP Menu Bar */}
      <ClassicNavbar activeMenu="stock-control" />

      {/* 3. Action Submenu */}
      <div className="gren-menubar">
        <div className="gren-menu-item" ref={fileMenuRef} onClick={() => setFileMenuOpen(!fileMenuOpen)}>
          File
          {fileMenuOpen && (
            <div className="gren-menu-dropdown" onClick={(e) => e.stopPropagation()}>
              <div
                className="gren-menu-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  initNewReturnNote();
                }}
              >
                <span>New</span>
                <span className="gren-menu-shortcut">Ctrl+N</span>
              </div>
              <div
                className="gren-menu-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  handleSave();
                }}
              >
                <span>Save</span>
                <span className="gren-menu-shortcut">Ctrl+S</span>
              </div>
              <div
                className="gren-menu-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  handleValidate();
                }}
              >
                <span>Validate</span>
              </div>
              <div className="gren-menu-separator" />
              <div
                className="gren-menu-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  navigate('/grn');
                }}
              >
                <span>Good Receive Note (GRN)</span>
              </div>
              <div
                className="gren-menu-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  navigate('/damage');
                }}
              >
                <span>Damage</span>
              </div>
              <div className="gren-menu-separator" />
              <div
                className="gren-menu-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  navigate('/management');
                }}
              >
                <span>Exit</span>
              </div>
            </div>
          )}
        </div>
        {isSavedRecord ? (
          <span className="gren-status-chip saved">Saved G.R.E.N. #{grenNumber} &mdash; edit Qty Return and press Update</span>
        ) : (
          <span className="gren-status-chip new">New G.R.E.N. #{grenNumber}</span>
        )}
      </div>

      {/* 4. Main Form Body */}
      <div className="gren-form-body" onKeyDown={(e) => handleEnterNavigation(e, { saveButtonSelector: '.btn-save-default' })}>
        {/* Header */}
        <div className="gren-header-box">
          <div className="gren-header-row">
            <div className="gren-field">
              <label className="gren-label">G.R.E.N. No</label>
              <select
                className="gren-control gren-input-gren-no"
                value={grenNumber}
                onChange={(e) => handleGrenSelect(e.target.value)}
                title="Next number is generated automatically. Pick a saved G.R.E.N. to open it."
              >
                {/* Always include current GREN number */}
                {!existingGrenList.some((n) => String(n.returnNumber || n.no) === String(grenNumber)) && (
                  <option value={grenNumber}>{grenNumber}</option>
                )}
                {existingGrenList.map((g) => {
                  const num = String(g.returnNumber || g.grenNumber || g.no);
                  return (
                    <option key={g._id || num} value={num}>
                      {num}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="gren-field">
              <label className="gren-label">Date</label>
              <input
                type="date"
                className="gren-control gren-date-input"
                value={returnDate}
                onChange={(e) => setReturnDate(e.target.value)}
              />
            </div>

            <div className="gren-field gren-field-grow">
              <label className="gren-label">GRN Search</label>
              <div className="gren-grn-search" ref={grnSearchRef}>
                <input
                  type="text"
                  className="gren-control gren-grn-search-input"
                  placeholder="Search GRN no / supplier / supplier invoice no..."
                  value={grnSearch}
                  onChange={(e) => {
                    setGrnSearch(e.target.value);
                    setGrnSearchOpen(true);
                    setGrnSearchIndex(0);
                  }}
                  onFocus={(e) => {
                    setGrnSearchOpen(true);
                    e.target.select();
                  }}
                  onClick={() => setGrnSearchOpen(true)}
                  onKeyDown={handleGrnSearchKeyDown}
                  title="Type a GRN number, supplier name or supplier invoice number, then pick from the list"
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="gren-grn-search-btn"
                  tabIndex={-1}
                  onClick={() => {
                    fetchGrnList();
                    setGrnSearchOpen((o) => !o);
                  }}
                  title="Show GRN history"
                >
                  &#9660;
                </button>
                {grnSearchOpen && (
                  <div className="gren-grn-search-panel">
                    <table>
                      <thead>
                        <tr>
                          <th>GRN No</th>
                          <th>Date</th>
                          <th>Supplier</th>
                          <th>Invoice No</th>
                          <th className="align-right">Total</th>
                          <th className="align-right">Recv / Ret</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredGrnList.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="gren-grn-search-empty">No GRN found</td>
                          </tr>
                        ) : (
                          filteredGrnList.map((g, i) => {
                            const gNum = String(g.grnNumber !== undefined ? g.grnNumber : g.no);
                            return (
                              <tr
                                key={g._id || gNum}
                                className={`${i === grnSearchIndex ? 'active' : ''} ${g.isFullyReturned ? 'returned' : ''}`}
                                onMouseEnter={() => setGrnSearchIndex(i)}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  selectGrnFromSearch(g);
                                }}
                              >
                                <td><strong>{gNum}</strong></td>
                                <td>{formatGrnDate(g.date)}</td>
                                <td>{g.supplierName || g.supplierCode || '-'}</td>
                                <td>{g.supplierInvoiceNo || '-'}</td>
                                <td className="align-right">{fmtMoney(g.totalValue)}</td>
                                <td className="align-right">
                                  {g.totalReceived} / {g.totalReturned}
                                  {g.isFullyReturned ? ' (all returned)' : ''}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Selected supplier / GRN information */}
          <div className="gren-info-row">
            <div className="gren-info-item gren-info-wide">
              <span className="gren-info-label">Supplier Name</span>
              <span className="gren-info-value">{grnInfo.supplierName || '—'}</span>
            </div>
            <div className="gren-info-item">
              <span className="gren-info-label">Supplier Code</span>
              <span className="gren-info-value">{grnInfo.supplierCode || '—'}</span>
            </div>
            <div className="gren-info-item">
              <span className="gren-info-label">Supplier Invoice No</span>
              <span className="gren-info-value">{grnInfo.invoiceNo || '—'}</span>
            </div>
            <div className="gren-info-item">
              <span className="gren-info-label">Original GRN</span>
              <span className="gren-info-value">
                {selectedGrnNumber || '—'}
                {selectedGrnNumber && grnInfo.grnDate ? ` (${grnInfo.grnDate})` : ''}
              </span>
            </div>
            <div className="gren-info-item gren-info-total">
              <span className="gren-info-label">Original GRN Total</span>
              <span className="gren-info-value">{grnInfo.total !== null ? `Rs. ${fmtMoney(grnInfo.total)}` : '—'}</span>
            </div>
          </div>

          <div className="gren-header-row" style={{ marginTop: '6px' }}>
            <div className="gren-field gren-field-grow">
              <label className="gren-label">Note (Optional)</label>
              <input
                type="text"
                className="gren-control"
                style={{ flex: 1, minWidth: 0 }}
                placeholder="Optional note / remarks..."
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Section 1: Items in Selected GRN (enter Qty Return here) */}
        <div className="gren-section gren-section-top">
          <div className="gren-section-bar">
            <span className="gren-section-heading">Items in Selected GRN</span>
            <span className="gren-section-hint">
              Type the quantity to send back in <strong>Qty Return</strong>. Stock changes only when you Save.
            </span>
          </div>
          <div className="gren-table-container">
            <div className="gren-table-scroll-area">
              <table className="gren-grid-table">
                {renderColGroup()}
                {renderHead()}
                <tbody>
                  {returnEntryLines.length > 0 ? (
                    returnEntryLines.map((row, idx) => {
                      const err = qtyReturnError(row);
                      const fullyReturned = row.eligibleReturnQty <= 0;
                      return (
                        <tr
                          key={`${row.code}-${idx}`}
                          className={`${selectedTopRow === idx ? 'selected' : ''} ${fullyReturned ? 'fully-returned' : ''}`}
                          onClick={() => setSelectedTopRow(idx)}
                        >
                          <td className="align-center">{idx + 1}</td>
                          <td title={row.code}>{row.code}</td>
                          <td title={row.description}>{row.description}</td>
                          <td className="align-right">{fmtMoney(row.price)}</td>
                          <td className="align-right">{row.quantity}</td>
                          <td className="align-right">{row.discount}%</td>
                          <td className="align-right">{fmtMoney(row.value)}</td>
                          <td className="align-right gren-qty-cell">
                            <input
                              type="number"
                              step="any"
                              min="0"
                              max={row.eligibleReturnQty}
                              className={`gren-cell-input ${err ? 'invalid' : ''}`}
                              value={row.qtyReturn}
                              onChange={(e) => handleQtyReturnChange(idx, e.target.value)}
                              onFocus={() => setSelectedTopRow(idx)}
                              placeholder={fullyReturned ? 'returned' : `max ${row.eligibleReturnQty}`}
                              disabled={fullyReturned && !row.qtyReturn}
                              title={err || `Returnable: ${row.eligibleReturnQty} | Already returned: ${row.alreadyReturnedQty} | In stock: ${row.currentStock}`}
                            />
                          </td>
                          <td className="align-center gren-row-flag" title={err}>
                            {err ? '!' : ''}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    renderEmptyRows(0, 4, 'Search and select a GRN above to load its items.')
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Section 2: Details of the Current G.R.E.N. */}
        <div className="gren-section gren-section-mid">
          <div className="gren-section-bar">
            <span className="gren-section-heading">Details of the Current G.R.E.N.</span>
            <div className="gren-buttons-group">
              <button type="button" className="gren-btn" onClick={initNewReturnNote} disabled={loading}>
                New
              </button>
              <button
                type="button"
                className="gren-btn gren-btn-danger"
                onClick={handleDeleteButton}
                disabled={loading || (!isSavedRecord && middleTableItems.length === 0)}
                title={isSavedRecord ? 'Delete this saved return note (stock is restored)' : 'Remove the selected line from this return'}
              >
                Delete
              </button>
              <button type="button" className="gren-btn" onClick={handleUpdate} disabled={!isSavedRecord || loading}>
                Update
              </button>
              <button type="button" className="gren-btn" onClick={handleValidate} disabled={loading}>
                Validate
              </button>
              <button
                type="button"
                className="gren-btn gren-btn-primary btn-save-default"
                onClick={handleSave}
                disabled={isSavedRecord || loading}
              >
                Save
              </button>
            </div>
          </div>
          <div className="gren-table-container">
            <div className="gren-table-scroll-area">
              <table className="gren-grid-table">
                {renderColGroup()}
                {renderHead()}
                <tbody>
                  {middleTableItems.length > 0 ? (
                    middleTableItems.map((row, idx) => (
                      <tr
                        key={`${row.code}-${idx}`}
                        className={`${selectedMidRow === idx ? 'selected' : ''} ${row.notInGrn ? 'not-in-grn' : ''}`}
                        onClick={() => setSelectedMidRow(idx)}
                        title={row.notInGrn ? `Saved line - item not found in GRN ${selectedGrnNumber}` : undefined}
                      >
                        <td className="align-center">{idx + 1}</td>
                        <td title={row.code}>{row.code}</td>
                        <td title={row.description}>{row.description}</td>
                        <td className="align-right">{fmtMoney(row.price)}</td>
                        <td className="align-right">{row.quantity}</td>
                        <td className="align-right">{row.discount}%</td>
                        <td className="align-right">{fmtMoney(row.value)}</td>
                        <td className="align-right gren-strong">{row.qtyReturn}</td>
                        <td className="align-center">
                          {row.srcIndex !== undefined && (
                            <button
                              type="button"
                              className="gren-row-remove"
                              tabIndex={-1}
                              title={`Remove ${row.code} from this return`}
                              onClick={(e) => {
                                e.stopPropagation();
                                removeReturnLine(row.srcIndex);
                              }}
                            >
                              &#x2715;
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  ) : (
                    renderEmptyRows(0, 4, 'No items in this return yet.')
                  )}
                </tbody>
              </table>
            </div>
            <div className="gren-table-footer">
              <span>Items: <strong>{middleTableItems.length}</strong></span>
              <span>Total Qty Return: <strong>{currentTotals.qty}</strong></span>
              <span className="gren-footer-total">
                Return Value: <strong>Rs. {fmtMoney(currentTotals.value)}</strong>
              </span>
              {hasQtyErrors && <span className="gren-footer-error">Some Qty Return values are over the limit</span>}
            </div>
          </div>
        </div>

        {/* Section 3: Details of the G.R.N. */}
        <div className="gren-section gren-section-bot">
          <div className="gren-section-bar">
            <span className="gren-section-heading">Details of the G.R.N.</span>
            <span className="gren-section-hint">
              Original GRN {selectedGrnNumber ? `#${selectedGrnNumber}` : ''} (read only) &mdash; Qty Return shows what was already returned
              {isSavedRecord ? ' by other return notes' : ''}.
            </span>
          </div>
          <div className="gren-table-container">
            <div className="gren-table-scroll-area">
              <table className="gren-grid-table">
                {renderColGroup()}
                {renderHead('Qty Returned')}
                <tbody>
                  {bottomTableItems.length > 0 ? (
                    bottomTableItems.map((row, idx) => (
                      <tr
                        key={`${row.code}-${idx}`}
                        className={selectedBotRow === idx ? 'selected' : ''}
                        onClick={() => setSelectedBotRow(idx)}
                      >
                        <td className="align-center">{idx + 1}</td>
                        <td title={row.code}>{row.code}</td>
                        <td title={row.description}>{row.description}</td>
                        <td className="align-right">{fmtMoney(row.price)}</td>
                        <td className="align-right">{row.quantity}</td>
                        <td className="align-right">{row.discount}%</td>
                        <td className="align-right">{fmtMoney(row.value)}</td>
                        <td className="align-right">{row.qtyReturn}</td>
                        <td></td>
                      </tr>
                    ))
                  ) : (
                    renderEmptyRows(0, 4)
                  )}
                </tbody>
              </table>
            </div>
            {bottomTableItems.length > 0 && (
              <div className="gren-table-footer">
                <span>Lines: <strong>{bottomTableItems.length}</strong></span>
                <span>
                  Received Qty: <strong>{bottomTableItems.reduce((a, r) => a + r.quantity, 0)}</strong>
                </span>
                <span className="gren-footer-total">
                  GRN Total: <strong>Rs. {fmtMoney(grnInfo.total !== null ? grnInfo.total : bottomTableItems.reduce((a, r) => a + r.value, 0))}</strong>
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Floating Notification */}
      {notification && (
        <div className={`gren-notification ${notification.type}`}>
          {notification.type === 'success' && <span>&#10004;</span>}
          {notification.type === 'error' && <span>&#9888;</span>}
          {notification.type === 'info' && <span>&#8505;</span>}
          <span>{notification.message}</span>
        </div>
      )}

      {/* Classic Windows Modal Dialog */}
      {modalState.isOpen && (
        <div className="gren-modal-overlay">
          <div className="gren-modal-window">
            <div className="gren-modal-titlebar">
              <span>{modalState.title}</span>
              <button
                type="button"
                className="gren-modal-close-btn"
                onClick={() => setModalState({ isOpen: false, title: '', message: '', confirmAction: null, isAlertOnly: false })}
              >
                &#x2715;
              </button>
            </div>
            <div className="gren-modal-content">
              <pre style={{ margin: 0, fontFamily: 'inherit', whiteSpace: 'pre-wrap', fontSize: 11 }}>
                {modalState.message}
              </pre>
            </div>
            <div className="gren-modal-actions">
              {modalState.isAlertOnly ? (
                <button
                  type="button"
                  className="gren-btn btn-save-default"
                  onClick={() => setModalState({ isOpen: false, title: '', message: '', confirmAction: null, isAlertOnly: false })}
                >
                  OK
                </button>
              ) : (
                <div style={{ display: 'flex', gap: '16px', justifyContent: 'center', width: '100%' }}>
                  <button
                    type="button"
                    className="gren-btn btn-save-default"
                    onClick={modalState.confirmAction}
                    autoFocus
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    className="gren-btn"
                    onClick={() => setModalState({ isOpen: false, title: '', message: '', confirmAction: null, isAlertOnly: false })}
                  >
                    No
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default GoodReturnNote;
