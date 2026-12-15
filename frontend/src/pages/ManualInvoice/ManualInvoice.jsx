import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import api from '../../services/api';
import { useConfirm } from '../../context/ConfirmContext';
import { compareBillPrintItems } from '../../utils/itemSort';
import { resolveColorHex, PRESET_COLORS } from '../ItemMaster/ItemMaster';
import {
  fetchCompanyDetails,
  getCachedCompanyDetails,
  formatCompanyAddress,
  formatCompanyPhones,
  getBillFooterLines,
} from '../../utils/companyDetails';
import './ManualInvoice.css';

/**
 * SOFAST MOTORS - Manual Invoice Module
 * Non-inventory invoice workflow for purchasing unregistered items.
 * Does not modify stock quantities or require Item Master records.
 */
function ManualInvoice({ isModal = false, onClose, onInvoiceSaved } = {}) {
  const navigate = useNavigate();
  const { confirm } = useConfirm();
  const { confirmInvoicePrint } = useConfirmDialog();
  const [companyDetails, setCompanyDetails] = useState(() => getCachedCompanyDetails());

  useEffect(() => {
    fetchCompanyDetails().then(setCompanyDetails);
    const onCompanyUpdate = (e) => {
      if (e.detail) setCompanyDetails(e.detail);
    };
    window.addEventListener('sofast:company-details-updated', onCompanyUpdate);
    return () => window.removeEventListener('sofast:company-details-updated', onCompanyUpdate);
  }, []);
  // Close handler for both Modal and Standalone Page modes
  const handleClose = () => {
    if (onClose) {
      onClose();
    } else {
      navigate('/invoice');
    }
  };

  // Active loaded invoice ID (null for new unsaved invoice)
  const [activeInvoiceId, setActiveInvoiceId] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [notification, setNotification] = useState(null);

  // Invoice Header State
  const [invoiceHeader, setInvoiceHeader] = useState({
    invoiceNumber: '',
    invoiceDate: new Date().toISOString().split('T')[0],
    customerCode: '',
    customerName: 'Walk In Customer',
    customerAddress: '',
    customerTelephone: '',
    paymentMethod: 'Cash',
    note: '',
    status: 'completed',
  });

  // Current Manual Item Entry Form
  const [itemEntry, setItemEntry] = useState({
    code: '',
    description: '',
    color: '',
    unit: 'PCS',
    quantity: '1',
    sellingPrice: '',
    discountPercentage: '0',
  });

  // Color Selection & Palette Popover State
  const [showManualColorPalette, setShowManualColorPalette] = useState(false);
  const manualColorPaletteRef = useRef(null);
  const manualNativeColorRef = useRef(null);

  // List of added line items
  const [lineItems, setLineItems] = useState([]);

  // Settlement / Payment Fields
  const [amountReceived, setAmountReceived] = useState('');
  const [cashierUser] = useState(
    localStorage.getItem('username') || localStorage.getItem('userCode') || 'PC004'
  );

  // Item Master & Manual Items Catalogues
  const [masterItemsList, setMasterItemsList] = useState([]);
  const [manualItemsList, setManualItemsList] = useState([]);

  // Item Search & Lookup Modal State
  const [itemLookupOpen, setItemLookupOpen] = useState(false);
  const [itemSearchQuery, setItemSearchQuery] = useState('');
  const [itemHighlightedIndex, setItemHighlightedIndex] = useState(0);

  // Modals & Popups
  const [customerLookupOpen, setCustomerLookupOpen] = useState(false);
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');
  const [customersList, setCustomersList] = useState([]);

  const [invoiceLookupOpen, setInvoiceLookupOpen] = useState(false);
  const [invoiceSearchQuery, setInvoiceSearchQuery] = useState('');
  const [manualInvoicesList, setManualInvoicesList] = useState([]);

  const [receiptPreviewOpen, setReceiptPreviewOpen] = useState(false);
  const [printTime, setPrintTime] = useState('');

  // Keyboard shortcut: Escape to close modal (if no sub-modals open)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (itemLookupOpen) {
          setItemLookupOpen(false);
        } else if (customerLookupOpen) {
          setCustomerLookupOpen(false);
        } else if (invoiceLookupOpen) {
          setInvoiceLookupOpen(false);
        } else if (receiptPreviewOpen) {
          setReceiptPreviewOpen(false);
        } else if (isModal) {
          handleClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [itemLookupOpen, customerLookupOpen, invoiceLookupOpen, receiptPreviewOpen, isModal]);

  // Close color palette on outside click
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (manualColorPaletteRef.current && !manualColorPaletteRef.current.contains(e.target)) {
        setShowManualColorPalette(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Refs for focusing & keyboard navigation
  const codeInputRef = useRef(null);
  const descInputRef = useRef(null);
  const unitSelectRef = useRef(null);
  const qtyInputRef = useRef(null);
  const priceInputRef = useRef(null);
  const discInputRef = useRef(null);
  const itemSearchInputRef = useRef(null);

  // Notification helper
  const showNotification = (message, type = 'info') => {
    setNotification({ message, type });
    setTimeout(() => {
      setNotification((curr) => (curr?.message === message ? null : curr));
    }, 4000);
  };

  // Fetch next manual invoice number
  const fetchNextManualNumber = async () => {
    try {
      const res = await api.get('/invoices/next-manual-number');
      if (res.data?.success && res.data.data?.invoiceNumber) {
        setInvoiceHeader((prev) => ({
          ...prev,
          invoiceNumber: res.data.data.invoiceNumber,
        }));
        return;
      }
    } catch (err) {
      console.warn('Primary next-manual-number attempt failed, trying fallback...', err);
    }
    try {
      const fallbackRes = await api.get('/invoices/next-number?type=manual');
      if (fallbackRes.data?.success && fallbackRes.data.data?.invoiceNumber) {
        setInvoiceHeader((prev) => ({
          ...prev,
          invoiceNumber: fallbackRes.data.data.invoiceNumber,
        }));
        return;
      }
    } catch (fErr) {
      console.error('Failed to fetch next manual invoice number:', fErr);
      showNotification('Could not load next manual invoice number', 'error');
    }
  };

  // Load customer master list
  const fetchCustomers = async () => {
    try {
      const res = await api.get('/customers');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setCustomersList(res.data.data);
      }
    } catch (err) {
      console.warn('Failed to load customers:', err);
    }
  };

  // Load item master items (limit=all)
  const fetchMasterItems = async () => {
    try {
      const res = await api.get('/items?limit=all');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setMasterItemsList(res.data.data);
      }
    } catch (err) {
      console.warn('Failed to load item master for manual invoice:', err);
    }
  };

  // Load registered manual items (limit=all)
  const fetchManualItems = async () => {
    try {
      const res = await api.get('/manual-items/lookup?limit=all');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setManualItemsList(res.data.data);
        return;
      }
    } catch (err) {
      console.warn('Failed to load manual items via /lookup, attempting fallback:', err);
    }
    try {
      const fb = await api.get('/manual-items?limit=all');
      if (fb.data?.success && Array.isArray(fb.data.data)) {
        setManualItemsList(fb.data.data);
      }
    } catch (fbErr) {
      console.warn('Failed to load manual items catalogue:', fbErr);
    }
  };

  // Initial load
  useEffect(() => {
    fetchNextManualNumber();
    fetchCustomers();
    fetchMasterItems();
    fetchManualItems();
  }, []);

  // Combined catalogue of items (Manual Items + Master Items)
  const allAvailableItems = useMemo(() => {
    const list = [];
    const seen = new Set();

    // 1. Prioritize manual items catalogue
    (manualItemsList || []).forEach((m) => {
      const code = (m.manualCode || m.code || '').trim();
      if (code && !seen.has(code.toLowerCase())) {
        seen.add(code.toLowerCase());
        list.push({
          code,
          description: m.description || '',
          unit: m.unit || 'PCS',
          price: m.sellingPrice != null ? m.sellingPrice : 0,
          source: 'Manual Item',
        });
      }
    });

    // 2. Add regular Item Master items
    (masterItemsList || []).forEach((item) => {
      const code = (item.code || item.itemCode || '').trim();
      if (code && !seen.has(code.toLowerCase())) {
        seen.add(code.toLowerCase());
        list.push({
          code,
          description: item.description || item.name || '',
          unit: item.unit || 'PCS',
          price: item.sellingPrice != null ? item.sellingPrice : (item.retailPrice || 0),
          source: 'Item Master',
        });
      }
    });

    return list;
  }, [masterItemsList, manualItemsList]);

  // Filtered items for Item Lookup Modal
  const filteredLookupItems = useMemo(() => {
    const q = itemSearchQuery.toLowerCase().trim();
    if (!q) return allAvailableItems.slice(0, 100);
    return allAvailableItems
      .filter((it) => {
        const c = String(it.code || '').toLowerCase();
        const d = String(it.description || '').toLowerCase();
        return c.includes(q) || d.includes(q);
      })
      .slice(0, 100);
  }, [allAvailableItems, itemSearchQuery]);

  // Open item search lookup modal
  const handleOpenItemLookup = (initialQuery = '') => {
    setItemSearchQuery(initialQuery || itemEntry.code || '');
    setItemHighlightedIndex(0);
    setItemLookupOpen(true);
    setTimeout(() => {
      itemSearchInputRef.current?.focus();
      itemSearchInputRef.current?.select();
    }, 50);
  };

  // Select item from Lookup Modal
  const handleSelectLookupItem = (item) => {
    if (!item) return;
    setItemEntry((prev) => ({
      ...prev,
      code: item.code || prev.code,
      description: item.description || prev.description,
      color: item.color || prev.color || '',
      unit: item.unit || prev.unit || 'PCS',
      sellingPrice: item.price != null && item.price !== '' ? String(item.price) : prev.sellingPrice,
    }));
    setItemLookupOpen(false);
    showNotification(`Selected "${item.description || item.code}"`, 'info');
    setTimeout(() => {
      qtyInputRef.current?.focus();
      qtyInputRef.current?.select();
    }, 50);
  };

  // Auto-fill Description, Unit, and Price when typing or selecting Item Code
  const handleCodeChange = (e) => {
    const val = e.target.value;
    setItemEntry((prev) => {
      const updated = { ...prev, code: val };
      if (val.trim()) {
        const match = allAvailableItems.find(
          (it) => it.code.toLowerCase() === val.trim().toLowerCase()
        );
        if (match) {
          updated.description = match.description || prev.description;
          updated.unit = match.unit || prev.unit || 'PCS';
          updated.color = match.color || prev.color || '';
          if (match.price != null && match.price !== '') {
            updated.sellingPrice = String(match.price);
          }
        }
      }
      return updated;
    });
  };

  // Handle key down on Item Code input
  const handleCodeKeyDown = (e) => {
    if (e.key === 'F2') {
      e.preventDefault();
      handleOpenItemLookup(itemEntry.code);
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const codeVal = itemEntry.code.trim();
      if (codeVal) {
        const match = allAvailableItems.find(
          (it) => it.code.toLowerCase() === codeVal.toLowerCase()
        );
        if (match) {
          setItemEntry((prev) => ({
            ...prev,
            code: match.code,
            description: match.description || prev.description,
            color: match.color || prev.color || '',
            unit: match.unit || prev.unit || 'PCS',
            sellingPrice: match.price != null && match.price !== '' ? String(match.price) : prev.sellingPrice,
          }));
          setTimeout(() => {
            qtyInputRef.current?.focus();
            qtyInputRef.current?.select();
          }, 50);
          return;
        }
      }

      // If no match found:
      if (codeVal) {
        handleOpenItemLookup(codeVal);
        return;
      }
      if (itemEntry.description.trim()) {
        qtyInputRef.current?.focus();
        qtyInputRef.current?.select();
      } else {
        descInputRef.current?.focus();
      }
    }
  };

  // Compute live preview of the item line currently being entered
  const liveLinePreview = useMemo(() => {
    const q = parseFloat(itemEntry.quantity) || 0;
    const p = parseFloat(itemEntry.sellingPrice) || 0;
    const d = parseFloat(itemEntry.discountPercentage) || 0;

    const gross = q * p;
    const discAmt = gross * (Math.max(0, Math.min(100, d)) / 100);
    const net = gross - discAmt;

    return {
      gross: Math.max(0, gross),
      discountAmount: Math.max(0, discAmt),
      net: Math.max(0, net),
    };
  }, [itemEntry.quantity, itemEntry.sellingPrice, itemEntry.discountPercentage]);

  // Overall Invoice Calculations
  const invoiceCalculations = useMemo(() => {
    let subtotal = 0;
    let totalDiscount = 0;
    let totalQuantity = 0;

    lineItems.forEach((item) => {
      const gross = (item.quantity || 0) * (item.sellingPrice || 0);
      const disc = item.discountAmount || 0;
      subtotal += gross;
      totalDiscount += disc;
      totalQuantity += item.quantity || 0;
    });

    const netTotal = Math.max(0, subtotal - totalDiscount);
    const rcvd = amountReceived === '' ? netTotal : parseFloat(amountReceived) || 0;
    const balance = rcvd - netTotal;

    return {
      totalItems: lineItems.length,
      totalQuantity,
      subtotal,
      totalDiscount,
      netTotal,
      balance,
    };
  }, [lineItems, amountReceived]);

  // Handle Add Item to invoice table
  const handleAddItem = (e) => {
    if (e) e.preventDefault();

    const desc = itemEntry.description.trim();
    if (!desc) {
      showNotification('Please enter Item Description', 'error');
      descInputRef.current?.focus();
      return;
    }

    const qty = parseFloat(itemEntry.quantity);
    if (isNaN(qty) || qty <= 0) {
      showNotification('Quantity must be greater than 0', 'error');
      qtyInputRef.current?.focus();
      return;
    }

    const price = parseFloat(itemEntry.sellingPrice);
    if (isNaN(price) || price < 0) {
      showNotification('Selling Price cannot be negative', 'error');
      priceInputRef.current?.focus();
      return;
    }

    const discPercent = Math.max(0, Math.min(100, parseFloat(itemEntry.discountPercentage) || 0));

    // Auto-generate item code if left blank
    const code = itemEntry.code.trim() || `MAN-${lineItems.length + 1}`;
    const unit = itemEntry.unit.trim().toUpperCase() || 'PCS';

    const grossValue = qty * price;
    const discountAmount = grossValue * (discPercent / 100);
    const netLineValue = grossValue - discountAmount;

    const newItem = {
      code,
      description: desc,
      color: (itemEntry.color || '').trim(),
      unit,
      quantity: qty,
      sellingPrice: price,
      price: price,
      discountPercentage: discPercent,
      discountAmount: Math.round(discountAmount * 100) / 100,
      finalPrice: Math.round(netLineValue * 100) / 100,
      value: Math.round(netLineValue * 100) / 100,
      total: Math.round(netLineValue * 100) / 100,
    };

    setLineItems((prev) => [...prev, newItem]);

    // Reset item entry form for next entry
    setItemEntry({
      code: '',
      description: '',
      color: '',
      unit: 'PCS',
      quantity: '1',
      sellingPrice: '',
      discountPercentage: '0',
    });

    showNotification(`Item "${desc}" added to invoice`, 'success');
    setTimeout(() => {
      codeInputRef.current?.focus();
    }, 50);
  };

  // Remove an item from the invoice table
  const handleRemoveItem = (index) => {
    setLineItems((prev) => prev.filter((_, idx) => idx !== index));
    showNotification('Item removed from manual invoice', 'info');
  };

  // Start fresh Manual Invoice
  const handleNewInvoice = () => {
    setActiveInvoiceId(null);
    setInvoiceHeader({
      invoiceNumber: '',
      invoiceDate: new Date().toISOString().split('T')[0],
      customerCode: '',
      customerName: 'Walk In Customer',
      customerAddress: '',
      customerTelephone: '',
      paymentMethod: 'Cash',
      note: '',
      status: 'completed',
    });
    setItemEntry({
      code: '',
      description: '',
      color: '',
      unit: 'PCS',
      quantity: '1',
      sellingPrice: '',
      discountPercentage: '0',
    });
    setLineItems([]);
    setAmountReceived('');
    fetchNextManualNumber();
    showNotification('Prepared fresh Manual Invoice', 'info');
    setTimeout(() => {
      codeInputRef.current?.focus();
    }, 50);
  };

  // Save Manual Invoice (POST or PUT)
  const handleSaveInvoice = async (silentAfterPrint = false) => {
    if (isSubmitting) return null;

    if (!invoiceHeader.invoiceNumber.trim()) {
      showNotification('Invoice Number is required', 'error');
      return null;
    }

    if (lineItems.length === 0) {
      showNotification('Please add at least one item to save the manual invoice', 'error');
      descInputRef.current?.focus();
      return null;
    }

    setIsSubmitting(true);
    try {
      const net = invoiceCalculations.netTotal;
      const rcvd = amountReceived === '' ? net : parseFloat(amountReceived) || 0;
      const bal = rcvd - net;

      const payload = {
        invoiceNumber: invoiceHeader.invoiceNumber.trim(),
        date: invoiceHeader.invoiceDate,
        customerName: invoiceHeader.customerName || 'Walk In Customer',
        customerCode: invoiceHeader.customerCode || '',
        customerAddress: invoiceHeader.customerAddress || '',
        customerTelephone: invoiceHeader.customerTelephone || '',
        paymentMethod: invoiceHeader.paymentMethod || 'Cash',
        note: invoiceHeader.note || '',
        remark: invoiceHeader.note || '',
        status: 'completed',
        isCompleted: true,
        isHold: false,

        // Critical Manual Invoice identifiers
        isManualInvoice: true,
        invoiceType: 'Manual',
        isStockUpdated: false, // Ensures zero stock modification invariant

        lineItems: lineItems.map((item) => ({
          code: item.code,
          description: item.description,
          color: (item.color || '').trim(),
          unit: item.unit || 'PCS',
          quantity: item.quantity,
          sellingPrice: item.sellingPrice,
          price: item.price || item.sellingPrice,
          discountPercentage: item.discountPercentage || 0,
          discountAmount: item.discountAmount || 0,
          finalPrice: item.finalPrice || item.value,
          value: item.value || item.finalPrice,
          total: item.total || item.finalPrice,
        })),

        subTotal: Math.round(invoiceCalculations.subtotal * 100) / 100,
        totalDiscount: Math.round(invoiceCalculations.totalDiscount * 100) / 100,
        netTotal: Math.round(net * 100) / 100,
        total: Math.round(net * 100) / 100,
        grandTotal: Math.round(net * 100) / 100,
        paidAmount: Math.round(rcvd * 100) / 100,
        balance: Math.round(bal * 100) / 100,
        dueAmount: bal < 0 ? Math.abs(Math.round(bal * 100) / 100) : 0,
        cashier: cashierUser,
      };

      let res;
      if (activeInvoiceId) {
        res = await api.put(`/invoices/${activeInvoiceId}`, payload);
      } else {
        res = await api.post('/invoices', payload);
      }

      if (res.data?.success) {
        const savedDoc = res.data.data;
        setActiveInvoiceId(savedDoc._id);
        if (!silentAfterPrint) {
          showNotification(
            `Manual Invoice "${savedDoc.invoiceNumber}" saved successfully! Zero stock impact.`,
            'success'
          );

          // Prompt: "Do you wish to print this invoice?" (Standard Windows Yes/No dialog)
          setTimeout(async () => {
            const shouldPrint = await confirm({
              title: 'SOFAST POS - Print Invoice',
              message: 'Do you wish to print this invoice?',
              icon: 'print',
              defaultFocus: 'yes',
            });
            if (shouldPrint) {
              handleBillPrint();
            }
          }, 150);
        }
        if (onInvoiceSaved) {
          onInvoiceSaved(savedDoc);
        }
        return savedDoc;
      } else {
        throw new Error(res.data?.message || 'Save failed');
      }
    } catch (err) {
      console.error('Error saving manual invoice:', err);
      const isConflict = err.response?.status === 409 || err.response?.data?.conflict;
      if (isConflict) {
        // Auto-refresh the manual invoice number so the user can easily re-save
        await fetchNextManualNumber();
        showNotification(
          err.response?.data?.message || 'Invoice number conflict detected. A new number was assigned. Please click Save again.',
          'warning'
        );
      } else {
        const errMsg = err.response?.data?.message || err.message || 'Error saving invoice';
        showNotification(`Failed to save invoice: ${errMsg}`, 'error');
      }
      return null;
    } finally {
      setIsSubmitting(false);
    }
  };

  // Save with Yes/No Print Confirmation
  const handlePromptSaveAndPrint = async () => {
    if (isSubmitting) return;

    if (!invoiceHeader.invoiceNumber.trim()) {
      showNotification('Invoice Number is required', 'error');
      return;
    }

    if (lineItems.length === 0) {
      showNotification('Please add at least one item to save the manual invoice', 'error');
      descInputRef.current?.focus();
      return;
    }

    const choice = await confirmInvoicePrint('Do you wish to print this invoice?');

    // If No or cancelled: do not save and do not print
    if (choice !== 'yes') return;

    // If Yes: Save manual invoice and print bill
    const saved = await handleSaveInvoice(true);
    if (saved) {
      handlePrintManualReceipt();
    }
  };

  // Dedicated Print Helper: Prints thermal receipt and transitions to fresh new manual bill
  const handlePrintManualReceipt = () => {
    setPrintTime(
      new Date().toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      })
    );
    setReceiptPreviewOpen(true);

    let hasTransitioned = false;
    const transitionToNewManual = () => {
      if (hasTransitioned) return;
      hasTransitioned = true;
      window.removeEventListener('afterprint', transitionToNewManual);
      setReceiptPreviewOpen(false);
      handleNewInvoice();
    };

    window.addEventListener('afterprint', transitionToNewManual, { once: true });

    setTimeout(() => {
      try {
        window.print();
      } catch (e) {
        console.warn('window.print error in manual invoice:', e);
      }
      setTimeout(transitionToNewManual, 300);
    }, 200);
  };

  // Bill Print
  const handleBillPrint = async () => {
    if (lineItems.length === 0) {
      showNotification('Cannot print an empty invoice. Add items first.', 'error');
      return;
    }

    // Auto-save if invoice hasn't been saved yet
    if (!activeInvoiceId) {
      const saved = await handleSaveInvoice(true);
      if (!saved) return;
    }

    handlePrintManualReceipt();
  };

  // Delete saved Manual Invoice
  const handleDeleteInvoice = async () => {
    if (!activeInvoiceId) {
      showNotification('No saved manual invoice is currently loaded to delete.', 'info');
      return;
    }

    const confirmDel = await confirm({
      title: 'SOFAST POS - Delete Manual Invoice',
      message: `Are you sure you want to delete Manual Invoice "${invoiceHeader.invoiceNumber}"?\n\nThis will remove the invoice record permanently without affecting stock.`,
      icon: 'warning',
      defaultFocus: 'no',
    });
    if (!confirmDel) return;

    setIsSubmitting(true);
    try {
      const res = await api.delete(`/invoices/${activeInvoiceId}`);
      if (res.data?.success) {
        showNotification(
          `Manual Invoice "${invoiceHeader.invoiceNumber}" deleted successfully. Stock unchanged.`,
          'success'
        );
        handleNewInvoice();
      } else {
        throw new Error(res.data?.message || 'Delete failed');
      }
    } catch (err) {
      console.error('Error deleting invoice:', err);
      const errMsg = err.response?.data?.message || err.message || 'Error deleting invoice';
      showNotification(`Delete failed: ${errMsg}`, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Load existing Manual Invoice into form
  const loadInvoiceData = (inv) => {
    if (!inv) return;
    setActiveInvoiceId(inv._id);
    setInvoiceHeader({
      invoiceNumber: inv.invoiceNumber || '',
      invoiceDate: inv.date ? String(inv.date).split('T')[0] : new Date().toISOString().split('T')[0],
      customerCode: inv.customerCode || inv.cuscode || '',
      customerName: inv.customerName || inv.cusname || 'Walk In Customer',
      customerAddress: inv.customerAddress || '',
      customerTelephone: inv.customerTelephone || '',
      paymentMethod: inv.paymentMethod || 'Cash',
      note: inv.note || inv.remark || '',
      status: inv.status || 'completed',
    });

    if (Array.isArray(inv.lineItems) && inv.lineItems.length > 0) {
      setLineItems(
        inv.lineItems.map((item, idx) => ({
          code: item.code || `MAN-${idx + 1}`,
          description: item.description || 'Manual Item',
          color: item.color || '',
          unit: item.unit || 'PCS',
          quantity: item.quantity || 1,
          sellingPrice: item.sellingPrice || item.price || 0,
          price: item.price || item.sellingPrice || 0,
          discountPercentage: item.discountPercentage || 0,
          discountAmount: item.discountAmount || 0,
          finalPrice: item.finalPrice || item.value || 0,
          value: item.value || item.finalPrice || 0,
          total: item.total || item.finalPrice || 0,
        }))
      );
    } else {
      setLineItems([]);
    }

    setAmountReceived(inv.paidAmount != null ? String(inv.paidAmount) : '');
    setInvoiceLookupOpen(false);
    showNotification(`Manual Invoice "${inv.invoiceNumber}" loaded`, 'info');
  };

  // Open existing manual invoices lookup
  const handleOpenInvoiceLookup = async () => {
    setInvoiceLookupOpen(true);
    try {
      const res = await api.get('/invoices?type=manual&limit=100');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setManualInvoicesList(res.data.data);
      }
    } catch (err) {
      console.warn('Failed to load manual invoices list:', err);
    }
  };

  // Select customer from lookup
  const handleSelectCustomer = (c) => {
    setInvoiceHeader((prev) => ({
      ...prev,
      customerCode: c.code || c.customerCode || '',
      customerName: c.name || c.customerName || 'Walk In Customer',
      customerAddress: c.address || '',
      customerTelephone: c.telephone1 || c.telephone || '',
    }));
    setCustomerLookupOpen(false);
    showNotification(`Customer "${c.name}" selected`, 'info');
  };

  // Reset to Walk-in customer
  const handleResetWalkInCustomer = () => {
    setInvoiceHeader((prev) => ({
      ...prev,
      customerCode: '',
      customerName: 'Walk In Customer',
      customerAddress: '',
      customerTelephone: '',
    }));
    showNotification('Customer reset to Walk-In Customer', 'info');
  };

  // Filtered customers for lookup
  const filteredCustomers = useMemo(() => {
    const q = customerSearchQuery.toLowerCase().trim();
    if (!q) return customersList;
    return customersList.filter(
      (c) =>
        (c.name && c.name.toLowerCase().includes(q)) ||
        (c.code && c.code.toLowerCase().includes(q)) ||
        (c.telephone1 && c.telephone1.includes(q)) ||
        (c.telephone && c.telephone.includes(q))
    );
  }, [customersList, customerSearchQuery]);

  // Filtered manual invoices for lookup
  const filteredInvoices = useMemo(() => {
    const q = invoiceSearchQuery.toLowerCase().trim();
    if (!q) return manualInvoicesList;
    return manualInvoicesList.filter(
      (inv) =>
        (inv.invoiceNumber && inv.invoiceNumber.toLowerCase().includes(q)) ||
        (inv.customerName && inv.customerName.toLowerCase().includes(q))
    );
  }, [manualInvoicesList, invoiceSearchQuery]);

  // Render Thermal Bill Content
  const renderThermalReceiptContent = () => {
    // Sort purchased line items in ascending (A-Z, 0-9) order based on item/product name
    // Applied exclusively to print preview and physical print layout without altering scan/db order
    const sortedPrintLineItems = [...lineItems].sort(compareBillPrintItems);

    const net = invoiceCalculations.netTotal;
    const rcvd = amountReceived === '' ? net : parseFloat(amountReceived) || 0;
    const bal = rcvd - net;

    return (
      <div className="manual-receipt-preview-container">
        <div className="manual-receipt-header">
          <div className="manual-receipt-title">SOFAST (PVT) LTD</div>
          <div className="manual-receipt-subtitle">Dealer for David Pieris Motor Company</div>
          <div>7E, MADDE GODA ROAD, MATHUGAMA</div>
          <div>034-2210680, 074-0295088</div>
          <div className="manual-receipt-title">{companyDetails.companyName}</div>
          {companyDetails.companyDescription && (
            <div className="manual-receipt-subtitle">{companyDetails.companyDescription}</div>
          )}
          {formatCompanyAddress(companyDetails) && (
            <div>{formatCompanyAddress(companyDetails)}</div>
          )}
          {formatCompanyPhones(companyDetails) && (
            <div>{formatCompanyPhones(companyDetails)}</div>
          )}
          {companyDetails.mobileNumber && (
            <div>Mobile: {companyDetails.mobileNumber}</div>
          )}
          {companyDetails.email && (
            <div>{companyDetails.email}</div>
          )}
          <div className="manual-receipt-badge">*** MANUAL INVOICE ***</div>
        </div>

        <div className="manual-receipt-dashed" />

        <div className="manual-receipt-meta-row">
          <span>Inv No: <b>{invoiceHeader.invoiceNumber}</b></span>
          <span>Date: {invoiceHeader.invoiceDate}</span>
        </div>
        <div className="manual-receipt-meta-row">
          <span>Time: {printTime || new Date().toLocaleTimeString()}</span>
          <span>User: {cashierUser}</span>
        </div>
        <div className="manual-receipt-meta-row">
          <span>Cust: {invoiceHeader.customerName}</span>
          <span>Pay: {invoiceHeader.paymentMethod}</span>
        </div>
        {invoiceHeader.customerAddress && (
          <div className="manual-receipt-meta-row">
            <span>Addr: {invoiceHeader.customerAddress}</span>
          </div>
        )}

        <div className="manual-receipt-dashed" />

        <table className="manual-receipt-table">
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>Item Description</th>
              <th style={{ textAlign: 'right' }}>Qty x Rate</th>
              <th style={{ textAlign: 'right' }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {sortedPrintLineItems.map((item, idx) => {
              const gross = (item.quantity || 0) * (item.sellingPrice || 0);
              const disc = item.discountAmount || 0;
              const val = gross - disc;
              return (
                <tr key={idx}>
                  <td style={{ textAlign: 'left', wordBreak: 'break-word' }}>
                    <div><b>{item.description}</b></div>
                    <div style={{ fontSize: '10px', color: '#555' }}>
                      [{item.code}{item.color ? ` - ${item.color}` : ''}] {item.discountPercentage > 0 ? `(${item.discountPercentage}% off)` : ''}
                    </div>
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {item.quantity} {item.unit} x {Number(item.sellingPrice).toFixed(2)}
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 'bold' }}>
                    {val.toFixed(2)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div className="manual-receipt-dashed" />

        <div className="manual-receipt-totals">
          <div className="manual-receipt-total-row">
            <span>Subtotal ({invoiceCalculations.totalItems} items):</span>
            <span>Rs. {invoiceCalculations.subtotal.toFixed(2)}</span>
          </div>
          {invoiceCalculations.totalDiscount > 0 && (
            <div className="manual-receipt-total-row">
              <span>Total Discount:</span>
              <span>- Rs. {invoiceCalculations.totalDiscount.toFixed(2)}</span>
            </div>
          )}
          <div className="manual-receipt-total-row manual-receipt-total-main">
            <span>NET TOTAL:</span>
            <span>Rs. {net.toFixed(2)}</span>
          </div>
          <div className="manual-receipt-total-row">
            <span>Amount Received ({invoiceHeader.paymentMethod}):</span>
            <span>Rs. {rcvd.toFixed(2)}</span>
          </div>
          <div className="manual-receipt-total-row">
            <span>{bal >= 0 ? 'Change / Balance:' : 'Due Amount:'}</span>
            <span><b>Rs. {Math.abs(bal).toFixed(2)}</b></span>
          </div>
        </div>

        {invoiceHeader.note && (
          <>
            <div className="manual-receipt-dashed" />
            <div style={{ fontSize: '10px' }}>
              <b>Note:</b> {invoiceHeader.note}
            </div>
          </>
        )}

        <div className="manual-receipt-dashed" />
        <div className="manual-receipt-footer">
          <div>Goods once sold will not be accepted or exchanged without bill.</div>
          <div style={{ fontWeight: 'bold', marginTop: '4px' }}>Thank You! Come Again</div>
          <div style={{ fontSize: '9px', color: '#666' }}>SOFAST ERP Solutions</div>
          {getBillFooterLines(companyDetails).map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      </div>
    );
  };

  const mainContent = (
    <div className={isModal ? "manual-invoice-modal-content" : "manual-invoice-page"}>
      {/* 1. Classic Windows XP / ERP Titlebar */}
      <div className="manual-invoice-titlebar">
        <div className="manual-invoice-titlebar-brand">
          <span className="manual-invoice-titlebar-icon">📝</span>
          <span className="manual-invoice-titlebar-heading">
            SOFAST MOTORS — MANUAL SALES INVOICE (NON-STOCK ENTRY)
          </span>
        </div>
        <div className="manual-invoice-titlebar-controls">
          <button
            type="button"
            className="manual-win-control-btn"
            title="Minimize"
            onClick={() => { }}
          >
            _
          </button>
          <button
            type="button"
            className="manual-win-control-btn"
            title="Maximize"
            onClick={() => { }}
          >
            □
          </button>
          <button
            type="button"
            className="manual-win-control-btn close"
            title="Close / Back to Sales Invoice"
            onClick={handleClose}
          >
            ✕
          </button>
        </div>
      </div>

      {/* 2. Top Navigation Bar */}
      {!isModal && <ClassicNavbar activeMenu="sales-service" />}

      {/* Notification Toast */}
      {notification && (
        <div className={`manual-invoice-notification ${notification.type}`}>
          <span>
            {notification.type === 'success' ? '✅' : notification.type === 'error' ? '❌' : 'ℹ️'}
          </span>
          <span>{notification.message}</span>
        </div>
      )}

      {/* 3. Main Form Container */}
      <div className="manual-invoice-container">
        {/* Info Banner explaining non-stock nature */}
        <div className="manual-invoice-banner">
          <div className="manual-invoice-banner-text">
            <span className="manual-invoice-badge">NON-STOCK INVOICE</span>
            <span>
              Create, save, and print customer bills for items not registered in Item Master.
              <b> Zero inventory quantities will be modified</b> by this invoice.
            </span>
          </div>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              type="button"
              className="manual-btn manual-btn-small"
              onClick={handleOpenInvoiceLookup}
              title="Search or load previously saved manual invoices"
            >
              🔍 Find Manual Invoice
            </button>
            <button
              type="button"
              className="manual-btn manual-btn-small"
              onClick={handleClose}
              title="Switch back to standard stock sales invoice"
            >
              ↩️ Standard Sales Invoice
            </button>
          </div>
        </div>

        {/* Header Fieldset: Invoice & Customer Info */}
        <fieldset className="manual-fieldset">
          <legend className="manual-legend">Invoice Header & Customer Details</legend>
          <div className="manual-header-grid">
            {/* Invoice Number */}
            <div className="manual-form-group">
              <label className="manual-label">
                <span>Manual Invoice No <span className="required">*</span></span>
                {activeInvoiceId && (
                  <span style={{ color: '#006600', fontSize: '10px' }}>(SAVED)</span>
                )}
              </label>
              <div className="manual-input-with-button">
                <input
                  type="text"
                  className="manual-input read-only"
                  value={invoiceHeader.invoiceNumber}
                  readOnly
                  placeholder="Auto (MAN-XXXX)"
                />
                <button
                  type="button"
                  className="manual-btn manual-btn-small"
                  onClick={fetchNextManualNumber}
                  title="Generate next sequential number"
                >
                  ⚡ Next
                </button>
              </div>
            </div>

            {/* Invoice Date */}
            <div className="manual-form-group">
              <label className="manual-label">
                <span>Invoice Date <span className="required">*</span></span>
              </label>
              <input
                type="date"
                className="manual-input"
                value={invoiceHeader.invoiceDate}
                onChange={(e) =>
                  setInvoiceHeader({ ...invoiceHeader, invoiceDate: e.target.value })
                }
              />
            </div>

            {/* Customer Selection */}
            <div className="manual-form-group">
              <label className="manual-label">
                <span>Customer <span className="required">*</span></span>
                <span
                  style={{
                    color: '#0055ea',
                    cursor: 'pointer',
                    fontSize: '10px',
                    textDecoration: 'underline',
                  }}
                  onClick={handleResetWalkInCustomer}
                  title="Reset to default Walk-In customer"
                >
                  Walk-In
                </span>
              </label>
              <div className="manual-input-with-button">
                <input
                  type="text"
                  className="manual-input"
                  value={invoiceHeader.customerName}
                  onChange={(e) =>
                    setInvoiceHeader({ ...invoiceHeader, customerName: e.target.value })
                  }
                  placeholder="Walk In Customer"
                />
                <button
                  type="button"
                  className="manual-btn manual-btn-small"
                  onClick={() => setCustomerLookupOpen(true)}
                  title="Select from Customer Master"
                >
                  👥 Select
                </button>
              </div>
            </div>

            {/* Payment Method */}
            <div className="manual-form-group">
              <label className="manual-label">Payment Method</label>
              <select
                className="manual-select"
                value={invoiceHeader.paymentMethod}
                onChange={(e) =>
                  setInvoiceHeader({ ...invoiceHeader, paymentMethod: e.target.value })
                }
              >
                <option value="Cash">Cash</option>
                <option value="Card">Card</option>
                <option value="Online Transfer">Online Transfer</option>
                <option value="Cheque">Cheque</option>
              </select>
            </div>

            {/* Customer Address */}
            <div className="manual-form-group" style={{ gridColumn: 'span 2' }}>
              <label className="manual-label">Customer Address</label>
              <input
                type="text"
                className="manual-input"
                value={invoiceHeader.customerAddress}
                onChange={(e) =>
                  setInvoiceHeader({ ...invoiceHeader, customerAddress: e.target.value })
                }
                placeholder="Enter customer address or populate from Customer Master"
              />
            </div>

            {/* Reference / Note */}
            <div className="manual-form-group" style={{ gridColumn: 'span 2' }}>
              <label className="manual-label">Reference / Note</label>
              <input
                type="text"
                className="manual-input"
                value={invoiceHeader.note}
                onChange={(e) => setInvoiceHeader({ ...invoiceHeader, note: e.target.value })}
                placeholder="Optional invoice remarks, supplier notes, or vehicle details"
              />
            </div>
          </div>
        </fieldset>

        {/* Manual Item Entry Section */}
        <fieldset className="manual-fieldset">
          <legend className="manual-legend">Manual Item Entry (No Stock Item Required)</legend>
          <div className="manual-item-entry-grid">
            {/* Item Code (Searchable with F2 and Auto-Fill) */}
            <div className="manual-form-group">
              <label className="manual-label">
                <span>Item Code (F2)</span>
                <span
                  style={{ fontSize: '10px', color: '#0055ea', cursor: 'pointer' }}
                  onClick={() => handleOpenItemLookup('')}
                  title="Open Item Search (F2)"
                >
                  🔍 Search
                </span>
              </label>
              <div className="manual-input-with-button">
                <input
                  ref={codeInputRef}
                  type="text"
                  className="manual-input"
                  placeholder={`MAN-${lineItems.length + 1} (F2)`}
                  list="manual-items-code-datalist"
                  value={itemEntry.code}
                  onChange={handleCodeChange}
                  onKeyDown={handleCodeKeyDown}
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="manual-btn manual-btn-small"
                  onClick={() => handleOpenItemLookup(itemEntry.code)}
                  title="Search Item Master & Manual Items (F2)"
                >
                  🔍
                </button>
              </div>
              <datalist id="manual-items-code-datalist">
                {allAvailableItems.slice(0, 500).map((it) => (
                  <option key={it.code} value={it.code}>
                    {it.code} — {it.description}
                  </option>
                ))}
              </datalist>
            </div>

            {/* Description (Required) */}
            <div className="manual-form-group">
              <label className="manual-label">
                <span>Description <span className="required">*</span></span>
              </label>
              <input
                ref={descInputRef}
                type="text"
                className="manual-input"
                placeholder="Enter or select item description..."
                list="manual-items-desc-datalist"
                value={itemEntry.description}
                onChange={(e) => setItemEntry({ ...itemEntry, description: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    qtyInputRef.current?.focus();
                    qtyInputRef.current?.select();
                  }
                }}
              />
              <datalist id="manual-items-desc-datalist">
                {allAvailableItems.slice(0, 500).map((it, idx) => (
                  <option key={`${it.code}-${idx}`} value={it.description}>
                    {it.code} ({it.unit})
                  </option>
                ))}
              </datalist>
            </div>

            {/* Color */}
            <div className="manual-form-group" style={{ position: 'relative' }} ref={manualColorPaletteRef}>
              <label className="manual-label">Color</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                <div
                  style={{
                    width: '22px',
                    height: '24px',
                    borderRadius: '2px',
                    border: '1px solid #7f9db9',
                    backgroundColor: resolveColorHex(itemEntry.color) || '#ffffff',
                    boxShadow: 'inset 0 0 2px rgba(0,0,0,0.25)',
                    cursor: 'pointer',
                    flexShrink: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                  onClick={() => setShowManualColorPalette((prev) => !prev)}
                  title={itemEntry.color ? `Color: ${itemEntry.color} (Click to open palette)` : 'Click to select Color'}
                >
                  {!itemEntry.color && <span style={{ fontSize: '10px', color: '#999' }}>-</span>}
                </div>
                <input
                  type="text"
                  className="manual-input"
                  style={{
                    width: '85px',
                    borderLeft: resolveColorHex(itemEntry.color)
                      ? `6px solid ${resolveColorHex(itemEntry.color)}`
                      : '1px solid #7f9db9',
                    fontWeight: itemEntry.color ? 'bold' : 'normal',
                  }}
                  placeholder="Color"
                  value={itemEntry.color || ''}
                  onChange={(e) => setItemEntry({ ...itemEntry, color: e.target.value })}
                  autoComplete="off"
                />
                <button
                  type="button"
                  className="manual-btn manual-btn-small"
                  onClick={() => setShowManualColorPalette((prev) => !prev)}
                  title="Choose Color Palette"
                  style={{ padding: '0 4px', height: '24px' }}
                >
                  🎨
                </button>
                <input
                  type="color"
                  ref={manualNativeColorRef}
                  style={{ position: 'absolute', opacity: 0, pointerEvents: 'none', width: 0, height: 0 }}
                  value={
                    /^#([0-9A-F]{3}){1,2}$/i.test(resolveColorHex(itemEntry.color))
                      ? resolveColorHex(itemEntry.color)
                      : '#000000'
                  }
                  onChange={(e) => {
                    setItemEntry((prev) => ({ ...prev, color: e.target.value }));
                    setShowManualColorPalette(false);
                  }}
                />
              </div>

              {showManualColorPalette && (
                <div className="manual-color-palette-popover">
                  <div className="palette-header">
                    <span className="palette-title">Color Palette</span>
                    <button
                      type="button"
                      className="palette-close-btn"
                      onClick={() => setShowManualColorPalette(false)}
                      title="Close"
                    >
                      &times;
                    </button>
                  </div>
                  <div className="palette-grid">
                    {PRESET_COLORS.map((c) => (
                      <button
                        key={c.name}
                        type="button"
                        className="palette-color-btn"
                        style={{ backgroundColor: c.hex }}
                        onClick={() => {
                          setItemEntry((prev) => ({ ...prev, color: c.name }));
                          setShowManualColorPalette(false);
                        }}
                        title={`${c.name} (${c.hex})`}
                      />
                    ))}
                  </div>
                  <div className="palette-footer">
                    <button
                      type="button"
                      className="palette-custom-btn"
                      onClick={() => manualNativeColorRef.current?.click()}
                      title="Custom Color"
                    >
                      Custom...
                    </button>
                    <button
                      type="button"
                      className="palette-clear-btn"
                      onClick={() => {
                        setItemEntry((prev) => ({ ...prev, color: '' }));
                        setShowManualColorPalette(false);
                      }}
                      title="Clear Color"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Unit */}
            <div className="manual-form-group">
              <label className="manual-label">Unit</label>
              <select
                ref={unitSelectRef}
                className="manual-select"
                value={itemEntry.unit}
                onChange={(e) => setItemEntry({ ...itemEntry, unit: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    qtyInputRef.current?.focus();
                    qtyInputRef.current?.select();
                  }
                }}
              >
                <option value="PCS">PCS</option>
                <option value="SET">SET</option>
                <option value="NOS">NOS</option>
                <option value="KG">KG</option>
                <option value="MTR">MTR</option>
                <option value="PKT">PKT</option>
                <option value="BOX">BOX</option>
                <option value="LTR">LTR</option>
              </select>
            </div>

            {/* Quantity (Required > 0) */}
            <div className="manual-form-group">
              <label className="manual-label">
                <span>Qty <span className="required">*</span></span>
              </label>
              <input
                ref={qtyInputRef}
                type="number"
                step="any"
                min="0.001"
                className="manual-input"
                value={itemEntry.quantity}
                onChange={(e) => setItemEntry({ ...itemEntry, quantity: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    priceInputRef.current?.focus();
                    priceInputRef.current?.select();
                  }
                }}
              />
            </div>

            {/* Selling Price (Required >= 0) */}
            <div className="manual-form-group">
              <label className="manual-label">
                <span>Selling Price (Rs.) <span className="required">*</span></span>
              </label>
              <input
                ref={priceInputRef}
                type="number"
                step="0.01"
                min="0"
                className="manual-input"
                placeholder="0.00"
                value={itemEntry.sellingPrice}
                onChange={(e) => setItemEntry({ ...itemEntry, sellingPrice: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (e.shiftKey || e.ctrlKey) {
                      handleAddItem(e);
                    } else {
                      discInputRef.current?.focus();
                      discInputRef.current?.select();
                    }
                  }
                }}
              />
            </div>

            {/* Discount (%) */}
            <div className="manual-form-group">
              <label className="manual-label">Disc (%)</label>
              <input
                ref={discInputRef}
                type="number"
                step="0.01"
                min="0"
                max="100"
                className="manual-input"
                placeholder="0"
                value={itemEntry.discountPercentage}
                onChange={(e) =>
                  setItemEntry({ ...itemEntry, discountPercentage: e.target.value })
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddItem(e);
                  }
                }}
              />
            </div>

            {/* Calculated Line Value Preview */}
            <div className="manual-form-group">
              <label className="manual-label">Line Value (Rs.)</label>
              <div className="manual-calc-preview">
                {liveLinePreview.net.toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </div>
            </div>
          </div>
        </fieldset>

        {/* Items Table */}
        <div className="manual-table-container">
          <table className="manual-table">
            <thead>
              <tr>
                <th style={{ width: '35px' }} className="center">#</th>
                <th style={{ width: '110px' }}>Item Code</th>
                <th>Item Description</th>
                <th style={{ width: '85px' }} className="center">Color</th>
                <th style={{ width: '60px' }} className="center">Unit</th>
                <th style={{ width: '80px' }} className="right">Quantity</th>
                <th style={{ width: '110px' }} className="right">Selling Price</th>
                <th style={{ width: '80px' }} className="right">Disc (%)</th>
                <th style={{ width: '120px' }} className="right">Net Value (Rs.)</th>
                <th style={{ width: '60px' }} className="center">Action</th>
              </tr>
            </thead>
            <tbody>
              {lineItems.length === 0 ? (
                <tr>
                  <td colSpan="10" className="manual-table-empty">
                    No items on this manual invoice yet. Enter an item description, quantity, and selling price above and click <b>Add Item</b>.
                  </td>
                </tr>
              ) : (
                lineItems.map((item, index) => {
                  const gross = (item.quantity || 0) * (item.sellingPrice || 0);
                  const net = gross - (item.discountAmount || 0);
                  return (
                    <tr key={index}>
                      <td className="center">{index + 1}</td>
                      <td><b>{item.code}</b></td>
                      <td>{item.description}</td>
                      <td className="center">
                        {item.color ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <span
                              style={{
                                width: '12px',
                                height: '12px',
                                borderRadius: '2px',
                                backgroundColor: resolveColorHex(item.color) || '#ccc',
                                border: '1px solid #777',
                                display: 'inline-block',
                                flexShrink: 0,
                              }}
                            />
                            <span style={{ fontWeight: 'bold', fontSize: '11px' }}>{item.color}</span>
                          </span>
                        ) : (
                          <span style={{ color: '#aaa' }}>-</span>
                        )}
                      </td>
                      <td className="center">{item.unit || 'PCS'}</td>
                      <td className="right">{Number(item.quantity).toLocaleString()}</td>
                      <td className="right">{Number(item.sellingPrice).toFixed(2)}</td>
                      <td className="right">
                        {item.discountPercentage > 0
                          ? `${item.discountPercentage}%`
                          : '-'}
                      </td>
                      <td className="right bold">{net.toFixed(2)}</td>
                      <td className="center">
                        <button
                          type="button"
                          className="btn-remove-row"
                          onClick={() => handleRemoveItem(index)}
                          title="Remove item from manual invoice"
                        >
                          ✕ Remove
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Bottom Section: Action Buttons & Totals Card */}
        <div className="manual-bottom-panel">
          {/* Action Buttons Panel */}
          <div className="manual-action-bar">
            <div>
              <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#003399', marginBottom: '8px' }}>
                Invoice Operations
              </div>
              <div className="manual-action-buttons-row">
                <button
                  type="button"
                  className="manual-btn"
                  onClick={handleNewInvoice}
                  disabled={isSubmitting}
                  title="Start a fresh new manual invoice (F2)"
                >
                  📄 New (F2)
                </button>

                <button
                  type="button"
                  className="manual-btn manual-btn-success"
                  onClick={handlePromptSaveAndPrint}
                  disabled={isSubmitting || lineItems.length === 0}
                  title="Validate and save manual invoice"
                >
                  {isSubmitting ? '💾 Saving...' : '💾 Save'}
                </button>

                <button
                  type="button"
                  className="manual-btn manual-btn-danger"
                  onClick={handleDeleteInvoice}
                  disabled={isSubmitting || !activeInvoiceId}
                  title="Delete this saved manual invoice"
                >
                  🗑️ Delete
                </button>

                <button
                  type="button"
                  className="manual-btn"
                  onClick={handleClose}
                  disabled={isSubmitting}
                  title="Cancel and close manual invoice form (Esc)"
                >
                  ✖️ Cancel
                </button>
              </div>
            </div>

            {/* Status bar */}
            <div className="manual-status-bar">
              <span>
                Status: <b>{activeInvoiceId ? 'Saved in Database' : 'Unsaved Draft'}</b>
              </span>
              <span>
                Lines: <b>{invoiceCalculations.totalItems}</b> | Total Qty: <b>{invoiceCalculations.totalQuantity}</b>
              </span>
              <span>
                Stock Status: <b style={{ color: '#006600' }}>Zero Stock Modification (Pure Manual)</b>
              </span>
            </div>
          </div>

          {/* Totals & Calculations Card */}
          <div className="manual-totals-card">
            <div className="manual-total-row">
              <span className="manual-total-label">Total Items / Lines:</span>
              <span className="manual-total-val">{invoiceCalculations.totalItems}</span>
            </div>

            <div className="manual-total-row">
              <span className="manual-total-label">Subtotal (Gross):</span>
              <span className="manual-total-val">
                Rs. {invoiceCalculations.subtotal.toFixed(2)}
              </span>
            </div>

            <div className="manual-total-row">
              <span className="manual-total-label">Total Discount:</span>
              <span className="manual-total-val" style={{ color: '#cc0000' }}>
                - Rs. {invoiceCalculations.totalDiscount.toFixed(2)}
              </span>
            </div>

            {/* Prominent Net Total Display */}
            <div className="manual-net-total-display">
              <span className="label">NET TOTAL:</span>
              <span className="amount">
                Rs. {invoiceCalculations.netTotal.toFixed(2)}
              </span>
            </div>

            {/* Amount Received Input */}
            <div className="manual-total-row highlight">
              <span className="manual-total-label">Amount Received:</span>
              <input
                type="number"
                step="0.01"
                min="0"
                style={{
                  width: '120px',
                  textAlign: 'right',
                  fontWeight: 'bold',
                  fontSize: '12px',
                  height: '24px',
                }}
                className="manual-input"
                placeholder={invoiceCalculations.netTotal.toFixed(2)}
                value={amountReceived}
                onChange={(e) => setAmountReceived(e.target.value)}
              />
            </div>

            {/* Balance Calculation */}
            <div className="manual-balance-row">
              <span className="manual-total-label">
                {invoiceCalculations.balance >= 0 ? 'Change / Balance:' : 'Due Balance:'}
              </span>
              <span
                className={`manual-balance-val ${invoiceCalculations.balance >= 0 ? 'positive' : 'negative'
                  }`}
              >
                Rs. {Math.abs(invoiceCalculations.balance).toFixed(2)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Item Search & Lookup Modal */}
      {itemLookupOpen && (
        <div className="manual-modal-overlay">
          <div className="manual-modal-box" style={{ maxWidth: '780px' }}>
            <div className="manual-modal-titlebar">
              <span>Select Item from Master File or Manual Items (F2)</span>
              <button
                type="button"
                className="manual-win-control-btn close"
                onClick={() => setItemLookupOpen(false)}
              >
                ✕
              </button>
            </div>
            <div className="manual-modal-body">
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <input
                  ref={itemSearchInputRef}
                  type="text"
                  className="manual-input"
                  placeholder="Type Item Code or Description to filter... (Press Enter to select, Esc to close)"
                  value={itemSearchQuery}
                  onChange={(e) => {
                    setItemSearchQuery(e.target.value);
                    setItemHighlightedIndex(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setItemLookupOpen(false);
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setItemHighlightedIndex((prev) =>
                        Math.min(filteredLookupItems.length - 1, prev + 1)
                      );
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setItemHighlightedIndex((prev) => Math.max(0, prev - 1));
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      if (filteredLookupItems.length > 0 && filteredLookupItems[itemHighlightedIndex]) {
                        handleSelectLookupItem(filteredLookupItems[itemHighlightedIndex]);
                      }
                    }
                  }}
                  autoFocus
                />
                <span style={{ fontSize: '11px', color: '#0055ea', whiteSpace: 'nowrap', fontWeight: 'bold' }}>
                  {filteredLookupItems.length} found
                </span>
              </div>
              <div style={{ maxHeight: '300px', overflowY: 'auto', border: '1px solid #7f9db9', backgroundColor: '#fff' }}>
                <table className="manual-table">
                  <thead>
                    <tr>
                      <th style={{ width: '130px' }}>Item Code</th>
                      <th>Description</th>
                      <th style={{ width: '60px' }} className="center">Unit</th>
                      <th style={{ width: '100px' }} className="right">Price (Rs.)</th>
                      <th style={{ width: '110px' }} className="center">Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLookupItems.length === 0 ? (
                      <tr>
                        <td colSpan="5" className="center" style={{ padding: '20px', color: '#666' }}>
                          No matching items found for "{itemSearchQuery}". You can enter a new custom item code and description directly.
                        </td>
                      </tr>
                    ) : (
                      filteredLookupItems.map((item, idx) => (
                        <tr
                          key={`${item.code}-${idx}`}
                          style={{
                            cursor: 'pointer',
                            backgroundColor: idx === itemHighlightedIndex ? '#b3d7ff' : undefined,
                          }}
                          onMouseEnter={() => setItemHighlightedIndex(idx)}
                          onClick={() => handleSelectLookupItem(item)}
                        >
                          <td><b>{item.code}</b></td>
                          <td>{item.description}</td>
                          <td className="center">{item.unit || 'PCS'}</td>
                          <td className="right">{Number(item.price || 0).toFixed(2)}</td>
                          <td className="center">
                            <span
                              style={{
                                fontSize: '10px',
                                padding: '1px 6px',
                                borderRadius: '3px',
                                backgroundColor: item.source === 'Manual Item' ? '#e8f5e9' : '#e3f2fd',
                                color: item.source === 'Manual Item' ? '#2e7d32' : '#1565c0',
                                fontWeight: 'bold',
                              }}
                            >
                              {item.source}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="manual-modal-footer">
              <div style={{ fontSize: '11px', color: '#555', marginRight: 'auto' }}>
                Click row or use ↑ / ↓ arrows + Enter to select item
              </div>
              <button
                type="button"
                className="manual-btn"
                onClick={() => setItemLookupOpen(false)}
              >
                Close (Esc)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. Customer Lookup Modal */}
      {customerLookupOpen && (
        <div className="manual-modal-overlay">
          <div className="manual-modal-box">
            <div className="manual-modal-titlebar">
              <span>Select Customer from Master File</span>
              <button
                type="button"
                className="manual-win-control-btn close"
                onClick={() => setCustomerLookupOpen(false)}
              >
                ✕
              </button>
            </div>
            <div className="manual-modal-body">
              <input
                type="text"
                className="manual-input"
                placeholder="Search by customer name, code, or telephone..."
                value={customerSearchQuery}
                onChange={(e) => setCustomerSearchQuery(e.target.value)}
                autoFocus
              />
              <div style={{ maxHeight: '250px', overflowY: 'auto', border: '1px solid #7f9db9' }}>
                <table className="manual-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Name</th>
                      <th>Telephone</th>
                      <th>Address</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCustomers.length === 0 ? (
                      <tr>
                        <td colSpan="4" className="center">No customers found</td>
                      </tr>
                    ) : (
                      filteredCustomers.map((cust) => (
                        <tr
                          key={cust._id}
                          style={{ cursor: 'pointer' }}
                          onClick={() => handleSelectCustomer(cust)}
                        >
                          <td><b>{cust.code || cust.customerCode}</b></td>
                          <td>{cust.name || cust.customerName}</td>
                          <td>{cust.telephone1 || cust.telephone || '-'}</td>
                          <td>{cust.address || '-'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="manual-modal-footer">
              <button
                type="button"
                className="manual-btn"
                onClick={() => setCustomerLookupOpen(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5. Existing Manual Invoices Lookup Modal */}
      {invoiceLookupOpen && (
        <div className="manual-modal-overlay">
          <div className="manual-modal-box">
            <div className="manual-modal-titlebar">
              <span>Find & Re-Open Manual Invoice</span>
              <button
                type="button"
                className="manual-win-control-btn close"
                onClick={() => setInvoiceLookupOpen(false)}
              >
                ✕
              </button>
            </div>
            <div className="manual-modal-body">
              <input
                type="text"
                className="manual-input"
                placeholder="Search by Manual Invoice No (MAN-XXXX) or Customer..."
                value={invoiceSearchQuery}
                onChange={(e) => setInvoiceSearchQuery(e.target.value)}
                autoFocus
              />
              <div style={{ maxHeight: '250px', overflowY: 'auto', border: '1px solid #7f9db9' }}>
                <table className="manual-table">
                  <thead>
                    <tr>
                      <th>Invoice No</th>
                      <th>Date</th>
                      <th>Customer</th>
                      <th className="right">Net Total</th>
                      <th className="center">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredInvoices.length === 0 ? (
                      <tr>
                        <td colSpan="5" className="center">No manual invoices found</td>
                      </tr>
                    ) : (
                      filteredInvoices.map((inv) => (
                        <tr
                          key={inv._id}
                          style={{ cursor: 'pointer' }}
                          onClick={() => loadInvoiceData(inv)}
                        >
                          <td><b>{inv.invoiceNumber}</b></td>
                          <td>{inv.date ? String(inv.date).split('T')[0] : '-'}</td>
                          <td>{inv.customerName || 'Walk In Customer'}</td>
                          <td className="right bold">
                            Rs. {Number(inv.netTotal || inv.total || 0).toFixed(2)}
                          </td>
                          <td className="center">{inv.status || 'completed'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="manual-modal-footer">
              <button
                type="button"
                className="manual-btn"
                onClick={() => setInvoiceLookupOpen(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. Receipt Print Preview Modal */}
      {receiptPreviewOpen && (
        <div className="manual-modal-overlay">
          <div className="manual-modal-box" style={{ maxWidth: '400px' }}>
            <div className="manual-modal-titlebar">
              <span>Thermal Receipt Preview (80mm)</span>
              <button
                type="button"
                className="manual-win-control-btn close"
                onClick={() => setReceiptPreviewOpen(false)}
              >
                ✕
              </button>
            </div>
            <div className="manual-modal-body" style={{ background: '#777777', padding: '10px' }}>
              {renderThermalReceiptContent()}
            </div>
            <div className="manual-modal-footer">
              <button
                type="button"
                className="manual-btn manual-btn-primary"
                onClick={handlePrintManualReceipt}
              >
                🖨️ Print Again
              </button>
              <button
                type="button"
                className="manual-btn"
                onClick={() => setReceiptPreviewOpen(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 7. Dedicated Print Element for Browser Print (@media print) */}
      <div id="manual-thermal-print-area">
        {renderThermalReceiptContent()}
      </div>
    </div>
  );

  if (isModal) {
    return (
      <div className="manual-invoice-modal-overlay">
        <div
          className="manual-invoice-modal-window"
          role="dialog"
          aria-modal="true"
          aria-label="Manual Sales Invoice"
        >
          {mainContent}
        </div>
      </div>
    );
  }

  return mainContent;
}

export default ManualInvoice;
