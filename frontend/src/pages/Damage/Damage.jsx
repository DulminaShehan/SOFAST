import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import { useConfirm } from '../../context/ConfirmContext';
import { handleEnterNavigation } from '../../hooks/useEnterKeyNavigation';
import api from '../../services/api';
import './Damage.css';

/**
 * SOFAST POS — Damage Note (Stock Damage)
 * Blue & white desktop ERP form under Stock Control.
 *  - Header: Date, Supplier (Supplier Master), Damage No. + Add a Note / New / Save / Update
 *  - Add Damage Item: Item Code / Barcode, Search, Item Master lookup, Description,
 *    Reference, Quantity, Cost (latest valid GRN purchase cost), Add Item to Table
 *  - Damage Items table (# / Item Code / Description / Reference / Qty / Cost / Value / Action)
 *  - Bottom: Remarks + Total Value
 *
 * Stock is only changed by the backend when a note is saved (or by the difference on Update).
 * Adding rows to the table never touches stock.
 */

const fmtMoney = (n) =>
  Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtQty = (n) => {
  const v = Number(n || 0);
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
};

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

const COST_SOURCE_LABEL = {
  LATEST_GRN: 'Latest GRN',
  LAST_GRN_PRICE: 'Last GRN price',
  AVERAGE_COST: 'Average cost',
  NONE: 'No purchase cost found',
};

const damageNoToInt = (num) => {
  const m = String(num || '').match(/^DMGN-(\d+)$/i);
  return m ? parseInt(m[1], 10) : 0;
};

function Damage() {
  const navigate = useNavigate();
  const { confirm } = useConfirm();

  // Notifications
  const [notification, setNotification] = useState(null);
  const showNotification = (type, message) => {
    setNotification({ type, message });
    setTimeout(() => {
      setNotification((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  };

  // Plain message box (single OK button)
  const showMessage = (title, message, icon = 'info') =>
    confirm({ title: `SOFAST POS - ${title}`, message, icon, okOnly: true });

  // Header State
  const [damageDate, setDamageDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [damageNumber, setDamageNumber] = useState('');
  const [allDamagesList, setAllDamagesList] = useState([]);
  const [isSavedRecord, setIsSavedRecord] = useState(false);
  // Quantities already deducted by the saved record (per item code, upper-case).
  // On Update the backend only deducts the difference, so these count as available.
  const [savedQtyByCode, setSavedQtyByCode] = useState({});

  // Supplier State
  const [selectedSupplier, setSelectedSupplier] = useState(null);
  const [suppliersList, setSuppliersList] = useState([]);
  const [showSupplierModal, setShowSupplierModal] = useState(false);
  const [supplierSearch, setSupplierSearch] = useState('');

  // Remarks (saved as note / remarks)
  const [noteText, setNoteText] = useState('');
  const remarksRef = useRef(null);

  // Damage Items Table State
  const [tableItems, setTableItems] = useState([]);
  const [selectedRowIndex, setSelectedRowIndex] = useState(-1);

  // Line Item Entry Row State
  const [entryItemCode, setEntryItemCode] = useState('');
  const [entryDescription, setEntryDescription] = useState('');
  const [entryReference, setEntryReference] = useState('');
  const [entryQty, setEntryQty] = useState('');
  const [entryCost, setEntryCost] = useState('');
  const [entryAvailableStock, setEntryAvailableStock] = useState(null);
  const [entryCostInfo, setEntryCostInfo] = useState(null); // { source, grnNumber }
  const [entryResolved, setEntryResolved] = useState(false); // item confirmed in Item Master

  // Item Lookup Modal State
  const [showItemModal, setShowItemModal] = useState(false);
  const [itemsList, setItemsList] = useState([]);
  const [itemSearch, setItemSearch] = useState('');
  const [loadingItems, setLoadingItems] = useState(false);
  const [itemModalPage, setItemModalPage] = useState(1);
  const ITEM_MODAL_PAGE_SIZE = 50;

  // Item Code Quick Auto-Suggest Dropdown
  const [itemDropdownOpen, setItemDropdownOpen] = useState(false);
  const [highlightedItemIndex, setHighlightedItemIndex] = useState(-1);
  const itemDropdownRef = useRef(null);

  // Loading and Submitting
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false); // blocks double clicks / double Enter before re-render

  // Input refs for keyboard navigation
  const itemCodeInputRef = useRef(null);
  const referenceInputRef = useRef(null);
  const qtyInputRef = useRef(null);

  // Close dropdown on outside click
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (itemDropdownRef.current && !itemDropdownRef.current.contains(e.target)) {
        setItemDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Fetch next damage number (+ damages list), suppliers, and ALL items on mount
  useEffect(() => {
    fetchNextDamageNumber();
    fetchSuppliers();
    fetchAllItems();
  }, []);

  const fetchAllItems = async () => {
    setLoadingItems(true);
    try {
      const res = await api.get('/items?limit=all');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setItemsList(res.data.data);
      }
    } catch (err) {
      console.warn('Could not fetch items list:', err);
    } finally {
      setLoadingItems(false);
    }
  };

  const fetchDamagesList = async () => {
    try {
      const res = await api.get('/damages?limit=250');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setAllDamagesList(res.data.data);
        return res.data.data;
      }
    } catch (err) {
      console.warn('Could not fetch damages list:', err);
    }
    return null;
  };

  // Next number = the larger of the server's next number and (highest saved number + 1).
  // Never falls back to a hard-coded number.
  const fetchNextDamageNumber = async () => {
    const [nextRes, list] = await Promise.all([
      api.get('/damages/next-number').catch((err) => {
        console.warn('Could not fetch next damage number:', err);
        return null;
      }),
      fetchDamagesList(),
    ]);
    const serverNext = damageNoToInt(nextRes?.data?.data?.damageNumber);
    const maxSaved = (list || []).reduce(
      (mx, d) => Math.max(mx, damageNoToInt(d.damageNumber || d.damageNo)),
      0
    );
    if (!nextRes && !list) {
      showNotification('error', 'Could not get the next Damage No. — check the server connection.');
      return null;
    }
    const nextNo = Math.max(serverNext, maxSaved + 1, 1);
    const num = `DMGN-${String(nextNo).padStart(4, '0')}`;
    setDamageNumber(num);
    setIsSavedRecord(false);
    return num;
  };

  const fetchSuppliers = async () => {
    try {
      const res = await api.get('/suppliers');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setSuppliersList(res.data.data);
      }
    } catch (err) {
      console.warn('Could not fetch suppliers:', err);
    }
  };

  // Load a selected damage record by Damage No
  const handleSelectDamageRecord = async (targetNumber, { quiet = false } = {}) => {
    if (!targetNumber) return;
    try {
      const res = await api.get(`/damages/${encodeURIComponent(targetNumber)}`);
      if (res.data?.success && res.data.data) {
        const record = res.data.data;
        setDamageNumber(record.damageNumber || record.damageNo);
        setIsSavedRecord(true);

        if (record.date) {
          const formattedDate = new Date(record.date).toISOString().split('T')[0];
          setDamageDate(formattedDate);
        }

        if (record.supplierCode || record.supplierName) {
          const match = suppliersList.find(
            (s) => s.code && record.supplierCode && s.code.toLowerCase() === record.supplierCode.toLowerCase()
          );
          setSelectedSupplier(
            match || {
              code: record.supplierCode || '',
              name: record.supplierName || record.supplierCode || '',
            }
          );
        } else {
          setSelectedSupplier(null);
        }

        setNoteText(record.note || record.remarks || '');

        const lines = Array.isArray(record.lineItems) ? record.lineItems : [];
        const mapped = lines.map((li) => ({
          itemCode: li.itemCode || li.code || '',
          description: li.description || '',
          reference: li.reference || '',
          quantity: Number(li.quantity !== undefined ? li.quantity : li.qty || 0),
          cost: Number(li.cost !== undefined ? li.cost : li.unitCost || 0),
        }));
        setTableItems(mapped);
        setSelectedRowIndex(-1);

        const savedMap = {};
        mapped.forEach((li) => {
          const k = li.itemCode.toUpperCase();
          savedMap[k] = (savedMap[k] || 0) + li.quantity;
        });
        setSavedQtyByCode(savedMap);

        clearItemEntryFields();
        if (!quiet) showNotification('info', `Loaded damage record ${record.damageNumber || record.damageNo}`);
      }
    } catch (err) {
      console.error('Failed to load damage record:', err);
      showNotification('error', `Failed to load damage record '${targetNumber}'`);
    }
  };

  // Lookup Item details (cost, description, stock)
  const handleItemLookup = async (codeToLookup) => {
    const cleanCode = (codeToLookup || entryItemCode).trim();
    if (!cleanCode) return;

    // Check local itemsList first for faster canonical resolution
    const lc = cleanCode.toLowerCase();
    const localItem = itemsList.find(
      (i) =>
        i.code?.toLowerCase() === lc ||
        String(i.barcode || '').toLowerCase() === lc ||
        String(i.barCode || '').toLowerCase() === lc
    );

    const lookupTarget = localItem?.code || cleanCode;

    try {
      const res = await api.get(`/damages/item-cost/${encodeURIComponent(lookupTarget)}`);
      if (res.data?.success && res.data.data) {
        const { itemCode, description, purchaseCost, availableStock, supplierCode, costSource, grnNumber } =
          res.data.data;
        setEntryItemCode(itemCode || lookupTarget);
        setEntryDescription(description || localItem?.description || '');
        setEntryCost(
          purchaseCost !== null && purchaseCost !== undefined
            ? Number(purchaseCost).toFixed(2)
            : (localItem?.averageCost ? Number(localItem.averageCost).toFixed(2) : '')
        );
        setEntryCostInfo({ source: costSource || 'NONE', grnNumber: grnNumber || '' });
        setEntryAvailableStock(
          availableStock !== undefined
            ? availableStock
            : (localItem?.quantity !== undefined ? localItem.quantity : localItem?.stockInHand || 0)
        );
        setEntryResolved(true);

        // Do not auto-fill Qty with available stock; default to 1 only when empty
        if (!entryQty) {
          setEntryQty('1');
        }

        // Auto-select supplier if none is selected yet and item has default supplier
        const finalSupplierCode = supplierCode || localItem?.supplierCode || localItem?.suppCode;
        if (!selectedSupplier && finalSupplierCode) {
          const matchedSupp = suppliersList.find(
            (s) => s.code?.toLowerCase() === String(finalSupplierCode).toLowerCase()
          );
          if (matchedSupp) {
            setSelectedSupplier(matchedSupp);
          }
        }

        referenceInputRef.current?.focus();
      }
    } catch (err) {
      console.warn('Item lookup error:', err);
      if (localItem && err.response?.status !== 404) {
        // Fallback to local item if the item-cost route errored (network etc.)
        setEntryItemCode(localItem.code);
        setEntryDescription(localItem.description || '');
        setEntryCost(localItem.averageCost ? Number(localItem.averageCost).toFixed(2) : '');
        setEntryCostInfo({ source: localItem.averageCost ? 'AVERAGE_COST' : 'NONE', grnNumber: '' });
        setEntryAvailableStock(localItem.quantity !== undefined ? localItem.quantity : localItem.stockInHand || 0);
        setEntryResolved(true);
        if (!entryQty) setEntryQty('1');
        referenceInputRef.current?.focus();
      } else {
        showNotification('error', `Item '${cleanCode}' not found in Item Master`);
        setEntryDescription('');
        setEntryCost('');
        setEntryCostInfo(null);
        setEntryAvailableStock(null);
        setEntryResolved(false);
      }
    }
  };

  // Clear single item entry input fields
  const clearItemEntryFields = () => {
    setEntryItemCode('');
    setEntryDescription('');
    setEntryReference('');
    setEntryQty('');
    setEntryCost('');
    setEntryCostInfo(null);
    setEntryAvailableStock(null);
    setEntryResolved(false);
  };

  // Stock that can still be used for this item on this note
  // (current sellable stock + whatever this saved note already deducted).
  const allowedQtyFor = (code) => {
    if (entryAvailableStock === null || entryAvailableStock === undefined) return null;
    const saved = isSavedRecord ? Number(savedQtyByCode[String(code).toUpperCase()] || 0) : 0;
    return round2(Number(entryAvailableStock) + saved);
  };

  // Add validated item row into Table (no stock change here)
  const handleAddLineItem = async () => {
    const cleanCode = entryItemCode.trim();
    if (!cleanCode) {
      showNotification('error', 'Please enter or select an Item Code');
      itemCodeInputRef.current?.focus();
      return;
    }

    if (!entryResolved) {
      showNotification('error', `Select a valid item from Item Master first (press Enter or 🔍 on '${cleanCode}')`);
      itemCodeInputRef.current?.focus();
      return;
    }

    const qtyNum = round2(parseFloat(entryQty));
    if (isNaN(qtyNum) || qtyNum <= 0) {
      showNotification('error', 'Quantity must be greater than zero');
      qtyInputRef.current?.focus();
      qtyInputRef.current?.select();
      return;
    }

    // Total of this item already in the table (all references) + this entry
    const alreadyInTable = tableItems
      .filter((item) => item.itemCode.toLowerCase() === cleanCode.toLowerCase())
      .reduce((sum, item) => sum + Number(item.quantity || 0), 0);
    const allowed = allowedQtyFor(cleanCode);
    if (allowed !== null && round2(alreadyInTable + qtyNum) > allowed) {
      showNotification(
        'error',
        `Not enough stock for '${cleanCode}'. Available: ${fmtQty(allowed)}` +
          (alreadyInTable > 0 ? `, already in table: ${fmtQty(alreadyInTable)}` : '') +
          `, requested: ${fmtQty(qtyNum)}`
      );
      qtyInputRef.current?.focus();
      qtyInputRef.current?.select();
      return;
    }

    const costNum = parseFloat(entryCost) || 0;
    const ref = entryReference.trim();

    // Same item + same reference already in the table: ask before adding again
    const existingIndex = tableItems.findIndex(
      (item) => item.itemCode.toLowerCase() === cleanCode.toLowerCase() && (item.reference || '') === ref
    );

    if (existingIndex >= 0) {
      const existing = tableItems[existingIndex];
      const ok = await confirm({
        title: 'SOFAST POS - Duplicate Item',
        message:
          `'${cleanCode}'${ref ? ` (Ref: ${ref})` : ''} is already in the table with Qty ${fmtQty(existing.quantity)}.\n\n` +
          `Add ${fmtQty(qtyNum)} more (new Qty ${fmtQty(existing.quantity + qtyNum)})?`,
        icon: 'warning',
        defaultFocus: 'no',
      });
      if (!ok) {
        qtyInputRef.current?.focus();
        return;
      }
      setTableItems((prev) =>
        prev.map((item, idx) => (idx === existingIndex ? { ...item, quantity: round2(item.quantity + qtyNum) } : item))
      );
      setSelectedRowIndex(existingIndex);
      showNotification('info', `Updated quantity for item '${cleanCode}' in table`);
    } else {
      setTableItems((prev) => [
        ...prev,
        {
          itemCode: cleanCode,
          description: entryDescription || '',
          reference: ref,
          quantity: qtyNum,
          cost: costNum,
        },
      ]);
      setSelectedRowIndex(tableItems.length);
    }

    clearItemEntryFields();
    itemCodeInputRef.current?.focus();
  };

  // Remove a row from the table (only the unsaved table; a saved note changes on Update)
  const handleRemoveLineItem = (index) => {
    setTableItems((prev) => prev.filter((_, idx) => idx !== index));
    setSelectedRowIndex((prev) => (prev === index ? -1 : prev > index ? prev - 1 : prev));
  };

  // ==========================================================
  // BUTTON ACTIONS: New, Save, Update, Add a Note
  // ==========================================================

  // 1. New Button
  const handleNew = async () => {
    if (tableItems.length > 0 && !isSavedRecord) {
      const confirmDiscard = await confirm({
        title: 'SOFAST POS - Discard Changes',
        message: 'The current damage record has unsaved items. Start a new record and discard unsaved entries?',
        icon: 'warning',
        defaultFocus: 'yes',
      });
      if (!confirmDiscard) return;
    }

    clearItemEntryFields();
    setTableItems([]);
    setSelectedRowIndex(-1);
    setSelectedSupplier(null);
    setNoteText('');
    setSavedQtyByCode({});
    setDamageDate(new Date().toISOString().split('T')[0]);
    setIsSavedRecord(false);
    await fetchNextDamageNumber();
    showNotification('info', 'Started new damage record');
    itemCodeInputRef.current?.focus();
  };

  const buildLinePayload = () =>
    tableItems.map((item) => ({
      itemCode: item.itemCode,
      code: item.itemCode,
      description: item.description,
      reference: item.reference,
      quantity: item.quantity,
      qty: item.quantity,
      cost: item.cost,
      unitCost: item.cost,
    }));

  // 2. Save Button
  const handleSave = async () => {
    if (submittingRef.current) return;

    if (isSavedRecord) {
      showNotification(
        'info',
        `Record '${damageNumber}' is already saved. Use 'Update' to modify it, or click 'New' for a new record.`
      );
      return;
    }

    if (!damageNumber || !damageNumber.trim()) {
      showNotification('error', 'Damage Number is required');
      return;
    }

    if (tableItems.length === 0) {
      showNotification('error', 'Please add at least one damaged item row to the table before saving');
      itemCodeInputRef.current?.focus();
      return;
    }

    submittingRef.current = true;
    try {
      const confirmed = await confirm({
        title: 'SOFAST POS - Save Damage Note',
        message:
          `Save Damage Note ${damageNumber}?\n\n` +
          `${tableItems.length} item(s), Total Qty ${fmtQty(totals.qty)}, Total Value Rs. ${fmtMoney(totals.value)}.\n` +
          'Stock will be moved from sellable stock to damaged stock.',
        icon: 'question',
        defaultFocus: 'yes',
      });
      if (!confirmed) return;

      setIsSubmitting(true);
      const numberToSave = damageNumber.trim();
      const payload = {
        damageNumber: numberToSave,
        damageNo: numberToSave,
        date: damageDate,
        supplierCode: selectedSupplier?.code || '',
        supplierName: selectedSupplier?.name || '',
        lineItems: buildLinePayload(),
        note: noteText.trim(),
        remarks: noteText.trim(),
      };

      try {
        const res = await api.post('/damages', payload);
        if (res.data?.success) {
          setIsSavedRecord(true);
          await fetchDamagesList();
          await handleSelectDamageRecord(numberToSave, { quiet: true });
          await showMessage('Damage Note', `Damage Note '${numberToSave}' saved successfully.`, 'success');
        } else {
          await showMessage('Damage Note', res.data?.message || 'Failed to save damage record', 'error');
        }
      } catch (err) {
        console.error('Save damage error:', err);
        const errMsg = err.response?.data?.message || err.message || 'Error saving damage record';
        if (err.response?.status === 409) {
          // Number was taken meanwhile (another PC): take the next free number, keep the rows
          const newNum = await fetchNextDamageNumber();
          await showMessage(
            'Damage Note',
            `${errMsg}\n\nThe Damage No. has been changed to ${newNum || '(new number)'}. Your items are kept — click Save again.`,
            'warning'
          );
        } else {
          await showMessage('Damage Note', errMsg, 'error');
        }
      }
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // 3. Update Button
  const handleUpdate = async () => {
    if (submittingRef.current) return;

    if (!damageNumber || !damageNumber.trim()) {
      showNotification('error', 'Damage Number is required');
      return;
    }

    if (tableItems.length === 0) {
      showNotification('error', 'At least one damage item row must be entered');
      return;
    }

    submittingRef.current = true;
    try {
      const confirmed = await confirm({
        title: 'SOFAST POS - Update Damage Note',
        message:
          `Update Damage Note ${damageNumber}?\n\n` +
          'Only the quantity differences will be adjusted in stock.',
        icon: 'question',
        defaultFocus: 'yes',
      });
      if (!confirmed) return;

      setIsSubmitting(true);
      const numberToUpdate = damageNumber.trim();
      const payload = {
        date: damageDate,
        supplierCode: selectedSupplier?.code || '',
        supplierName: selectedSupplier?.name || '',
        lineItems: buildLinePayload(),
        note: noteText.trim(),
        remarks: noteText.trim(),
      };

      try {
        const res = await api.put(`/damages/${encodeURIComponent(numberToUpdate)}`, payload);
        if (res.data?.success) {
          await fetchDamagesList();
          await handleSelectDamageRecord(numberToUpdate, { quiet: true });
          await showMessage('Damage Note', `Damage Note '${numberToUpdate}' updated successfully.`, 'success');
        } else {
          await showMessage('Damage Note', res.data?.message || 'Failed to update damage record', 'error');
        }
      } catch (err) {
        console.error('Update damage error:', err);
        const errMsg = err.response?.data?.message || err.message || 'Error updating damage record';
        await showMessage('Damage Note', errMsg, 'error');
      }
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // 4. Add a Note Button → jump to the Remarks box
  const handleAddNote = () => {
    remarksRef.current?.focus();
    remarksRef.current?.scrollIntoView({ block: 'nearest' });
  };

  // Item Selection from dropdown or modal
  const handleSelectItem = (item) => {
    if (!item || !item.code) return;
    setItemDropdownOpen(false);
    setHighlightedItemIndex(-1);
    setShowItemModal(false);
    handleItemLookup(item.code);
  };

  // Supplier selection
  const handleSelectSupplierFromModal = (supp) => {
    setSelectedSupplier(supp);
    setShowSupplierModal(false);
    showNotification('info', `Selected Supplier: ${supp.name}`);
  };

  const handleSupplierSelectChange = (e) => {
    const code = e.target.value;
    if (!code) {
      setSelectedSupplier(null);
      return;
    }
    const supp = suppliersList.find((s) => s.code === code);
    if (supp) setSelectedSupplier(supp);
  };

  // Open Items Lookup Modal
  const handleOpenItemModal = () => {
    setItemSearch(entryItemCode.trim());
    setItemModalPage(1);
    setShowItemModal(true);
    setItemDropdownOpen(false);
    if (itemsList.length === 0) {
      fetchAllItems();
    }
  };

  // "Search" button: resolve what is typed in the code box
  const handleSearchButton = () => {
    const clean = entryItemCode.trim();
    if (!clean) {
      handleOpenItemModal();
      return;
    }
    handleItemCodeEnter();
  };

  // Filtered lists for quick dropdown and modals
  const filteredSuppliers = suppliersList.filter((s) => {
    if (!supplierSearch.trim()) return true;
    const q = supplierSearch.toLowerCase();
    return s.code?.toLowerCase().includes(q) || s.name?.toLowerCase().includes(q);
  });

  // Filtered items for quick inline dropdown (Code field)
  const filteredDropdownItems = useMemo(() => {
    const q = String(entryItemCode || '').trim().toLowerCase();
    if (!q) return itemsList.slice(0, 80);
    return itemsList.filter(
      (i) =>
        i.code?.toLowerCase().includes(q) ||
        i.description?.toLowerCase().includes(q) ||
        i.category?.toLowerCase().includes(q) ||
        (i.barcode && String(i.barcode).toLowerCase().includes(q)) ||
        (i.barCode && String(i.barCode).toLowerCase().includes(q))
    );
  }, [itemsList, entryItemCode]);

  // Filtered items for full Item Master Lookup Modal (every item in database)
  const filteredModalItems = useMemo(() => {
    const q = String(itemSearch || '').trim().toLowerCase();
    if (!q) return itemsList;
    return itemsList.filter(
      (i) =>
        i.code?.toLowerCase().includes(q) ||
        i.description?.toLowerCase().includes(q) ||
        i.category?.toLowerCase().includes(q) ||
        (i.barcode && String(i.barcode).toLowerCase().includes(q)) ||
        (i.barCode && String(i.barCode).toLowerCase().includes(q))
    );
  }, [itemsList, itemSearch]);

  const totalItemModalPages = Math.max(1, Math.ceil(filteredModalItems.length / ITEM_MODAL_PAGE_SIZE));
  const pagedModalItems = useMemo(() => {
    const start = (itemModalPage - 1) * ITEM_MODAL_PAGE_SIZE;
    return filteredModalItems.slice(start, start + ITEM_MODAL_PAGE_SIZE);
  }, [filteredModalItems, itemModalPage]);

  // Totals for the table / bottom panel
  const totals = useMemo(() => {
    let qty = 0;
    let value = 0;
    tableItems.forEach((it) => {
      qty += Number(it.quantity || 0);
      value += round2(Number(it.quantity || 0) * Number(it.cost || 0));
    });
    return { qty: round2(qty), value: round2(value) };
  }, [tableItems]);

  const entryValue = useMemo(() => {
    const q = parseFloat(entryQty);
    const c = parseFloat(entryCost);
    if (isNaN(q) || isNaN(c)) return null;
    return round2(q * c);
  }, [entryQty, entryCost]);

  // Handle typing in Item Code field
  const handleItemCodeInputChange = (e) => {
    const val = e.target.value;
    setEntryItemCode(val);
    setItemDropdownOpen(true);
    setHighlightedItemIndex(0);

    // Typing a different code invalidates the previously loaded item
    setEntryResolved(false);
    setEntryDescription('');
    setEntryCost('');
    setEntryCostInfo(null);
    setEntryAvailableStock(null);
  };

  const handleItemCodeEnter = () => {
    // 1. If dropdown is open and user highlighted a row
    if (itemDropdownOpen && highlightedItemIndex >= 0 && filteredDropdownItems[highlightedItemIndex]) {
      handleSelectItem(filteredDropdownItems[highlightedItemIndex]);
      return;
    }

    const clean = entryItemCode.trim().toLowerCase();
    if (!clean) {
      handleOpenItemModal();
      return;
    }

    // 2. Exact match in full itemsList
    const exactMatch = itemsList.find(
      (i) =>
        i.code?.toLowerCase() === clean ||
        String(i.barcode || '').toLowerCase() === clean ||
        String(i.barCode || '').toLowerCase() === clean
    );
    if (exactMatch) {
      handleSelectItem(exactMatch);
      return;
    }

    // 3. First dropdown match
    if (filteredDropdownItems.length > 0) {
      handleSelectItem(filteredDropdownItems[0]);
      return;
    }

    // 4. Fallback to API lookup
    handleItemLookup(entryItemCode);
    setItemDropdownOpen(false);
  };

  // Handle keyboard navigation on Item Code field (Arrow keys, Enter, Escape, F2)
  const handleItemCodeKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!itemDropdownOpen) {
        setItemDropdownOpen(true);
        setHighlightedItemIndex(0);
      } else {
        setHighlightedItemIndex((prev) =>
          prev < Math.min(filteredDropdownItems.length, 80) - 1 ? prev + 1 : prev
        );
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (itemDropdownOpen) {
        setHighlightedItemIndex((prev) => (prev > 0 ? prev - 1 : 0));
      }
    } else if (e.key === 'Escape') {
      setItemDropdownOpen(false);
      setHighlightedItemIndex(-1);
    } else if (e.key === 'F2') {
      e.preventDefault();
      handleOpenItemModal();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      handleItemCodeEnter();
    }
  };

  const supplierInList =
    selectedSupplier && suppliersList.some((s) => s.code === selectedSupplier.code);

  const allowedForEntry = entryResolved ? allowedQtyFor(entryItemCode) : null;
  const entryQtyNum = parseFloat(entryQty);
  const entryQtyInvalid =
    entryQty !== '' &&
    (isNaN(entryQtyNum) || entryQtyNum <= 0 || (allowedForEntry !== null && entryQtyNum > allowedForEntry));

  const EMPTY_FILLER_ROWS = 6;

  return (
    <div className="damage-window-wrapper">
      {/* 1. Window Title Bar */}
      <div className="damage-window-titlebar">
        <div className="damage-titlebar-left">
          <span className="damage-titlebar-text">Damage Note &mdash; Stock Damage</span>
        </div>
        <div className="damage-titlebar-controls">
          <button
            type="button"
            className="damage-titlebar-btn close"
            aria-label="Close"
            title="Close"
            onClick={() => navigate('/management')}
          >
            &#x2715;
          </button>
        </div>
      </div>

      {/* 2. Top Navigation Menubar (SOFAST Standard ERP Nav) */}
      <ClassicNavbar activeMenu="stock-control" />

      {/* 3. Main Form Area */}
      <main
        className="damage-main-content"
        onKeyDown={(e) => handleEnterNavigation(e)}
      >
        {/* Notification Banner */}
        {notification && (
          <div className={`damage-notification ${notification.type}`}>
            <span>{notification.message}</span>
            <button type="button" className="damage-notification-close" onClick={() => setNotification(null)}>
              &#x2715;
            </button>
          </div>
        )}

        {/* ===== Header ===== */}
        <section className="damage-card damage-header-card">
          <div className="damage-header-fields">
            <div className="damage-field">
              <label className="damage-label" htmlFor="damage-date">Date</label>
              <input
                id="damage-date"
                type="date"
                className="damage-input damage-input-date"
                value={damageDate}
                onChange={(e) => setDamageDate(e.target.value)}
              />
            </div>

            <div className="damage-field damage-field-supplier">
              <label className="damage-label" htmlFor="damage-supplier">Supplier</label>
              <div className="damage-input-group">
                <select
                  id="damage-supplier"
                  className="damage-input"
                  value={selectedSupplier?.code || ''}
                  onChange={handleSupplierSelectChange}
                >
                  <option value="">-- Select Supplier --</option>
                  {selectedSupplier && !supplierInList && (
                    <option value={selectedSupplier.code}>
                      {selectedSupplier.name}
                      {selectedSupplier.code ? ` (${selectedSupplier.code})` : ''}
                    </option>
                  )}
                  {suppliersList.map((s) => (
                    <option key={s._id || s.code} value={s.code}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="damage-icon-btn"
                  title="Search Supplier Master"
                  onClick={() => {
                    setSupplierSearch('');
                    setShowSupplierModal(true);
                  }}
                >
                  &#128269;
                </button>
              </div>
            </div>

            <div className="damage-field">
              <label className="damage-label" htmlFor="damage-no">Damage No.</label>
              <select
                id="damage-no"
                className="damage-input damage-input-no"
                value={damageNumber}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'NEW') {
                    handleNew();
                  } else {
                    handleSelectDamageRecord(val);
                  }
                }}
              >
                {damageNumber && !allDamagesList.some((d) => (d.damageNumber || d.damageNo) === damageNumber) && (
                  <option value={damageNumber}>{damageNumber}</option>
                )}
                <option value="NEW">+ New Damage No.</option>
                {allDamagesList.length > 0 && <option disabled>── Saved ──</option>}
                {allDamagesList.map((d) => {
                  const num = d.damageNumber || d.damageNo;
                  return (
                    <option key={d._id || num} value={num}>
                      {num}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="damage-status-chip-wrap">
              <span className={`damage-status-chip ${isSavedRecord ? 'saved' : 'new'}`}>
                {isSavedRecord ? `Saved #${damageNumber}` : 'New (not saved)'}
              </span>
            </div>
          </div>

          <div className="damage-header-buttons">
            <button type="button" className="damage-btn" onClick={handleAddNote} title="Write remarks for this damage note">
              Add a Note{noteText ? ' •' : ''}
            </button>
            <button type="button" className="damage-btn" onClick={handleNew} title="Start a new damage note">
              New
            </button>
            <button
              type="button"
              className="damage-btn damage-btn-primary"
              onClick={handleSave}
              disabled={isSubmitting || isSavedRecord}
              title="Save damage note (moves stock to damaged stock)"
            >
              {isSubmitting && !isSavedRecord ? 'Saving...' : 'Save'}
            </button>
            <button
              type="button"
              className="damage-btn"
              onClick={handleUpdate}
              disabled={isSubmitting || !isSavedRecord}
              title="Update the saved damage note (only differences change stock)"
            >
              {isSubmitting && isSavedRecord ? 'Updating...' : 'Update'}
            </button>
          </div>
        </section>

        {/* ===== Add Damage Item ===== */}
        <section className="damage-card damage-entry-card">
          <div className="damage-card-title">Add Damage Item</div>
          <div className="damage-entry-grid">
            {/* Item Code / Barcode */}
            <div className="damage-field damage-entry-code" ref={itemDropdownRef}>
              <label className="damage-label" htmlFor="damage-item-code">Item Code / Barcode</label>
              <div className="damage-input-group">
                <input
                  id="damage-item-code"
                  ref={itemCodeInputRef}
                  type="text"
                  className="damage-input"
                  placeholder="Type code or scan"
                  value={entryItemCode}
                  onChange={handleItemCodeInputChange}
                  onFocus={() => {
                    if (entryItemCode.trim() && !entryResolved) setItemDropdownOpen(true);
                  }}
                  onKeyDown={handleItemCodeKeyDown}
                  onBlur={() => {
                    // Tabbing away with an exact code / barcode loads the item
                    const clean = entryItemCode.trim().toLowerCase();
                    if (!clean || entryResolved) return;
                    const exact = itemsList.find(
                      (i) =>
                        i.code?.toLowerCase() === clean ||
                        String(i.barcode || '').toLowerCase() === clean ||
                        String(i.barCode || '').toLowerCase() === clean
                    );
                    if (exact) setTimeout(() => handleSelectItem(exact), 150);
                  }}
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="damage-icon-btn"
                  onClick={handleSearchButton}
                  title="Search this code / barcode"
                >
                  &#128269;
                </button>
                <button
                  type="button"
                  className="damage-icon-btn"
                  onClick={handleOpenItemModal}
                  title="Item Master lookup (F2)"
                >
                  &#128203;
                </button>
              </div>

              {/* Quick Auto-suggest Dropdown */}
              {itemDropdownOpen && !entryResolved && entryItemCode.trim() && filteredDropdownItems.length > 0 && (
                <div className="damage-item-dropdown-panel">
                  <div className="damage-item-dropdown-header">
                    <span>Code</span>
                    <span>Description</span>
                    <span style={{ textAlign: 'right' }}>Stock</span>
                  </div>
                  <div className="damage-item-dropdown-list">
                    {filteredDropdownItems.slice(0, 80).map((item, idx) => (
                      <div
                        key={item._id || item.code}
                        className={`damage-item-dropdown-row ${highlightedItemIndex === idx ? 'highlighted' : ''}`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleSelectItem(item);
                        }}
                        onMouseEnter={() => setHighlightedItemIndex(idx)}
                      >
                        <span className="dropdown-col-code">{item.code}</span>
                        <span className="dropdown-col-desc">{item.description}</span>
                        <span className="dropdown-col-stock">
                          {item.quantity !== undefined ? item.quantity : item.stockInHand || 0}
                        </span>
                      </div>
                    ))}
                  </div>
                  {filteredDropdownItems.length > 80 && (
                    <div className="damage-item-dropdown-footer">
                      Showing 80 of {filteredDropdownItems.length} matching items. Press F2 for all.
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Description (from Item Master) */}
            <div className="damage-field damage-entry-desc">
              <label className="damage-label">Description</label>
              <input
                type="text"
                className="damage-input damage-input-readonly"
                value={entryDescription}
                readOnly
                tabIndex={-1}
                placeholder="Loaded from Item Master"
                title={entryDescription}
              />
            </div>

            {/* Reference */}
            <div className="damage-field damage-entry-ref">
              <label className="damage-label" htmlFor="damage-ref">Reference</label>
              <input
                id="damage-ref"
                ref={referenceInputRef}
                type="text"
                className="damage-input"
                placeholder="GRN / Invoice / Ref No."
                value={entryReference}
                onChange={(e) => setEntryReference(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    qtyInputRef.current?.focus();
                    qtyInputRef.current?.select();
                  }
                }}
              />
            </div>

            {/* Quantity */}
            <div className="damage-field damage-entry-qty">
              <label className="damage-label" htmlFor="damage-qty">Quantity</label>
              <input
                id="damage-qty"
                ref={qtyInputRef}
                type="number"
                min="0.01"
                step="any"
                className={`damage-input damage-input-num ${entryQtyInvalid ? 'invalid' : ''}`}
                placeholder={allowedForEntry !== null ? `max ${fmtQty(allowedForEntry)}` : 'Qty'}
                value={entryQty}
                onChange={(e) => setEntryQty(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    handleAddLineItem();
                  }
                }}
              />
            </div>

            {/* Cost (latest valid GRN purchase cost; not selling price) */}
            <div className="damage-field damage-entry-cost">
              <label className="damage-label">Cost</label>
              <input
                type="text"
                className="damage-input damage-input-num damage-input-readonly"
                value={entryCost ? fmtMoney(entryCost) : ''}
                readOnly
                tabIndex={-1}
                placeholder="0.00"
              />
            </div>

            <div className="damage-field damage-entry-add">
              <label className="damage-label">&nbsp;</label>
              <button type="button" className="damage-btn damage-btn-add" onClick={handleAddLineItem}>
                + Add Item to Table
              </button>
            </div>
          </div>

          <div className="damage-entry-hint">
            {entryResolved ? (
              <>
                <span>
                  Available stock: <strong>{fmtQty(allowedForEntry ?? entryAvailableStock ?? 0)}</strong>
                </span>
                <span>
                  Cost source:{' '}
                  <strong>
                    {COST_SOURCE_LABEL[entryCostInfo?.source] || 'Item Master'}
                    {entryCostInfo?.grnNumber ? ` (GRN ${entryCostInfo.grnNumber})` : ''}
                  </strong>
                </span>
                {entryValue !== null && (
                  <span>
                    Value: <strong>Rs. {fmtMoney(entryValue)}</strong>
                  </span>
                )}
              </>
            ) : (
              <span>
                Type a code or barcode and press <strong>Enter</strong> (F2 = Item Master). Press <strong>Enter</strong>{' '}
                in Quantity or click <strong>Add Item to Table</strong>. Stock changes only when the note is saved.
              </span>
            )}
          </div>
        </section>

        {/* ===== Damage Items table ===== */}
        <section className="damage-card damage-table-card">
          <div className="damage-card-title">
            Damage Items
            <span className="damage-card-title-count">{tableItems.length} item(s)</span>
          </div>
          <div className="damage-table-scroll">
            <table className="damage-grid-table">
              <colgroup>
                <col style={{ width: 42 }} />
                <col style={{ width: 150 }} />
                <col />
                <col style={{ width: 170 }} />
                <col style={{ width: 90 }} />
                <col style={{ width: 110 }} />
                <col style={{ width: 130 }} />
                <col style={{ width: 64 }} />
              </colgroup>
              <thead>
                <tr>
                  <th className="text-center">#</th>
                  <th>Item Code</th>
                  <th>Description</th>
                  <th>Reference</th>
                  <th className="text-right">Qty</th>
                  <th className="text-right">Cost</th>
                  <th className="text-right">Value</th>
                  <th className="text-center">Action</th>
                </tr>
              </thead>
              <tbody>
                {tableItems.map((item, idx) => (
                  <tr
                    key={`${item.itemCode}-${item.reference}-${idx}`}
                    className={`damage-grid-row ${selectedRowIndex === idx ? 'selected' : ''}`}
                    onClick={() => setSelectedRowIndex(idx)}
                  >
                    <td className="text-center">{idx + 1}</td>
                    <td className="damage-code-cell">{item.itemCode}</td>
                    <td className="damage-ellipsis" title={item.description}>{item.description}</td>
                    <td className="damage-ellipsis" title={item.reference}>{item.reference}</td>
                    <td className="text-right">{fmtQty(item.quantity)}</td>
                    <td className="text-right">{fmtMoney(item.cost)}</td>
                    <td className="text-right damage-value-cell">
                      {fmtMoney(round2(Number(item.quantity) * Number(item.cost)))}
                    </td>
                    <td className="text-center">
                      <button
                        type="button"
                        className="damage-row-remove-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveLineItem(idx);
                        }}
                        title={
                          isSavedRecord
                            ? 'Remove row (stock is given back when you click Update)'
                            : 'Remove row'
                        }
                      >
                        &#x2715;
                      </button>
                    </td>
                  </tr>
                ))}
                {tableItems.length === 0 && (
                  <tr className="damage-empty-row">
                    <td colSpan={8}>
                      No damaged items added yet. Enter an Item Code above and press Enter to add.
                    </td>
                  </tr>
                )}
                {Array.from({ length: Math.max(0, EMPTY_FILLER_ROWS - Math.max(tableItems.length, 1)) }).map(
                  (_, i) => (
                    <tr key={`filler-${i}`} className="damage-filler-row">
                      <td colSpan={8}>&nbsp;</td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* ===== Bottom: Remarks + Total ===== */}
        <section className="damage-bottom">
          <div className="damage-card damage-remarks-card">
            <div className="damage-card-title">Remarks</div>
            <textarea
              ref={remarksRef}
              className="damage-remarks-textarea"
              placeholder="Optional remarks (reason for damage, batch details, claim notes...)"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
            />
          </div>

          <div className="damage-card damage-total-card">
            <div className="damage-card-title">Summary</div>
            <div className="damage-summary-rows">
              <div className="damage-summary-row">
                <span>Items</span>
                <strong>{tableItems.length}</strong>
              </div>
              <div className="damage-summary-row">
                <span>Total Qty</span>
                <strong>{fmtQty(totals.qty)}</strong>
              </div>
            </div>
            <div className="damage-total-box">
              <span className="damage-total-label">Total Value</span>
              <span className="damage-total-amount">Rs. {fmtMoney(totals.value)}</span>
            </div>
          </div>
        </section>
      </main>

      {/* ==========================================================
          MODALS: Supplier Lookup, Item Lookup
          ========================================================== */}

      {/* 1. Supplier Lookup Modal */}
      {showSupplierModal && (
        <div className="damage-modal-backdrop" onClick={() => setShowSupplierModal(false)}>
          <div className="damage-classic-dialog dialog-lookup" onClick={(e) => e.stopPropagation()}>
            <div className="damage-dialog-titlebar">
              <span>Select Supplier (Supplier Master)</span>
              <button type="button" className="damage-dialog-close-btn" onClick={() => setShowSupplierModal(false)}>
                &#x2715;
              </button>
            </div>
            <div className="damage-dialog-body">
              <div className="damage-lookup-search-bar">
                <label className="damage-label">Search:</label>
                <input
                  type="text"
                  className="damage-lookup-search-input"
                  placeholder="Search by supplier name or code..."
                  value={supplierSearch}
                  onChange={(e) => setSupplierSearch(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="damage-lookup-list-container">
                <table className="damage-lookup-table">
                  <thead>
                    <tr>
                      <th style={{ width: '100px' }}>Code</th>
                      <th>Supplier Name</th>
                      <th>Telephone</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSuppliers.map((supp) => (
                      <tr key={supp._id || supp.code} onClick={() => handleSelectSupplierFromModal(supp)}>
                        <td><strong>{supp.code}</strong></td>
                        <td>{supp.name}</td>
                        <td>{supp.telephone1 || supp.telephone || '-'}</td>
                      </tr>
                    ))}
                    {filteredSuppliers.length === 0 && (
                      <tr>
                        <td colSpan={3} style={{ textAlign: 'center', padding: '20px', color: '#666' }}>
                          No suppliers found matching search
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="damage-dialog-footer">
              <button type="button" className="damage-btn" onClick={() => setShowSupplierModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Item Master Lookup Modal (all items searchable) */}
      {showItemModal && (
        <div className="damage-modal-backdrop" onClick={() => setShowItemModal(false)}>
          <div className="damage-classic-dialog dialog-lookup dialog-item-lookup" onClick={(e) => e.stopPropagation()}>
            <div className="damage-dialog-titlebar">
              <span>Select Item (Item Master) — Total: {itemsList.length} items</span>
              <button type="button" className="damage-dialog-close-btn" onClick={() => setShowItemModal(false)}>
                &#x2715;
              </button>
            </div>
            <div className="damage-dialog-body">
              <div className="damage-lookup-search-bar">
                <label className="damage-label">Search:</label>
                <input
                  type="text"
                  className="damage-lookup-search-input"
                  placeholder="Search across all items by code, description, category, barcode..."
                  value={itemSearch}
                  onChange={(e) => {
                    setItemSearch(e.target.value);
                    setItemModalPage(1);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      e.stopPropagation();
                      if (filteredModalItems.length > 0) handleSelectItem(filteredModalItems[0]);
                    }
                  }}
                  autoFocus
                />
                {itemSearch && (
                  <button
                    type="button"
                    className="damage-lookup-clear-btn"
                    onClick={() => {
                      setItemSearch('');
                      setItemModalPage(1);
                    }}
                    title="Clear search"
                  >
                    &#x2715;
                  </button>
                )}
              </div>

              {/* Status and Paging Info Bar */}
              <div className="damage-lookup-status-bar">
                <span>
                  Showing {pagedModalItems.length > 0 ? (itemModalPage - 1) * ITEM_MODAL_PAGE_SIZE + 1 : 0} -{' '}
                  {Math.min(itemModalPage * ITEM_MODAL_PAGE_SIZE, filteredModalItems.length)} of{' '}
                  <strong>{filteredModalItems.length}</strong> matching items{' '}
                  {itemsList.length > 0 ? `(out of all ${itemsList.length} items in Item Master)` : ''}
                </span>

                {totalItemModalPages > 1 && (
                  <div className="damage-lookup-pagination">
                    <button
                      type="button"
                      className="damage-page-btn"
                      disabled={itemModalPage <= 1}
                      onClick={() => setItemModalPage((p) => Math.max(1, p - 1))}
                    >
                      &laquo; Prev
                    </button>
                    <span className="damage-page-info">
                      Page {itemModalPage} of {totalItemModalPages}
                    </span>
                    <button
                      type="button"
                      className="damage-page-btn"
                      disabled={itemModalPage >= totalItemModalPages}
                      onClick={() => setItemModalPage((p) => Math.min(totalItemModalPages, p + 1))}
                    >
                      Next &raquo;
                    </button>
                  </div>
                )}
              </div>

              <div className="damage-lookup-list-container">
                {loadingItems && itemsList.length === 0 ? (
                  <div style={{ padding: '30px', textAlign: 'center', color: '#555' }}>
                    Loading all items from Item Master...
                  </div>
                ) : (
                  <table className="damage-lookup-table">
                    <thead>
                      <tr>
                        <th style={{ width: '130px' }}>Item Code</th>
                        <th>Description</th>
                        <th style={{ width: '100px' }}>Category</th>
                        <th style={{ width: '75px', textAlign: 'right' }}>Stock</th>
                        <th style={{ width: '85px', textAlign: 'right' }}>Avg Cost</th>
                        <th style={{ width: '64px', textAlign: 'center' }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedModalItems.map((itm) => (
                        <tr key={itm._id || itm.code} onClick={() => handleSelectItem(itm)}>
                          <td><strong style={{ color: '#174a8b' }}>{itm.code}</strong></td>
                          <td>{itm.description}</td>
                          <td>{itm.category || '-'}</td>
                          <td style={{ textAlign: 'right', fontWeight: 'bold' }}>
                            {itm.quantity !== undefined ? itm.quantity : itm.stockInHand || 0}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            {itm.averageCost ? Number(itm.averageCost).toFixed(2) : '-'}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              type="button"
                              className="damage-btn damage-btn-small"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectItem(itm);
                              }}
                            >
                              Select
                            </button>
                          </td>
                        </tr>
                      ))}
                      {filteredModalItems.length === 0 && (
                        <tr>
                          <td colSpan={6} style={{ textAlign: 'center', padding: '24px', color: '#666' }}>
                            No items found matching "{itemSearch}". Every item in the database (all {itemsList.length} items) is searched.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
            <div className="damage-dialog-footer">
              <button type="button" className="damage-btn" onClick={() => setShowItemModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Damage;
