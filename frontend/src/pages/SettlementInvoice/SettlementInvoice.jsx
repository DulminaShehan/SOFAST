import { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { handleEnterNavigation } from '../../hooks/useEnterKeyNavigation';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useConfirm } from '../../context/ConfirmContext';
import { compareBillPrintItems } from '../../utils/itemSort';
import './SettlementInvoice.css';
import { displayCustomerName } from '../../utils/dailySales';

/**
 * SOFAST POS — Professional Desktop ERP Customer Settlement Module
 * Exclusively for Customer Invoice Settlements (no supplier/GRN fields).
 * - Top panel: Invoice No. (with lookup), Customer, Value, Balance
 * - Entry row: Date, Amount, Method, Cheque No, Date Realized, Bank, Receipt No
 *   (cheque/bank fields shown when the selected payment method requires them); Save, Delete, New
 * - Payment history grid (click a row to edit/delete) and a bottom status strip
 * - Dedicated Thermal Bill & Receipt Printing
 */
function SettlementInvoice({
  isModal = false,
  initialInvoice = null,
  initialInvoiceNumber = '',
  refundMode = false,
  refundData = null,
  onClose,
  onSettlementSaved,
  onRefundConfirmed,
} = {}) {
  const navigate = useNavigate();
  const { confirmSave, confirmDelete } = useConfirmDialog();
  const location = useLocation();
  const { isAdmin } = useAuth();
  const { confirm } = useConfirm();

  // Backend Data Lists
  const [invoicesList, setInvoicesList] = useState([]);
  const [banksList, setBanksList] = useState([]);
  const [settlementsList, setSettlementsList] = useState([]);
  const [loading, setLoading] = useState(false);
  const [notification, setNotification] = useState(null);

  // Section 1: Customer Invoice Information
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [selectedInvoiceNumber, setSelectedInvoiceNumber] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toLocaleDateString('en-CA'));
  const [cashierUser, setCashierUser] = useState(
    localStorage.getItem('username') || localStorage.getItem('userCode') || 'Admin'
  );

  // Section 2: Payment / Settlement Inputs
  const [paymentDate, setPaymentDate] = useState(new Date().toLocaleDateString('en-CA'));
  const [paymentAmount, setPaymentAmount] = useState('');
  const [receivedInput, setReceivedInput] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [chequeNo, setChequeNo] = useState('');
  const [dateRealized, setDateRealized] = useState(new Date().toLocaleDateString('en-CA'));
  const [bank, setBank] = useState('');
  const [receiptNo, setReceiptNo] = useState('');
  // One bill paid with more than one method (e.g. Cash 7,000 + Online Transfer 3,000): payments added with "+ Add"
  const [pendingPayments, setPendingPayments] = useState([]);

  // Selected settlement in History table for editing/deletion
  const [selectedSettlementId, setSelectedSettlementId] = useState(null);

  // Modals & Popups
  const [invoiceLookupOpen, setInvoiceLookupOpen] = useState(false);
  const [invoiceSearchQuery, setInvoiceSearchQuery] = useState('');
  const [receiptPreviewOpen, setReceiptPreviewOpen] = useState(false);

  // Current time for thermal receipt
  const [currentTime, setCurrentTime] = useState(
    new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
  );

  const showNotification = (msg, type = 'success') => {
    setNotification({ message: msg, type });
    setTimeout(() => {
      setNotification(null);
    }, 4000);
  };

  // Fetch Initial Data (Invoices, Banks, Next Receipt)
  const fetchInitialData = async () => {
    try {
      setLoading(true);
      const [invsRes, banksRes, recRes] = await Promise.all([
        api.get('/invoices?type=standard&limit=250').catch(() => null),
        api.get('/settlements/banks').catch(() => null),
        api.get('/settlements/next-receipt').catch(() => null),
      ]);

      let availableInvoices = [];
      if (invsRes?.data?.data) {
        availableInvoices = invsRes.data.data.filter(
          (inv) => !inv.isManualInvoice && inv.invoiceType !== 'Manual' && !String(inv.invoiceNumber || '').toUpperCase().startsWith('MAN-')
        );
        setInvoicesList(availableInvoices);
      }
      if (banksRes?.data?.data) {
        setBanksList(banksRes.data.data);
      }
      if (recRes?.data?.data?.receiptNo) {
        setReceiptNo(recRes.data.data.receiptNo);
      }

      // Check if routed with modal props or navigation state
      const targetInv = initialInvoice || location.state?.invoice;
      const targetInvNum = initialInvoiceNumber || location.state?.invoiceNumber;

      if (targetInv) {
        handleSelectInvoice(targetInv);
      } else if (targetInvNum) {
        const invNum = String(targetInvNum).trim();
        const match = availableInvoices.find(
          (i) => String(i.invoiceNumber).toLowerCase() === invNum.toLowerCase() || String(i.no) === invNum
        );
        if (match) {
          handleSelectInvoice(match);
        } else {
          api.get(`/invoices/${invNum}`).then((single) => {
            if (single?.data?.data) handleSelectInvoice(single.data.data);
          }).catch(() => null);
        }
      }
    } catch (e) {
      showNotification('Failed to initialize Settlement data', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchInitialData();
  }, [location.state, initialInvoice, initialInvoiceNumber]);

  // Fetch Settlements for Selected Invoice
  const fetchInvoiceSettlements = async (invNum) => {
    if (!invNum) {
      setSettlementsList([]);
      return;
    }
    try {
      const res = await api.get(`/settlements/invoice/${invNum}`);
      if (res.data?.data) {
        setSettlementsList(res.data.data);
      }
    } catch (e) {
      setSettlementsList([]);
    }
  };

  // Handle Invoice Selection
  const handleSelectInvoice = (inv) => {
    if (inv && (inv.isManualInvoice || inv.invoiceType === 'Manual' || String(inv.invoiceNumber || '').toUpperCase().startsWith('MAN-'))) {
      showNotification(`Invoice '${inv.invoiceNumber}' is a Manual Invoice and cannot be settled in standard Settlements.`, 'warning');
      return;
    }
    if (!inv) {
      setSelectedInvoice(null);
      setSelectedInvoiceNumber('');
      setCustomerName('');
      setCustomerAddress('');
      setPaymentAmount('');
      setReceivedInput('');
      setPaymentMethod('Cash');
      setChequeNo('');
      setDateRealized(new Date().toLocaleDateString('en-CA'));
      setBank('');
      setSelectedSettlementId(null);
      setSettlementsList([]);
      setPendingPayments([]);
      return;
    }

    setSelectedInvoice(inv);
    setSelectedInvoiceNumber(inv.invoiceNumber || String(inv.no));
    setCustomerName(inv.customerName || !inv.customerCode ? displayCustomerName(inv.customerName) : `${inv.customerCode}`);

    const addr = inv.customerAddress || '';
    const tel = inv.customerTelephone || inv.telephone || '';
    setCustomerAddress(tel && !addr.includes(tel) ? (addr ? `${addr}\n${tel}` : tel) : addr);

    if (inv.date) {
      try {
        setInvoiceDate(new Date(inv.date).toISOString().split('T')[0]);
      } catch (e) {
        setInvoiceDate(new Date().toLocaleDateString('en-CA'));
      }
    }

    // Reset payment inputs
    setPaymentAmount('');
    setReceivedInput('');
    setPaymentMethod('Cash');
    setChequeNo('');
    setDateRealized(new Date().toLocaleDateString('en-CA'));
    setBank('');
    setSelectedSettlementId(null);
    setPendingPayments([]);

    fetchInvoiceSettlements(inv.invoiceNumber || String(inv.no));
    setInvoiceLookupOpen(false);
  };

  // =========================================================================
  // CORE BUSINESS CALCULATIONS
  // =========================================================================
  const round2 = (val) => Math.round((Number(val) || 0) * 100) / 100;

  // Older rows were saved as 'Bank' / 'Bank Transfer': show them as Online Transfer
  const methodLabel = (m) => {
    const v = String(m || '').trim();
    if (!v) return 'Cash';
    if (/^bank( transfer)?$|online/i.test(v)) return 'Online Transfer';
    return v;
  };

  const formatCurrency = (val) => {
    if (val === undefined || val === null || val === '') return '';
    const num = Number(val);
    if (isNaN(num)) return '';
    return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  const [isSubmitting, setIsSubmitting] = useState(false);

  // 1. Invoice Totals from Real Database Record
  const invoiceTotalGross = selectedInvoice
    ? (selectedInvoice.lineItems && selectedInvoice.lineItems.length > 0
        ? selectedInvoice.lineItems.reduce(
            (sum, li) => sum + (parseFloat(li.price || li.unitPrice || 0) * parseFloat(li.quantity || li.qty || 1)),
            0
          )
        : parseFloat(selectedInvoice.subTotal || selectedInvoice.amountToPay || selectedInvoice.netTotal || 0))
    : 0;

  const invoiceLineDiscounts = selectedInvoice
    ? (selectedInvoice.lineItems && selectedInvoice.lineItems.length > 0
        ? selectedInvoice.lineItems.reduce((sum, li) => sum + parseFloat(li.discountAmount || 0), 0) + (parseFloat(selectedInvoice.specialDiscount) || 0)
        : (parseFloat(selectedInvoice.specialDiscount) || 0))
    : 0;

  // 2. Returns Amount
  const invoiceReturnAmount = selectedInvoice
    ? round2(Number(selectedInvoice.returnAmount || selectedInvoice.goodReturnAmount || 0))
    : 0;

  const originalInvoiceValue = selectedInvoice
    ? round2(Number(selectedInvoice.amountToPay ?? selectedInvoice.netTotal ?? Math.max(0, invoiceTotalGross - invoiceLineDiscounts)))
    : 0;

  const amountToBePaid = selectedInvoice ? round2(Math.max(0, invoiceTotalGross - invoiceLineDiscounts - invoiceReturnAmount)) : 0;

  // 3. Previously Saved Settlements Sum from MongoDB
  const previouslyAppliedPayments = selectedInvoice
    ? round2(settlementsList.reduce((sum, s) => sum + (Number(s.amount) || 0), 0))
    : 0;

  // 4. Outstanding Current Balance
  const currentBalance = selectedInvoice
    ? (settlementsList.length > 0
        ? round2(Math.max(0, amountToBePaid - previouslyAppliedPayments))
        : (selectedInvoice.isSettled === true || (selectedInvoice.paymentStatus === 'paid' && Number(selectedInvoice.dueAmount) === 0 && Number(selectedInvoice.paidAmount) > 0)
            ? 0
            : (selectedInvoice.dueAmount !== undefined && Number(selectedInvoice.dueAmount) > 0
                ? round2(Number(selectedInvoice.dueAmount))
                : amountToBePaid)))
    : 0;

  // 4b. Payments already added with "+ Add" for this receipt (not saved yet)
  const pendingTotal = round2(pendingPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0));
  const pendingReceived = round2(pendingPayments.reduce((sum, p) => sum + (Number(p.received) || Number(p.amount) || 0), 0));
  const fullBalance = currentBalance;
  // What is still to pay for the row being typed now
  const rowBalance = round2(Math.max(0, fullBalance - pendingTotal));

  // 5. Current Typed Payment Calculations
  const hasTypedPayment = paymentAmount !== '' && !isNaN(parseFloat(paymentAmount));
  const typedAmount = hasTypedPayment ? round2(parseFloat(paymentAmount)) : 0;
  const hasTypedReceived = receivedInput !== '' && !isNaN(parseFloat(receivedInput));
  const typedReceived = hasTypedReceived ? round2(parseFloat(receivedInput)) : 0;

  const amountAppliedVal = hasTypedPayment && typedAmount > 0
    ? round2(Math.min(typedAmount, rowBalance))
    : (hasTypedReceived && typedReceived > 0 ? round2(Math.min(typedReceived, rowBalance)) : 0);
  const amountReceivedVal = hasTypedReceived && typedReceived > 0
    ? typedReceived
    : (hasTypedPayment && typedAmount > 0 ? typedAmount : 0);
  const changeCashReturnVal = amountReceivedVal > 0
    ? round2(Math.max(0, amountReceivedVal - amountAppliedVal))
    : 0;

  const totalAmountReceivedVal = round2(previouslyAppliedPayments + amountAppliedVal);
  const balanceAfterVal = (hasTypedPayment && typedAmount > 0) || (hasTypedReceived && typedReceived > 0)
    ? round2(Math.max(0, rowBalance - amountAppliedVal))
    : rowBalance;

  // Signed Balance = Amount Received - Remaining Bill Value (positive = excess/credit, 0 = settled, negative = owes)
  const signedBalanceBefore = selectedInvoice ? round2(-currentBalance) : 0;
  const signedBalanceAfter = selectedInvoice ? round2(pendingReceived + amountReceivedVal - fullBalance) : 0;

  // Inject zero-margin 80mm @page rule so browsers suppress URL/date/title/page headers & footers
  const injectThermalPageStyle = () => {
    const pageStyleId = 'sofast-dynamic-print-page-style';
    let styleTag = document.getElementById(pageStyleId);
    if (!styleTag) {
      styleTag = document.createElement('style');
      styleTag.id = pageStyleId;
      document.head.appendChild(styleTag);
    }
    styleTag.innerHTML = `@page { size: 80mm auto; margin: 0mm !important; }`;
    return styleTag;
  };

  // Print Bill / Thermal Receipt handler
  const handlePrintBill = () => {
    if (!selectedInvoiceNumber && (!selectedInvoice || !selectedInvoice.invoiceNumber)) {
      showNotification('Please select an Invoice first before printing the bill', 'error');
      return;
    }

    const styleTag = injectThermalPageStyle();
    const cleanup = () => {
      window.removeEventListener('afterprint', cleanup);
      if (styleTag && styleTag.parentNode) styleTag.parentNode.removeChild(styleTag);
    };
    window.addEventListener('afterprint', cleanup, { once: true });

    setCurrentTime(
      new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
    );

    requestAnimationFrame(() => {
      setTimeout(() => {
        window.print();
        setTimeout(cleanup, 300);
      }, 50);
    });
  };

  const handlePrintReceipt = handlePrintBill;

  // Opened from Invoice > Create Invoice: Save Payment prints the bill and goes back to a new invoice
  const returnToInvoice = location.state?.returnTo === '/invoice';
  const printBillAndReturnToInvoice = () => {
    const styleTag = injectThermalPageStyle();
    let done = false;
    const goBack = () => {
      if (done) return;
      done = true;
      window.removeEventListener('afterprint', goBack);
      if (styleTag && styleTag.parentNode) styleTag.parentNode.removeChild(styleTag);
      navigate('/invoice', { replace: true });
    };
    setCurrentTime(
      new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
    );
    window.addEventListener('afterprint', goBack, { once: true });
    requestAnimationFrame(() => {
      setTimeout(() => {
        try {
          window.print();
        } catch (e) {
          console.error('window.print error:', e);
          showNotification('Printing failed. The payment is saved.', 'error');
        }
        // Fallback when afterprint does not fire (print() returns synchronously in most browsers)
        setTimeout(goBack, 300);
      }, 120);
    });
  };

  // Row selection in History table: load record into form for editing or deletion
  const handleSelectHistoryRow = (st) => {
    if (selectedSettlementId === st._id) {
      // Deselect and clear
      setSelectedSettlementId(null);
      handleClearPaymentInputs();
      return;
    }

    setSelectedSettlementId(st._id);
    if (st.date) {
      try {
        setPaymentDate(new Date(st.date).toISOString().split('T')[0]);
      } catch (e) {
        setPaymentDate(new Date().toLocaleDateString('en-CA'));
      }
    }
    setPaymentAmount(st.received !== undefined && st.received !== null ? String(st.received) : String(st.amount || ''));
    setPaymentMethod(methodLabel(st.method));
    setPendingPayments([]);
    setChequeNo(st.chequeNo || '');
    setDateRealized(st.dateRealized || '');
    setBank(st.bank || '');
    setReceiptNo(st.receiptNo || '');

    showNotification(`Selected settlement #${st.receiptNo || st.no} for editing/deletion`, 'info');
  };

  // Button: Clear Payment Inputs (keeps selected invoice intact)
  const handleClearPaymentInputs = () => {
    setSelectedSettlementId(null);
    setPaymentAmount('');
    setReceivedInput('');
    setPaymentMethod('Cash');
    setChequeNo('');
    setDateRealized(new Date().toLocaleDateString('en-CA'));
    setBank('');
    setPendingPayments([]);
    showNotification('Payment fields cleared', 'info');
  };

  // Button: New (Clears payment inputs and loads fresh next receipt number)
  const handleNew = async () => {
    setSelectedSettlementId(null);
    setPaymentAmount('');
    setReceivedInput('');
    setPaymentMethod('Cash');
    setChequeNo('');
    setDateRealized(new Date().toLocaleDateString('en-CA'));
    setBank('');
    setPendingPayments([]);
    setPaymentDate(new Date().toLocaleDateString('en-CA'));

    try {
      const recRes = await api.get('/settlements/next-receipt');
      if (recRes?.data?.data?.receiptNo) {
        setReceiptNo(recRes.data.data.receiptNo);
      }
    } catch (e) {
      // Retain existing receiptNo
    }

    showNotification('Ready for new settlement entry', 'info');
  };

  // Checks the typed row; returns an error message or ''
  const validatePaymentRow = (method) => {
    if (method === 'Cheque') {
      if (!chequeNo.trim()) return 'Please enter the Cheque Number for cheque payment';
      if (!bank.trim()) return 'Please select or enter the Bank for cheque payment';
    } else if (method === 'Credit Note' && !chequeNo.trim()) {
      return 'Please enter the Credit Note number';
    }
    return '';
  };

  const currentRowAsPayment = () => {
    const method = paymentMethod || 'Cash';
    return {
      method,
      amount: amountAppliedVal,
      received: method === 'Cash' ? amountReceivedVal : amountAppliedVal,
      chequeNo: method === 'Cheque' || method === 'Credit Note' ? chequeNo.trim() : '',
      bank: method === 'Cheque' || method === 'Online Transfer' ? bank.trim() : '',
      dateRealized: method === 'Cheque' && dateRealized ? dateRealized.trim() : '',
    };
  };

  // Button: + Add  (keep this payment and type the next one, e.g. Cash 7,000 then Online Transfer 3,000)
  const handleAddPaymentLine = () => {
    if (!selectedInvoice || !selectedInvoiceNumber) {
      showNotification('Please select an Invoice first', 'error');
      return;
    }
    if (selectedSettlementId) {
      showNotification('Click New first: "+ Add" is for a new receipt, not for editing a saved payment', 'error');
      return;
    }
    if (rowBalance <= 0) {
      showNotification('The full bill value is already added', 'error');
      return;
    }
    if (!hasTypedPayment || typedAmount <= 0) {
      showNotification('Type the Amount for this payment method first', 'error');
      return;
    }
    const method = paymentMethod || 'Cash';
    const err = validatePaymentRow(method);
    if (err) {
      showNotification(err, 'error');
      return;
    }
    if (method !== 'Cash' && typedAmount > rowBalance) {
      showNotification(`${method} amount is more than the balance (Rs. ${formatCurrency(rowBalance)}). Only cash can be more than the bill.`, 'error');
      return;
    }
    const line = currentRowAsPayment();
    setPendingPayments((prev) => [...prev, line]);
    setPaymentAmount('');
    setReceivedInput('');
    setChequeNo('');
    setBank('');
    // Next payment is usually the other method
    setPaymentMethod(method === 'Cash' ? 'Online Transfer' : 'Cash');
    showNotification(`${method} Rs. ${formatCurrency(line.amount)} added. Balance to pay: Rs. ${formatCurrency(round2(rowBalance - line.amount))}`, 'info');
  };

  const handleRemovePaymentLine = (idx) => {
    setPendingPayments((prev) => prev.filter((_, i) => i !== idx));
  };

  // Button: Save Payment (Create or Update with Confirmation)
  const handleSavePayment = async () => {
    if (isSubmitting || loading) return;

    if (!selectedInvoice || !selectedInvoiceNumber) {
      showNotification('Please select an Invoice first', 'error');
      return;
    }

    // Split payment: the "+ Add" lines plus the row still typed (if any)
    if (pendingPayments.length > 0 && !selectedSettlementId) {
      const lines = [...pendingPayments];
      if (hasTypedPayment && typedAmount > 0) {
        const err = validatePaymentRow(paymentMethod || 'Cash');
        if (err) {
          showNotification(err, 'error');
          return;
        }
        lines.push(currentRowAsPayment());
      }
      await saveSplitPayments(lines);
      return;
    }

    if (!hasTypedPayment || typedAmount <= 0) {
      showNotification('Please enter a valid Payment Amount greater than 0', 'error');
      return;
    }

    if (!selectedSettlementId && currentBalance <= 0) {
      showNotification('This invoice is already fully paid and settled', 'error');
      return;
    }

    const method = paymentMethod || 'Cash';

    // Only require cheque details when the selected payment method requires them
    const rowErr = validatePaymentRow(method);
    if (rowErr) {
      showNotification(rowErr, 'error');
      return;
    }

    const isEditing = Boolean(selectedSettlementId);
    const confirmMessage = isEditing
      ? `Do you wish to update settlement receipt #${receiptNo}?`
      : 'Do you wish to save this settlement payment?';

    const confirmed = await confirm({
      title: isEditing ? 'SOFAST POS - Update Payment' : 'SOFAST POS - Save Payment',
      message: confirmMessage,
      icon: 'question',
      defaultFocus: 'yes',
    });
    if (!confirmed) return;

    const payload = {
      invoiceNumber: selectedInvoiceNumber,
      amount: amountAppliedVal,
      method,
      received: amountReceivedVal,
      change: changeCashReturnVal,
      chequeNo: chequeNo.trim(),
      bank: bank.trim(),
      dateRealized: dateRealized ? dateRealized.trim() : '',
      date: paymentDate,
      receiptNo: receiptNo.trim(),
    };

    try {
      setIsSubmitting(true);
      setLoading(true);

      let res;
      if (isEditing) {
        try {
          res = await api.put(`/settlements/${selectedSettlementId}`, payload);
        } catch (err) {
          if (err.response?.status === 404 || err.response?.status === 405) {
            await api.delete(`/settlements/${selectedSettlementId}`);
            res = await api.post('/settlements', payload);
          } else {
            throw err;
          }
        }
      } else {
        res = await api.post('/settlements', payload);
      }

      if (res.data?.success) {
        showNotification(res.data.message || 'Settlement saved successfully!', 'success');
        if (onSettlementSaved) {
          onSettlementSaved(res.data);
          // Opened from Create Invoice: that page closes this window and prints the one bill.
          // Stop here so the "print this settlement receipt?" prompt below never prints a second copy.
          if (isModal) return;
        }

        // From Create Invoice full-page navigation: print the bill and return to a new invoice.
        if (returnToInvoice && !isModal && !isEditing) {
          printBillAndReturnToInvoice();
          return;
        }

        // Update local invoice state
        if (res.data.invoice) {
          setSelectedInvoice((prev) =>
            prev
              ? {
                  ...prev,
                  dueAmount: res.data.invoice.remainingBalance,
                  paidAmount: res.data.invoice.totalPaid,
                  amountReceived: res.data.invoice.totalPaid,
                  paymentStatus: res.data.invoice.paymentStatus,
                  isSettled: res.data.invoice.isSettled,
                }
              : null
          );
        }

        // Refresh settlements list for this invoice
        await fetchInvoiceSettlements(selectedInvoiceNumber);

        // Refresh global invoices list
        const invsRes = await api.get('/invoices?type=standard&limit=250').catch(() => null);
        if (invsRes?.data?.data) {
          const standardOnly = invsRes.data.data.filter(
            (inv) => !inv.isManualInvoice && inv.invoiceType !== 'Manual' && !String(inv.invoiceNumber || '').toUpperCase().startsWith('MAN-')
          );
          setInvoicesList(standardOnly);
        }

        // Fetch next receipt number
        const recRes = await api.get('/settlements/next-receipt').catch(() => null);
        if (recRes?.data?.data?.receiptNo) {
          setReceiptNo(recRes.data.data.receiptNo);
        }

        // Reset payment entry inputs
        setSelectedSettlementId(null);
        setPaymentAmount('');
        setReceivedInput('');
        setChequeNo('');
        setDateRealized(new Date().toLocaleDateString('en-CA'));
        setBank('');

        // Prompt: "Do you wish to print this settlement receipt?" (Standard Windows Yes/No dialog)
        setTimeout(async () => {
          const shouldPrint = await confirm({
            title: 'SOFAST POS - Print Settlement',
            message: 'Do you wish to print this settlement receipt?',
            icon: 'print',
            defaultFocus: 'yes',
          });
          if (shouldPrint) {
            handlePrintBill();
          }
        }, 150);
      }
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to save Settlement';
      showNotification(msg, 'error');
    } finally {
      setIsSubmitting(false);
      setLoading(false);
    }
  };

  // Saves every payment of a split bill in one go (backend saves all or nothing)
  const saveSplitPayments = async (lines) => {
    const total = round2(lines.reduce((sum, l) => sum + (Number(l.amount) || 0), 0));
    const listText = lines.map((l) => `${l.method} Rs. ${formatCurrency(l.amount)}`).join(' + ');
    const confirmed = await confirm({
      title: 'SOFAST POS - Save Payment',
      message: `Save these payments?\n${listText}\nTotal: Rs. ${formatCurrency(total)}`,
      icon: 'question',
      defaultFocus: 'yes',
    });
    if (!confirmed) return;

    try {
      setIsSubmitting(true);
      setLoading(true);
      const res = await api.post('/settlements', {
        invoiceNumber: selectedInvoiceNumber,
        date: paymentDate,
        receiptNo: receiptNo.trim(),
        payments: lines,
      });
      if (!res.data?.success) return;

      showNotification(res.data.message || 'Payments saved successfully!', 'success');
      if (onSettlementSaved) {
        onSettlementSaved(res.data);
        if (isModal) return;
      }
      if (returnToInvoice && !isModal) {
        // Load the saved payments first so the printed bill lists each method
        await fetchInvoiceSettlements(selectedInvoiceNumber);
        setPendingPayments([]);
        setPaymentAmount('');
        setReceivedInput('');
        printBillAndReturnToInvoice();
        return;
      }
      if (res.data.invoice) {
        setSelectedInvoice((prev) =>
          prev
            ? {
                ...prev,
                dueAmount: res.data.invoice.remainingBalance,
                paidAmount: res.data.invoice.totalPaid,
                amountReceived: res.data.invoice.totalPaid,
                paymentStatus: res.data.invoice.paymentStatus,
                isSettled: res.data.invoice.isSettled,
              }
            : null
        );
      }
      await fetchInvoiceSettlements(selectedInvoiceNumber);
      const recRes = await api.get('/settlements/next-receipt').catch(() => null);
      if (recRes?.data?.data?.receiptNo) setReceiptNo(recRes.data.data.receiptNo);
      setPendingPayments([]);
      setSelectedSettlementId(null);
      setPaymentAmount('');
      setReceivedInput('');
      setPaymentMethod('Cash');
      setChequeNo('');
      setBank('');
      setDateRealized(new Date().toLocaleDateString('en-CA'));

      setTimeout(async () => {
        const shouldPrint = await confirm({
          title: 'SOFAST POS - Print Settlement',
          message: 'Do you wish to print this settlement receipt?',
          icon: 'print',
          defaultFocus: 'yes',
        });
        if (shouldPrint) handlePrintBill();
      }, 150);
    } catch (err) {
      showNotification(err.response?.data?.message || 'Failed to save payments', 'error');
    } finally {
      setIsSubmitting(false);
      setLoading(false);
    }
  };

  // Button: Delete Settlement (with Confirmation)
  const handleDeleteSettlement = async () => {
    if (!selectedSettlementId) {
      showNotification('Please select a settlement row from Settlement History table below to delete', 'error');
      return;
    }

    const confirmDel = await confirm({
      title: 'SOFAST POS - Delete Settlement',
      message: 'Are you sure you want to delete this settlement record? The amount will be restored to the invoice balance.',
      icon: 'warning',
      defaultFocus: 'no',
    });
    if (!confirmDel) return;

    try {
      setLoading(true);
      const res = await api.delete(`/settlements/${selectedSettlementId}`);
      if (res.data?.success) {
        showNotification(res.data.message || 'Settlement deleted and balance restored', 'success');

        await fetchInvoiceSettlements(selectedInvoiceNumber);

        if (res.data.data?.restoredBalance !== undefined) {
          setSelectedInvoice((prev) =>
            prev ? { ...prev, dueAmount: res.data.data.restoredBalance } : null
          );
        }

        const invsRes = await api.get('/invoices?type=standard&limit=250').catch(() => null);
        if (invsRes?.data?.data) {
          const standardOnly = invsRes.data.data.filter(
            (inv) => !inv.isManualInvoice && inv.invoiceType !== 'Manual' && !String(inv.invoiceNumber || '').toUpperCase().startsWith('MAN-')
          );
          setInvoicesList(standardOnly);
        }

        setSelectedSettlementId(null);
        handleClearPaymentInputs();
      }
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to delete Settlement';
      showNotification(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  // Line items for the thermal receipt
  const displayLineItems = selectedInvoice?.lineItems || [];

  // Filtered invoices for lookup modal (Standard invoices only)
  const filteredInvoices = invoicesList
    .filter((inv) => !inv.isManualInvoice && inv.invoiceType !== 'Manual' && !String(inv.invoiceNumber || '').toUpperCase().startsWith('MAN-'))
    .filter((inv) => {
      const q = invoiceSearchQuery.toLowerCase().trim();
      if (!q) return true;
      return (
        inv.invoiceNumber?.toLowerCase().includes(q) ||
        inv.customerCode?.toLowerCase().includes(q) ||
        displayCustomerName(inv.customerName).toLowerCase().includes(q) ||
        inv.date?.toLowerCase().includes(q)
      );
    });

  // Saved payments of this bill, added up by method, for the printed bill
  const paidByMethod = Object.entries(
    settlementsList.reduce((acc, st) => {
      const m = methodLabel(st.method);
      acc[m] = round2((acc[m] || 0) + (Number(st.amount) || 0));
      return acc;
    }, {})
  );

  // Reusable Compact Thermal Receipt Component
  const renderThermalReceiptContent = () => {
    const sortedPrintLineItems = [...displayLineItems].sort(compareBillPrintItems);

    return (
      <div className="thermal-receipt">
        <div className="thermal-receipt-header">
          <div className="thermal-receipt-title">SOFA ST (PVT) LTD</div>
          <div className="thermal-receipt-subtitle">Dealer for David Peris Motor Company</div>
          <div className="thermal-receipt-address">7E, MADDE GODA ROAD, MATHUGAMA</div>
          <div className="thermal-receipt-address">034-2210680, 074-0295088</div>
        </div>

        <div className="thermal-receipt-dashed"></div>

        <div className="thermal-receipt-meta">
          <div className="thermal-receipt-meta-row">
            <span>Date: {invoiceDate}</span>
            <span>Time: {currentTime}</span>
          </div>
          <div className="thermal-receipt-meta-row">
            <span>Inv No: {selectedInvoiceNumber || '-'}</span>
            <span>User: {cashierUser}</span>
          </div>
          {customerName && (
            <div className="thermal-receipt-meta-row">
              <span>Customer: {customerName}</span>
            </div>
          )}
        </div>

        <div className="thermal-receipt-dashed"></div>

        {/* Items Table */}
        <table className="thermal-receipt-table">
          <thead>
            <tr>
              <th className="thermal-th-item" style={{ textAlign: 'left' }}>Item</th>
              <th className="thermal-th-qtyrate" style={{ textAlign: 'right' }}>Qty x Rate</th>
              <th className="thermal-th-amount" style={{ textAlign: 'right' }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {sortedPrintLineItems.length === 0 ? (
              <tr>
                <td colSpan="3" style={{ textAlign: 'center', color: '#555', fontStyle: 'italic', padding: '2px 0' }}>
                  No line items
                </td>
              </tr>
            ) : (
              sortedPrintLineItems.map((li, idx) => (
                <tr key={idx} className="thermal-tr-item">
                  <td className="thermal-td-item" style={{ textAlign: 'left', wordBreak: 'break-word' }}>
                    {li.jobType === 'Labour' || li.isService
                      ? (li.description || 'Delivery Charge')
                      : `${li.code || li.itemCode ? `${li.code || li.itemCode} - ` : ''}${li.description || ''}`}
                  </td>
                  <td className="thermal-td-qtyrate" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {Number(li.quantity || li.qty || 1).toFixed(2)} x {Number(li.price || li.unitPrice || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td className="thermal-td-amount" style={{ textAlign: 'right', fontWeight: 'bold', whiteSpace: 'nowrap' }}>
                    {Number(li.value || (li.price * li.quantity) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <div className="thermal-receipt-dashed"></div>

        {/* Totals */}
        <div className="thermal-receipt-totals">
          <div className="thermal-receipt-total-row thermal-receipt-total-main">
            <span>Amount to Be Paid:</span>
            <span>Rs. {formatCurrency(amountToBePaid)}</span>
          </div>
          {invoiceLineDiscounts > 0 && (
            <div className="thermal-receipt-total-row">
              <span>Total Discount:</span>
              <span>Rs. {formatCurrency(invoiceLineDiscounts)}</span>
            </div>
          )}
          {invoiceReturnAmount > 0 && (
            <div className="thermal-receipt-total-row">
              <span>Return / Credit:</span>
              <span>Rs. {formatCurrency(invoiceReturnAmount)}</span>
            </div>
          )}
          {previouslyAppliedPayments > 0 && (
            <>
              {/* Each payment method on this bill (e.g. Cash 7,000 + Online Transfer 3,000) */}
              {paidByMethod.map(([m, amt]) => (
                <div className="thermal-receipt-total-row" key={m}>
                  <span>Paid - {m}:</span>
                  <span>Rs. {formatCurrency(amt)}</span>
                </div>
              ))}
              <div className="thermal-receipt-total-row">
                <span>Total Paid:</span>
                <span style={{ fontWeight: 'bold' }}>Rs. {formatCurrency(previouslyAppliedPayments)}</span>
              </div>
            </>
          )}
          {/* Paid now: counts a payment typed in Amount or only in Received (e.g. bill 25,000, paid 20,000) */}
          {amountReceivedVal > 0 && (
            <>
              <div className="thermal-receipt-total-row">
                <span>Paid Amount:</span>
                <span style={{ fontWeight: 'bold' }}>Rs. {formatCurrency(amountReceivedVal)}</span>
              </div>
              {changeCashReturnVal > 0 && (
                <div className="thermal-receipt-total-row">
                  <span>Change / Cash Return:</span>
                  <span style={{ fontWeight: 'bold' }}>Rs. {formatCurrency(changeCashReturnVal)}</span>
                </div>
              )}
            </>
          )}
          {/* Amount the customer still owes on this bill */}
          <div className="thermal-receipt-total-row thermal-receipt-total-main">
            <span>Balance:</span>
            <span style={{ fontWeight: 'bold' }}>
              Rs. {formatCurrency(amountReceivedVal > 0 ? balanceAfterVal : currentBalance)}
            </span>
          </div>
        </div>

        <div className="thermal-receipt-dashed"></div>

        <div className="thermal-receipt-notice">
          In case of price discrepancy, return the items & bill within 3 days for refund of difference
        </div>
      </div>
    );
  };

  // Cheque-related fields follow the selected payment method
  const chequeNoEnabled = paymentMethod === 'Cheque' || paymentMethod === 'Credit Note';
  const dateRealizedEnabled = paymentMethod === 'Cheque';
  const bankEnabled = paymentMethod === 'Cheque' || paymentMethod === 'Online Transfer';
  const chequeNoLabel = paymentMethod === 'Credit Note' ? 'Credit Note No' : 'Cheque No';

  // Changing the method clears the fields that no longer apply, so a cash payment never carries old cheque data
  const handleMethodChange = (value) => {
    setPaymentMethod(value);
    if (!dateRealized) {
      setDateRealized(new Date().toLocaleDateString('en-CA'));
    }
  };

  const formatHistoryDate = (value) => {
    if (!value) return '-';
    // A plain YYYY-MM-DD (Date Realized) is a calendar date: read it as local, not UTC
    const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
    const d = ymd ? new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])) : new Date(value);
    return isNaN(d.getTime()) ? String(value) : d.toLocaleDateString();
  };

  // Refund Mode state (when opened from Sales Return -> Create New Invoice)
  const [refundReasonInput, setRefundReasonInput] = useState(
    refundData?.returnReason || 'Customer Return'
  );
  const [refundMethod, setRefundMethod] = useState('Cash');

  const handleConfirmRefund = async () => {
    if (!refundMode || !refundData || isSubmitting) return;
    const invNum = refundData.invoiceNumber || selectedInvoiceNumber;
    if (!invNum || !Array.isArray(refundData.returnedItems) || refundData.returnedItems.length === 0) {
      showNotification('No returned items selected for refund.', 'error');
      return;
    }

    const confirmed = await confirm({
      title: 'Confirm Sales Return & Refund',
      message: `Confirm refund for Original Invoice #${invNum}?`,
      icon: 'question',
      defaultFocus: 'yes',
    });
    if (!confirmed) return;

    try {
      setIsSubmitting(true);
      setLoading(true);
      const payload = {
        invoiceNumber: invNum,
        returnedItems: refundData.returnedItems.map((it) => ({
          itemCode: it.itemCode,
          returnedQuantity: Number(it.returnQuantity),
          itemCondition: it.itemCondition || 'GOOD',
          returnReason: refundReasonInput.trim() || 'Customer Return',
        })),
        returnReason: refundReasonInput.trim() || 'Customer Return',
        returnNotes: `Invoice Return #${invNum} (${refundMethod})`,
        paymentMethod: refundMethod,
        adjustCustomerBalance: true,
      };

      let res;
      try {
        res = await api.post(`/invoices/${encodeURIComponent(invNum)}/return`, payload);
      } catch (postErr) {
        if (postErr.response?.status === 404) {
          res = await api.post('/damage-returns/process-return', {
            ...payload,
            invoiceNumber: invNum,
          });
        } else {
          throw postErr;
        }
      }

      if (res.data?.success) {
        const returnData = res.data.data;
        const returnNumber = returnData?.returnNumber || 'CDR-0001';
        const returnBillDoc = {
          returnNumber,
          originalInvoiceNumber: invNum,
          originalInvoiceDate: returnData?.invoiceDate || refundData.invoiceDate,
          returnDate: new Date().toLocaleDateString('en-CA'),
          returnTime: new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }),
          customerCode: refundData.customerCode || returnData?.customerCode || '',
          customerName: refundData.customerName || returnData?.customerName || 'Walk In Customer',
          customerTelephone: refundData.customerTelephone || returnData?.customerTelephone || '',
          customerAddress: refundData.customerAddress || returnData?.customerAddress || '',
          paymentMethod: refundMethod,
          returnedItems: refundData.returnedItems.map((it) => {
            const retQty = Number(it.returnQuantity);
            const price = Number(it.sellingPrice || 0);
            const discPct = Number(it.discountPercentage || 0);
            const discAmt = Number(it.discountAmount || 0);
            const effUnit = Number(it.effectiveUnitPrice || (price * (1 - discPct / 100)));
            const lineVal = Number(it.returnValue || (retQty * effUnit));
            return {
              itemCode: it.itemCode,
              description: it.description || '',
              originalSoldQuantity: Number(it.originalSoldQuantity || 0),
              previouslyReturnedQuantity: Number(it.previouslyReturnedQuantity || 0),
              currentReturnQuantity: retQty,
              sellingPrice: price,
              discountPercentage: discPct,
              discountAmount: discAmt,
              effectiveUnitPrice: effUnit,
              returnValue: lineVal,
            };
          }),
          totalReturnAmount: Number(returnData?.totalReturnAmount ?? refundData.refundAmount ?? 0),
          balanceAdjusted: Number(returnData?.balanceAdjusted || 0),
          refundPaid: Number(
            returnData?.refundPaid !== undefined ? returnData.refundPaid : (returnData?.totalReturnAmount ?? refundData.refundAmount ?? 0)
          ),
          user: cashierUser || 'PC004',
          returnReason: refundReasonInput.trim() || 'Customer Return',
        };

        if (onRefundConfirmed) {
          onRefundConfirmed(returnBillDoc);
        }
      } else {
        showNotification(res.data?.message || 'Failed to process return refund', 'error');
      }
    } catch (err) {
      showNotification(err.response?.data?.message || 'Failed to process return refund', 'error');
    } finally {
      setIsSubmitting(false);
      setLoading(false);
    }
  };

  const content = (
    <div className={`settlement-page-wrapper csx-classic${isModal ? ' csx-modal-mode' : ''}`}>
      {!isModal && <ClassicNavbar activeMenu="sales-service" />}

      <main
        className="csx-form"
        aria-label="Customer Settlement"
        onKeyDown={(e) => handleEnterNavigation(e, { saveButtonSelector: '.csx-btn-save' })}
      >
        {/* ---------- Top information panel (Invoice No., Customer, Value, Balance) ---------- */}
        <div className="csx-top">
          <label className="csx-lbl csx-lbl-inv" htmlFor="csx-invoice-no" title="Sales Invoice Number">
            Invoice No.:
          </label>
          <div className="csx-combo csx-inv">
            <input
              id="csx-invoice-no"
              type="text"
              className="csx-combo-input"
              placeholder="Enter or select Invoice No."
              value={selectedInvoiceNumber}
              onChange={(e) => setSelectedInvoiceNumber(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const val = selectedInvoiceNumber.trim().toLowerCase();
                  if (!val) {
                    setInvoiceLookupOpen(true);
                    return;
                  }
                  const match = invoicesList.find(
                    (i) =>
                      String(i.invoiceNumber || '').trim().toLowerCase() === val ||
                      String(i.no || '').trim().toLowerCase() === val
                  );
                  if (match) {
                    handleSelectInvoice(match);
                  } else {
                    setInvoiceSearchQuery(selectedInvoiceNumber.trim());
                    setInvoiceLookupOpen(true);
                  }
                }
              }}
              onBlur={() => {
                const val = selectedInvoiceNumber.trim().toLowerCase();
                if (!val) return;
                if (
                  selectedInvoice &&
                  (String(selectedInvoice.invoiceNumber || '').trim().toLowerCase() === val ||
                    String(selectedInvoice.no || '').trim().toLowerCase() === val)
                ) {
                  return;
                }
                const match = invoicesList.find(
                  (i) =>
                    String(i.invoiceNumber || '').trim().toLowerCase() === val ||
                    String(i.no || '').trim().toLowerCase() === val
                );
                if (match) {
                  handleSelectInvoice(match);
                }
              }}
            />
            <button
              type="button"
              className="csx-combo-btn"
              title="Search & select invoice"
              aria-label="Select invoice"
              tabIndex={-1}
              onClick={() => setInvoiceLookupOpen(true)}
            >
              <svg viewBox="0 0 10 6" aria-hidden="true"><path d="M0.5 0.5 L5 5 L9.5 0.5" /></svg>
            </button>
          </div>

          <label className="csx-lbl csx-lbl-value" htmlFor="csx-invoice-value">Value:</label>
          <input
            id="csx-invoice-value"
            type="text"
            className="csx-field csx-value csx-num"
            readOnly
            tabIndex={-1}
            value={selectedInvoice ? formatCurrency(originalInvoiceValue) : ''}
          />

          <label className="csx-lbl csx-lbl-customer" htmlFor="csx-customer">Customer:</label>
          <input
            id="csx-customer"
            type="text"
            className="csx-field csx-customer"
            readOnly
            tabIndex={-1}
            value={customerName}
          />

          <label className="csx-lbl csx-lbl-balance" htmlFor="csx-outstanding">Balance:</label>
          <div className="csx-balance-cell">
            <input
              id="csx-outstanding"
              type="text"
              className="csx-field csx-balance csx-num"
              readOnly
              tabIndex={-1}
              value={selectedInvoice ? formatCurrency(signedBalanceBefore) : ''}
            />
          </div>
        </div>

        {/* ---------- Payment entry table (6 columns: Date, Amount, Method, Received, Cheque No / CN, Date Realized) ---------- */}
        <div className="csx-entry">
          <div className="csx-th">Date</div>
          <div className="csx-th">Amount</div>
          <div className="csx-th">Method</div>
          <div className="csx-th">Received</div>
          <div className="csx-th">Cheque No</div>
          <div className="csx-th">Date Realized</div>

          <input
            id="csx-pay-date"
            type="date"
            className="csx-cell csx-cell-date"
            aria-label="Date"
            value={paymentDate}
            onChange={(e) => setPaymentDate(e.target.value)}
          />
          <input
            id="csx-pay-amount"
            type="text"
            inputMode="decimal"
            className="csx-cell csx-cell-input csx-num"
            aria-label="Amount"
            placeholder={selectedInvoice ? formatCurrency(rowBalance) : '0.00'}
            value={paymentAmount}
            onChange={(e) => {
              const raw = e.target.value.replace(/[^0-9.]/g, '');
              const parts = raw.split('.');
              const cleaned = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : raw;
              setPaymentAmount(cleaned);
            }}
          />
          <select
            id="csx-pay-method"
            className="csx-cell csx-cell-select"
            aria-label="Method"
            value={paymentMethod}
            onChange={(e) => handleMethodChange(e.target.value)}
          >
            <option value="Cash">Cash</option>
            <option value="Card">Card</option>
            <option value="Online Transfer">Online Transfer</option>
            <option value="Cheque">Cheque</option>
          </select>
          <input
            id="csx-pay-received"
            type="text"
            inputMode="decimal"
            className="csx-cell csx-cell-input csx-num"
            aria-label="Received"
            placeholder={paymentAmount || '0.00'}
            value={receivedInput}
            onChange={(e) => {
              const raw = e.target.value.replace(/[^0-9.]/g, '');
              const parts = raw.split('.');
              const cleaned = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : raw;
              setReceivedInput(cleaned);
            }}
          />
          <input
            id="csx-cheque-no"
            type="text"
            className="csx-cell csx-cell-input"
            aria-label={chequeNoLabel}
            placeholder="Cheque No"
            value={chequeNo}
            onChange={(e) => setChequeNo(e.target.value)}
          />
          <input
            id="csx-date-realized"
            type="date"
            className="csx-cell csx-cell-date"
            aria-label="Date Realized"
            value={dateRealized}
            onChange={(e) => setDateRealized(e.target.value)}
          />

          {/* Buttons (under Date / Amount) */}
          <div className="csx-buttons">
            <button
              type="button"
              className="csx-btn csx-btn-save"
              onClick={handleSavePayment}
              disabled={loading || isSubmitting}
              title={selectedSettlementId ? `Update receipt ${receiptNo}` : 'Save payment'}
            >
              Save
            </button>
            {!selectedSettlementId && (
              <button
                type="button"
                className="csx-btn csx-btn-add"
                onClick={handleAddPaymentLine}
                disabled={loading || isSubmitting}
                title="Keep this payment and type the next method (e.g. Cash 7,000 + Online Transfer 3,000)"
              >
                + Add
              </button>
            )}
            {!isModal && (
              <button
                type="button"
                className="csx-btn csx-btn-delete"
                onClick={handleDeleteSettlement}
                disabled={loading || !selectedSettlementId}
                title={selectedSettlementId ? 'Delete the selected payment' : 'Select a payment below to delete it'}
              >
                Delete
              </button>
            )}
            <button type="button" className="csx-btn csx-btn-new" onClick={handleNew}>
              New
            </button>
            {isModal && (
              <button
                type="button"
                className="csx-btn csx-btn-close"
                onClick={() => onClose && onClose()}
                title="Close settlement popup and return to Sales Invoice"
              >
                Close
              </button>
            )}
          </div>

          {/* Balance underneath Method / Received: Amount Received - Bill Value */}
          <div className="csx-lower-balance">
            <label className="csx-sublbl csx-lb-lbl" htmlFor="csx-lower-balance">Balance</label>
            <input
              id="csx-lower-balance"
              type="text"
              className="csx-cell csx-num csx-lb-val"
              readOnly
              tabIndex={-1}
              style={{
                color: signedBalanceAfter < 0 ? '#b91c1c' : signedBalanceAfter > 0 ? '#15803d' : '#000000',
              }}
              value={selectedInvoice ? formatCurrency(signedBalanceAfter) : ''}
            />
          </div>

          {/* Bank underneath Cheque No / CN, and Receipts No directly underneath Bank */}
          <div className="csx-bank-receipt">
            <label className="csx-sublbl csx-sublbl-bank" htmlFor="csx-bank">Bank</label>
            <input
              id="csx-bank"
              type="text"
              list="csx-bank-options"
              className="csx-cell csx-cell-input csx-bank"
              placeholder="Type or select bank..."
              value={bank}
              onChange={(e) => setBank(e.target.value)}
            />
            <datalist id="csx-bank-options">
              {banksList.map((b, idx) => (
                <option key={b._id || b.code || idx} value={b.description || b.name || b.code}>
                  {b.code}
                </option>
              ))}
            </datalist>

            <label className="csx-sublbl csx-sublbl-receipt" htmlFor="csx-receipt-no">Receipts No</label>
            <input
              id="csx-receipt-no"
              type="text"
              className="csx-cell csx-cell-input csx-receipt"
              value={receiptNo}
              onChange={(e) => setReceiptNo(e.target.value)}
            />
          </div>
        </div>

        {/* ---------- Payments added for this receipt (split payment, not saved yet) ---------- */}
        {pendingPayments.length > 0 && (
          <div className="csx-split" aria-label="Payments for this receipt">
            <div className="csx-split-title">
              Payments for this bill (press Save to save all)
            </div>
            <table className="csx-table csx-split-table">
              <thead>
                <tr>
                  <th>Method</th>
                  <th className="csx-num">Amount</th>
                  <th>Cheque No / Bank</th>
                  <th style={{ width: '40px' }}></th>
                </tr>
              </thead>
              <tbody>
                {pendingPayments.map((p, idx) => (
                  <tr key={idx}>
                    <td>{p.method}</td>
                    <td className="csx-num">{formatCurrency(p.amount)}</td>
                    <td>{[p.chequeNo, p.bank].filter(Boolean).join(' / ') || '-'}</td>
                    <td style={{ textAlign: 'center' }}>
                      <button
                        type="button"
                        className="csx-split-remove"
                        onClick={() => handleRemovePaymentLine(idx)}
                        title="Remove this payment"
                        aria-label={`Remove ${p.method} payment`}
                      >
                        &#x2715;
                      </button>
                    </td>
                  </tr>
                ))}
                <tr className="csx-split-total">
                  <td>Total</td>
                  <td className="csx-num">{formatCurrency(pendingTotal + amountAppliedVal)}</td>
                  <td colSpan={2}>
                    {amountAppliedVal > 0 ? `incl. ${paymentMethod} ${formatCurrency(amountAppliedVal)} typed now · ` : ''}
                    Still to pay: Rs. {formatCurrency(balanceAfterVal)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {/* ---------- Payment history (Date, Amount, Method, Cheque No., Refund) ---------- */}
        <div className="csx-history">
          <table className="csx-table">
            <colgroup>
              <col style={{ width: '18%' }} />
              <col style={{ width: '20%' }} />
              <col style={{ width: '18%' }} />
              <col style={{ width: '24%' }} />
              <col style={{ width: '20%' }} />
            </colgroup>
            <thead>
              <tr>
                <th>Date</th>
                <th className="csx-num">Amount</th>
                <th>Method</th>
                <th>Cheque No.</th>
                <th className="csx-num">Refund</th>
              </tr>
            </thead>
            <tbody>
              {settlementsList.map((st) => {
                const isSelected = selectedSettlementId === st._id;
                const refundVal = Number(st.refund ?? st.change ?? 0);
                return (
                  <tr
                    key={st._id}
                    className={isSelected ? 'is-selected' : ''}
                    onClick={() => handleSelectHistoryRow(st)}
                    title="Click to load this payment for editing or deletion"
                  >
                    <td>{formatHistoryDate(st.date || st.createdAt)}</td>
                    <td className="csx-num">{formatCurrency(Number(st.amount || 0))}</td>
                    <td title={st.receiptNo ? `Receipt ${st.receiptNo}` : undefined}>{methodLabel(st.method)}</td>
                    <td title={st.bank ? `Bank: ${st.bank}` : undefined}>
                      {st.chequeNo && String(st.chequeNo).trim() !== '' ? st.chequeNo : '-'}
                    </td>
                    <td className="csx-num">{`Rs. ${formatCurrency(refundVal)}`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </main>

      {/* ---------- Bottom status strip ---------- */}
      <footer className="csx-statusbar">
        <span
          className={`csx-status-msg${notification ? ` is-${notification.type}` : ''}`}
          role="status"
          onClick={() => setNotification(null)}
        >
          {notification
            ? notification.message
            : selectedSettlementId
              ? `Editing receipt ${receiptNo}`
              : ''}
        </span>
        {selectedInvoice && (
          <span className="csx-status-totals">
            Payments: {settlementsList.length}&nbsp;&nbsp;&nbsp; Total Settled: Rs. {formatCurrency(previouslyAppliedPayments)}
          </span>
        )}
      </footer>

      {/* DEDICATED PRINT AREA FOR THERMAL RECEIPT (standalone mode only) */}
      {!isModal && (
        <div id="thermal-receipt-print-area">
          {renderThermalReceiptContent()}
        </div>
      )}

      {/* Invoice Search Lookup Dialog */}
      {invoiceLookupOpen && (
        <div className="csx-modal-overlay">
          <div className="csx-modal" role="dialog" aria-modal="true" aria-label="Select Invoice">
            <header className="csx-titlebar">
              <span className="csx-titlebar-text">Select Invoice</span>
              <button
                type="button"
                className="csx-title-close"
                aria-label="Close"
                title="Close"
                onClick={() => setInvoiceLookupOpen(false)}
              >
                &#x2715;
              </button>
            </header>
            <div className="csx-modal-body">
              <div className="csx-modal-search">
                <label className="csx-label" htmlFor="csx-invoice-search">Search</label>
                <input
                  id="csx-invoice-search"
                  type="text"
                  className="csx-input"
                  placeholder="Invoice No, customer code or name"
                  value={invoiceSearchQuery}
                  onChange={(e) => setInvoiceSearchQuery(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="csx-table-wrap csx-modal-table">
                <table className="csx-table">
                  <colgroup>
                    <col style={{ width: '13%' }} />
                    <col style={{ width: '13%' }} />
                    <col />
                    <col style={{ width: '14%' }} />
                    <col style={{ width: '14%' }} />
                    <col style={{ width: '82px' }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Invoice No</th>
                      <th>Date</th>
                      <th>Customer</th>
                      <th className="csx-num">Total</th>
                      <th className="csx-num">Due</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredInvoices.length === 0 ? (
                      <tr className="csx-empty">
                        <td colSpan="6">No matching invoices found</td>
                      </tr>
                    ) : (
                      filteredInvoices.map((inv) => (
                        <tr key={inv._id || inv.invoiceNumber} onClick={() => handleSelectInvoice(inv)}>
                          <td className="csx-strong">{inv.invoiceNumber || inv.no}</td>
                          <td>{formatHistoryDate(inv.date || inv.createdAt)}</td>
                          <td>{inv.customerCode ? `${inv.customerCode} - ` : ''}{displayCustomerName(inv.customerName)}</td>
                          <td className="csx-num">{formatCurrency(Number(inv.amountToPay || inv.subTotal || 0))}</td>
                          <td className="csx-num csx-strong">
                            {formatCurrency(Number(inv.dueAmount !== undefined ? inv.dueAmount : inv.amountToPay || 0))}
                          </td>
                          <td className="csx-cell-btn">
                            <button
                              type="button"
                              className="csx-btn csx-btn-small"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectInvoice(inv);
                              }}
                            >
                              Select
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            <footer className="csx-modal-footer">
              <button type="button" className="csx-btn" onClick={() => setInvoiceLookupOpen(false)}>
                Close
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );

  if (isModal && refundMode && refundData) {
    const retVal = round2(Number(refundData.refundAmount || 0));
    const origOut = round2(Number(refundData.outstandingBalance || 0));
    const balAdj = round2(Math.min(origOut, retVal));
    const netCashRefund = round2(Math.max(0, retVal - balAdj));
    const remCustBal = round2(Math.max(0, origOut - balAdj));

    return (
      <div className="csx-popup-overlay" role="dialog" aria-modal="true" aria-label="Customer Settlement Refund Mode">
        <div className="csx-popup-window" style={{ width: 'min(760px, 94vw)' }} onClick={(e) => e.stopPropagation()}>
          <header className="csx-titlebar">
            <span className="csx-titlebar-text">Customer Settlement — SALES RETURN / REFUND MODE</span>
            <button
              type="button"
              className="csx-title-close"
              aria-label="Close"
              onClick={() => onClose && onClose()}
            >
              &#x2715;
            </button>
          </header>
          <div className="settlement-page-wrapper csx-classic csx-modal-mode" style={{ padding: '12px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 14px', marginBottom: '10px', background: '#f0f0f0', padding: '10px', border: '1px solid #bdbdbd' }}>
              <div><strong>Original Invoice No:</strong> {refundData.invoiceNumber}</div>
              <div><strong>Customer Name:</strong> {refundData.customerName}</div>
              <div><strong>Original Invoice Value:</strong> Rs. {formatCurrency(refundData.originalInvoiceValue)}</div>
              <div><strong>Previously Paid Amount:</strong> Rs. {formatCurrency(refundData.previouslyPaid)}</div>
              <div><strong>Previous Returns:</strong> Rs. {formatCurrency(refundData.previousReturns)}</div>
              <div><strong>Remaining Customer Balance:</strong> Rs. {formatCurrency(remCustBal)}</div>
              <div><strong>Balance Adjusted:</strong> Rs. {formatCurrency(balAdj)}</div>
              <div style={{ color: '#991b1b', fontWeight: 'bold' }}>
                <strong>Refund Amount (Cash Eligible):</strong> Rs. {formatCurrency(netCashRefund)}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr 140px 1fr', gap: '8px', alignItems: 'center', marginBottom: '12px' }}>
              <label className="csx-lbl" htmlFor="csx-refund-method">Refund Method:</label>
              <select
                id="csx-refund-method"
                className="csx-cell csx-cell-select"
                value={refundMethod}
                onChange={(e) => setRefundMethod(e.target.value)}
              >
                <option value="Cash">Cash</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Cheque">Cheque</option>
                <option value="Card">Card</option>
              </select>

              <label className="csx-lbl" htmlFor="csx-refund-reason">Return Reason:</label>
              <input
                id="csx-refund-reason"
                type="text"
                className="csx-cell csx-cell-input"
                value={refundReasonInput}
                onChange={(e) => setRefundReasonInput(e.target.value)}
                placeholder="Customer Return"
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="csx-btn csx-btn-save"
                onClick={handleConfirmRefund}
                disabled={isSubmitting || loading}
              >
                {isSubmitting ? 'Saving...' : 'Confirm & Save Refund'}
              </button>
              <button
                type="button"
                className="csx-btn"
                onClick={() => onClose && onClose()}
                disabled={isSubmitting}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (isModal) {
    return (
      <div
        className="csx-popup-overlay"
        role="dialog"
        aria-modal="true"
        aria-label="Customer Settlement"
      >
        <div className="csx-popup-window" onClick={(e) => e.stopPropagation()}>
          <header className="csx-titlebar">
            <span className="csx-titlebar-text">Customer Settlement</span>
            <button
              type="button"
              className="csx-title-close"
              aria-label="Close"
              title="Close"
              onClick={() => onClose && onClose()}
            >
              &#x2715;
            </button>
          </header>
          {content}
        </div>
      </div>
    );
  }

  return content;
}

export default SettlementInvoice;