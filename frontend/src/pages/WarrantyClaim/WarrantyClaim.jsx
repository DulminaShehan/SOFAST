import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import { useConfirm } from '../../context/ConfirmContext';
import api from '../../services/api';
import { displayCustomerName } from '../../utils/dailySales';
import './WarrantyClaim.css';

/**
 * SOFAST POS — Sales and Service: Warranty Claim
 * Tabs:
 *  1. Warranty Claim           – pick a warranty customer (Customer Master Category marked
 *                                "Warranty Claim"), then one of that customer's invoices;
 *                                create / edit / approve / reject the claim
 *  2. Warranty Remaining Balance – approved claims, cheques received / realized and what the
 *                                warranty companies still owe (filter by company, customer, claim, date)
 *  3. Receive Warranty Payment – bank cheques from the warranty company (several per claim)
 *  4. Claim History            – search all claims, view / edit / payment history
 *
 * Warranty receivables are separate from normal customer credit: nothing here changes the
 * invoice, customer balance, settlements or stock.
 */

const TABS = [
  { id: 'claim', label: 'Warranty Claim' },
  { id: 'balance', label: 'Warranty Remaining Balance' },
  { id: 'payment', label: 'Receive Warranty Payment' },
];

const EDITABLE = ['Draft', 'Submitted', 'Pending'];
const PAYABLE = ['Approved', 'Partially Paid'];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fmtMoney = (n) =>
  Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtQty = (n) => {
  const v = Number(n || 0);
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
};
const today = () => new Date().toISOString().split('T')[0];
const toInputDate = (d) => {
  if (!d) return '';
  const x = new Date(d);
  return isNaN(x.getTime()) ? '' : x.toISOString().split('T')[0];
};
const fmtDate = (d) => {
  const s = toInputDate(d);
  return s ? s.split('-').reverse().join('/') : '';
};
const statusClass = (s) => `wc-status wc-status-${String(s || '').toLowerCase().replace(/\s+/g, '-')}`;
const errMsg = (err, fallback) => err?.response?.data?.message || err?.message || fallback;

const emptyClaim = () => ({
  _id: null,
  claimNumber: '',
  date: today(),
  status: 'Draft',
  vehicleNumber: '',
  warrantyCompany: '',
  remarks: '',
  totalClaimAmount: 0,
  approvedAmount: 0,
  amountReceived: 0,
  outstandingBalance: 0,
  rejectedReason: '',
  auditLog: [],
});

function WarrantyClaim() {
  const navigate = useNavigate();
  const location = useLocation();
  const { confirm } = useConfirm();

  const [activeTab, setActiveTab] = useState('claim');
  const [notification, setNotification] = useState(null);
  const notify = useCallback((type, message) => {
    setNotification({ type, message });
    setTimeout(() => setNotification((p) => (p?.message === message ? null : p)), 5000);
  }, []);
  const msgBox = (title, message, icon = 'info') =>
    confirm({ title: `SOFAST POS - ${title}`, message, icon, okOnly: true });

  const [companies, setCompanies] = useState([]);
  const [banks, setBanks] = useState([]);

  const loadCompanies = useCallback(async () => {
    try {
      const res = await api.get('/warranty-claims/companies');
      if (res.data?.success) setCompanies(res.data.data || []);
    } catch {
      /* optional list */
    }
  }, []);

  useEffect(() => {
    loadCompanies();
    api
      .get('/settlements/banks')
      .then((res) => {
        if (res.data?.success) setBanks((res.data.data || []).map((b) => b.description || b.name || b.code).filter(Boolean));
      })
      .catch(() => {});
  }, [loadCompanies]);

  // ===================================================================
  // TAB 1: Warranty Claim form
  // ===================================================================
  const [claim, setClaim] = useState(emptyClaim);
  const [invoiceQuery, setInvoiceQuery] = useState('');
  const [invoice, setInvoice] = useState(null);
  const [rows, setRows] = useState([]); // invoice lines + selection
  const [loadingInvoice, setLoadingInvoice] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [invoiceListOpen, setInvoiceListOpen] = useState(false);
  const [invoiceHighlight, setInvoiceHighlight] = useState(0);
  const [invoiceFiltering, setInvoiceFiltering] = useState(false); // list filtered only after the user types
  const invoiceBoxRef = useRef(null);
  const invoiceReqRef = useRef(0); // ignore replies to an invoice request made for an earlier selection
  const customerReqRef = useRef(0);
  const [statusDialog, setStatusDialog] = useState(null); // {status, amount, note}
  const invoiceInputRef = useRef(null);
  const [invoiceError, setInvoiceError] = useState('');
  const [showBillModal, setShowBillModal] = useState(false);
  const bill = invoice?.bill || null;
  const autoVehicleRef = useRef(''); // vehicle no. filled in from the last loaded bill

  // ---- Warranty customer (registered customers in a Warranty Claim category) ----
  const [warrantyCustomers, setWarrantyCustomers] = useState([]);
  const [warrantyCategories, setWarrantyCategories] = useState([]);
  const [customersLoaded, setCustomersLoaded] = useState(false);
  const [customerQuery, setCustomerQuery] = useState('');
  const [customerListOpen, setCustomerListOpen] = useState(false);
  const [customerHighlight, setCustomerHighlight] = useState(0);
  const [selectedCustomer, setSelectedCustomer] = useState(null); // {code, name, telephone, category, ...}
  const [customerAccount, setCustomerAccount] = useState(null); // {summary, invoices}
  const [loadingCustomer, setLoadingCustomer] = useState(false);
  const customerInputRef = useRef(null);
  const customerBoxRef = useRef(null);
  const customerLabel = (c) => (c ? `${c.code} - ${c.name}` : '');
  // New claim: follow the loaded bill's vehicle no. unless the user typed their own.
  const applyBillVehicle = (vehicle) => {
    const next = vehicle || '';
    const prevAuto = autoVehicleRef.current;
    setClaim((c) => {
      if (c._id) return c;
      if (c.vehicleNumber && c.vehicleNumber !== prevAuto) return c;
      return { ...c, vehicleNumber: next };
    });
    autoVehicleRef.current = next;
  };

  const isSaved = Boolean(claim._id);
  const canEdit = !isSaved || EDITABLE.includes(claim.status);

  const fetchNextNumber = useCallback(async () => {
    try {
      const res = await api.get('/warranty-claims/next-number');
      if (res.data?.success) setClaim((c) => ({ ...c, claimNumber: res.data.data.claimNumber }));
    } catch {
      setClaim((c) => ({ ...c, claimNumber: '' }));
    }
  }, []);

  useEffect(() => {
    fetchNextNumber();
  }, [fetchNextNumber]);

  const loadWarrantyCustomers = useCallback(async () => {
    try {
      const res = await api.get('/warranty-claims/customers');
      if (res.data?.success) {
        setWarrantyCustomers(res.data.data || []);
        setWarrantyCategories(res.data.categories || []);
      }
    } catch {
      setWarrantyCustomers([]);
    } finally {
      setCustomersLoaded(true);
    }
  }, []);

  useEffect(() => {
    loadWarrantyCustomers();
  }, [loadWarrantyCustomers]);

  // close the customer list on an outside click
  useEffect(() => {
    if (!customerListOpen) return undefined;
    const onDown = (e) => {
      if (customerBoxRef.current && !customerBoxRef.current.contains(e.target)) setCustomerListOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [customerListOpen]);

  const customerMatches = useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    if (!q || (selectedCustomer && customerQuery === customerLabel(selectedCustomer))) return warrantyCustomers;
    return warrantyCustomers.filter(
      (c) => c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q) || String(c.telephone || '').includes(q)
    );
  }, [customerQuery, warrantyCustomers, selectedCustomer]);

  // Balance + invoice list of one warranty customer (read only)
  const loadCustomerAccount = async (code, { quiet = false } = {}) => {
    const token = ++customerReqRef.current;
    setLoadingCustomer(true);
    try {
      const res = await api.get(`/warranty-claims/customers/${encodeURIComponent(code)}`);
      if (token !== customerReqRef.current) return null;
      const d = res.data?.data;
      setCustomerAccount(d ? { summary: d.summary, invoices: d.invoices || [] } : null);
      return d;
    } catch (err) {
      if (token !== customerReqRef.current) return null;
      setCustomerAccount(null);
      if (!quiet) notify('error', errMsg(err, `Could not load customer ${code}`));
      return null;
    } finally {
      if (token === customerReqRef.current) setLoadingCustomer(false);
    }
  };

  const buildRows = (inv, savedLines = []) =>
    (inv?.lineItems || []).map((l) => {
      const saved = savedLines.find(
        (s) => (s.invoiceLineId && s.invoiceLineId === l.invoiceLineId) || (!s.invoiceLineId && s.itemCode === l.itemCode)
      );
      return {
        ...l,
        selected: Boolean(saved),
        claimQty: saved ? String(saved.claimQty) : '',
        claimAmount: saved ? String(saved.claimAmount) : '',
        amountTouched: Boolean(saved),
        remarks: saved?.remarks || '',
      };
    });

  const loadInvoice = async (ref, { excludeClaim, savedLines, quiet } = {}) => {
    const q = String(ref || '').trim();
    if (!q) {
      setInvoiceError('Enter an invoice number to search.');
      invoiceInputRef.current?.focus();
      return null;
    }
    if (!excludeClaim && !selectedCustomer) {
      setInvoiceError('Select the warranty customer first, then search that customer\'s invoice.');
      customerInputRef.current?.focus();
      return null;
    }
    setInvoiceError('');
    setLoadingInvoice(true);
    const token = ++invoiceReqRef.current;
    try {
      const res = await api.get(`/warranty-claims/invoice/${encodeURIComponent(q)}`, {
        params: excludeClaim ? { excludeClaim } : { customerCode: selectedCustomer.code },
      });
      if (token !== invoiceReqRef.current) return null; // customer or invoice changed meanwhile
      const inv = res.data?.data;
      if (!inv) throw new Error('Invoice not found');
      if (inv.isCancelled && !excludeClaim) {
        setInvoice(null);
        setRows([]);
        applyBillVehicle('');
        await msgBox('Warranty Claim', `Invoice ${inv.invoiceNumber} is cancelled. A warranty claim cannot be made on it.`, 'error');
        return null;
      }
      setInvoice(inv);
      setInvoiceQuery(inv.invoiceNumber);
      setRows(buildRows(inv, savedLines));
      // new claim: take the vehicle number from the bill / customer when it is known
      if (!excludeClaim) applyBillVehicle(inv.vehicleNumber);
      if (!quiet) {
        notify(
          'info',
          `Invoice ${inv.invoiceNumber} loaded — ${displayCustomerName(inv.customerName)}` +
            (inv.existingClaims?.length ? ` (existing claims: ${inv.existingClaims.join(', ')})` : '')
        );
      }
      return inv;
    } catch (err) {
      if (token !== invoiceReqRef.current) return null;
      setInvoice(null);
      setRows([]);
      const message =
        err?.response?.status === 404
          ? `Invoice number '${q}' does not exist. Check the number and try again.`
          : errMsg(err, `Could not load invoice '${q}'`);
      if (!excludeClaim) setInvoiceQuery(q);
      if (!quiet) setInvoiceError(message);
      if (!excludeClaim) applyBillVehicle('');
      notify('error', message);
      return null;
    } finally {
      if (token === invoiceReqRef.current) setLoadingInvoice(false);
    }
  };

  const selectCustomer = async (c) => {
    setCustomerListOpen(false);
    if (!c) return;
    if (selectedCustomer && selectedCustomer.code === c.code) {
      setCustomerQuery(customerLabel(c));
      return;
    }
    if (rows.some((r) => r.selected)) {
      const ok = await confirm({
        title: 'SOFAST POS - Change Warranty Customer',
        message: `Change the customer to ${c.name}?\n\nThe invoice and the items ticked for ${selectedCustomer?.name || 'this claim'} will be cleared.`,
        icon: 'warning',
      });
      if (!ok) {
        setCustomerQuery(customerLabel(selectedCustomer));
        return;
      }
    }
    invoiceReqRef.current += 1; // drop any invoice still loading for the previous customer
    setLoadingInvoice(false);
    setInvoiceListOpen(false);
    setSelectedCustomer(c);
    setCustomerQuery(customerLabel(c));
    setInvoice(null);
    setRows([]);
    setInvoiceQuery('');
    setInvoiceError('');
    // a vehicle number belongs to the previous customer's bill: start empty for the new customer
    autoVehicleRef.current = '';
    setClaim((cl) => (cl._id ? cl : { ...cl, vehicleNumber: '' }));
    setCustomerAccount(null);
    setTimeout(() => invoiceInputRef.current?.focus(), 30);
    await loadCustomerAccount(c.code);
  };

  const resetForm = async ({ ask = true } = {}) => {
    const dirty = !isSaved && rows.some((r) => r.selected);
    if (ask && dirty) {
      const ok = await confirm({
        title: 'SOFAST POS - New Warranty Claim',
        message: 'Discard the unsaved warranty claim and start a new one?',
        icon: 'warning',
      });
      if (!ok) return;
    }
    invoiceReqRef.current += 1;
    customerReqRef.current += 1;
    setLoadingInvoice(false);
    setLoadingCustomer(false);
    setInvoiceListOpen(false);
    setClaim(emptyClaim());
    setInvoice(null);
    setRows([]);
    setInvoiceQuery('');
    setInvoiceError('');
    autoVehicleRef.current = '';
    setSelectedCustomer(null);
    setCustomerAccount(null);
    setCustomerQuery('');
    loadWarrantyCustomers();
    await fetchNextNumber();
    setTimeout(() => customerInputRef.current?.focus(), 50);
  };

  // "Open Claim" lookup on the claim tab (replaces the old Claim History tab)
  const [claimLookup, setClaimLookup] = useState([]);
  const [openClaimNo, setOpenClaimNo] = useState('');
  const loadClaimLookup = useCallback(async () => {
    try {
      const res = await api.get('/warranty-claims');
      setClaimLookup(res.data?.data || []);
    } catch {
      setClaimLookup([]);
    }
  }, []);
  useEffect(() => {
    loadClaimLookup();
  }, [loadClaimLookup]);
  const openClaimFromLookup = async () => {
    const typed = openClaimNo.trim();
    if (!typed) return;
    const ref = typed.split(/\s/)[0];
    const dirty = !isSaved && rows.some((r) => r.selected);
    if (dirty) {
      const ok = await confirm({
        title: 'SOFAST POS - Open Warranty Claim',
        message: `Discard the unsaved warranty claim and open ${ref}?`,
        icon: 'warning',
      });
      if (!ok) return;
    }
    const c = await openClaim(ref);
    if (c) setOpenClaimNo('');
  };

  const openClaim = async (ref, { tab = 'claim' } = {}) => {
    try {
      const res = await api.get(`/warranty-claims/${encodeURIComponent(ref)}`);
      const c = res.data?.data;
      if (!c) throw new Error('Claim not found');
      setClaim({ ...emptyClaim(), ...c, date: toInputDate(c.date) });
      const known = warrantyCustomers.find((w) => c.customerCode && w.code.toLowerCase() === c.customerCode.toLowerCase());
      const cust = known || {
        code: c.customerCode || '',
        name: displayCustomerName(c.customerName),
        telephone: c.customerTelephone || '',
        category: '',
      };
      setSelectedCustomer(cust);
      setCustomerQuery(customerLabel(cust));
      setCustomerAccount(null);
      if (cust.code) loadCustomerAccount(cust.code, { quiet: true });
      const inv = await loadInvoice(c.invoiceNumber, { excludeClaim: c._id, savedLines: c.lineItems, quiet: true });
      if (!inv) {
        // invoice no longer loadable: show the saved lines read-only
        setInvoice({
          invoiceNumber: c.invoiceNumber,
          date: c.invoiceDate,
          customerCode: c.customerCode,
          customerName: c.customerName,
          customerTelephone: c.customerTelephone,
          netTotal: c.invoiceTotal,
        });
        setRows(
          (c.lineItems || []).map((l) => ({
            ...l,
            claimableQty: l.claimQty,
            selected: true,
            claimQty: String(l.claimQty),
            claimAmount: String(l.claimAmount),
            amountTouched: true,
          }))
        );
      }
      setActiveTab(tab);
      loadClaimLookup();
      return c;
    } catch (err) {
      notify('error', errMsg(err, `Could not open claim ${ref}`));
      return null;
    }
  };

  // Deep link: /warranty-claim?claim=WC-0001
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const ref = p.get('claim');
    if (ref) openClaim(ref);
    const tab = p.get('tab');
    if (tab && TABS.some((t) => t.id === tab)) setActiveTab(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateRow = (idx, patch) => {
    setRows((prev) =>
      prev.map((r, i) => {
        if (i !== idx) return r;
        const next = { ...r, ...patch };
        // Default claim amount = claim qty × net selling price, until the user types an amount
        if ('claimQty' in patch && !next.amountTouched) {
          const q = parseFloat(next.claimQty);
          next.claimAmount = q > 0 ? String(round2(q * (r.netUnitPrice || r.sellingPrice || 0))) : '';
        }
        if ('selected' in patch) {
          if (patch.selected && !next.claimQty) {
            const q = Math.min(1, r.claimableQty || 0) || r.claimableQty || 0;
            next.claimQty = q > 0 ? String(q) : '';
            next.claimAmount = q > 0 ? String(round2(q * (r.netUnitPrice || r.sellingPrice || 0))) : '';
            next.amountTouched = false;
          }
          if (!patch.selected) {
            next.claimQty = '';
            next.claimAmount = '';
            next.amountTouched = false;
          }
        }
        return next;
      })
    );
  };

  const rowError = (r) => {
    if (!r.selected) return '';
    const q = parseFloat(r.claimQty);
    if (!(q > 0)) return 'Enter claim qty';
    if (q > (r.claimableQty || 0) + 0.005) return `Max ${fmtQty(r.claimableQty)}`;
    const a = parseFloat(r.claimAmount);
    if (isNaN(a) || a < 0) return 'Enter amount';
    return '';
  };

  const selectedRows = rows.filter((r) => r.selected);
  const formErrors = selectedRows.map(rowError).filter(Boolean);
  const formTotal = round2(selectedRows.reduce((s, r) => s + (parseFloat(r.claimAmount) || 0), 0));
  const formQty = round2(selectedRows.reduce((s, r) => s + (parseFloat(r.claimQty) || 0), 0));

  const validateForm = async () => {
    if (!isSaved && !selectedCustomer) {
      await msgBox('Warranty Claim', 'Select the warranty customer first.', 'warning');
      customerInputRef.current?.focus();
      return false;
    }
    if (!invoice) {
      await msgBox('Warranty Claim', 'Select a valid original invoice first.', 'warning');
      invoiceInputRef.current?.focus();
      return false;
    }
    if (!claim.warrantyCompany.trim()) {
      await msgBox('Warranty Claim', 'Enter the warranty company name.', 'warning');
      return false;
    }
    if (selectedRows.length === 0) {
      await msgBox('Warranty Claim', 'Tick at least one invoice item for the claim.', 'warning');
      return false;
    }
    if (formErrors.length) {
      await msgBox('Warranty Claim', `Fix the highlighted rows: ${formErrors.join(', ')}`, 'warning');
      return false;
    }
    if (!(formTotal > 0)) {
      await msgBox('Warranty Claim', 'Total claim amount must be greater than zero.', 'warning');
      return false;
    }
    return true;
  };

  const payloadFromForm = (status) => ({
    claimNumber: claim.claimNumber,
    date: claim.date,
    invoiceNumber: invoice?.invoiceNumber,
    customerCode: isSaved ? claim.customerCode : selectedCustomer?.code,
    vehicleNumber: claim.vehicleNumber,
    warrantyCompany: claim.warrantyCompany.trim(),
    remarks: claim.remarks,
    status,
    lineItems: selectedRows.map((r) => ({
      invoiceLineId: r.invoiceLineId,
      itemCode: r.itemCode,
      claimQty: parseFloat(r.claimQty),
      claimAmount: parseFloat(r.claimAmount) || 0,
      remarks: r.remarks || '',
    })),
  });

  const handleSave = async (status) => {
    if (savingRef.current) return;
    if (!(await validateForm())) return;
    savingRef.current = true;
    try {
      const ok = await confirm({
        title: 'SOFAST POS - Save Warranty Claim',
        message:
          `${isSaved ? 'Update' : 'Save'} warranty claim ${claim.claimNumber || ''}` +
          `${!isSaved ? ` as ${status}` : ''}?\n\n` +
          `Customer ${selectedCustomer ? customerLabel(selectedCustomer) : displayCustomerName(invoice.customerName)}\n` +
          `Invoice ${invoice.invoiceNumber}\n` +
          `${selectedRows.length} item(s), Claim Amount Rs. ${fmtMoney(formTotal)}\n` +
          'The original invoice, customer balance and stock are not changed.',
        icon: 'question',
      });
      if (!ok) return;
      setSaving(true);
      const res = isSaved
        ? await api.put(`/warranty-claims/${claim._id}`, payloadFromForm(claim.status))
        : await api.post('/warranty-claims', payloadFromForm(status));
      const saved = res.data?.data;
      await openClaim(saved.claimNumber);
      loadCompanies();
      const renum = res.data?.renumbered ? `\n(Number ${res.data.renumbered.from} was taken — saved as ${res.data.renumbered.to})` : '';
      await msgBox('Warranty Claim', `${res.data?.message || 'Saved'}${renum}`, 'success');
    } catch (err) {
      await msgBox('Warranty Claim', errMsg(err, 'Could not save the warranty claim'), 'error');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const openStatusDialog = (status) => {
    setStatusDialog({
      status,
      amount: status === 'Approved' ? String(claim.approvedAmount > 0 ? claim.approvedAmount : claim.totalClaimAmount) : '',
      note: '',
    });
  };

  const submitStatus = async () => {
    if (!statusDialog || savingRef.current) return;
    const { status, amount, note } = statusDialog;
    if (status === 'Rejected' && !note.trim()) {
      notify('error', 'Enter a reason for rejecting the claim');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const res = await api.post(`/warranty-claims/${claim._id}/status`, {
        status,
        approvedAmount: status === 'Approved' ? parseFloat(amount) : undefined,
        note,
      });
      setStatusDialog(null);
      await openClaim(claim.claimNumber);
      notify('success', res.data?.message || `Claim is now ${status}`);
    } catch (err) {
      await msgBox('Warranty Claim', errMsg(err, 'Could not change the status'), 'error');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // ===================================================================
  // Shared claim list (Credit Balance, Payment, History)
  // ===================================================================
  const [claimsList, setClaimsList] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loadingList, setLoadingList] = useState(false);
  // Warranty Remaining Balance tab: filters + which claims the table shows
  const emptyBalanceFilters = { company: '', customer: '', claimNumber: '', from: '', to: '' };
  const [balanceFilters, setBalanceFilters] = useState(emptyBalanceFilters);
  // approved = Approved / Partially Paid / Fully Paid; outstanding = still owed; settled = Fully Paid; all = every status
  const [balanceScope, setBalanceScope] = useState('approved');
  const [balanceView, setBalanceView] = useState('customers'); // customers | claims
  const [custScope, setCustScope] = useState('outstanding'); // outstanding | paid | all
  const [custBalances, setCustBalances] = useState([]);
  const [custSummary, setCustSummary] = useState(null);
  const [loadingCustBalances, setLoadingCustBalances] = useState(false);
  const [custDetail, setCustDetail] = useState(null); // {customer, claims, loading}
  const balanceParams = (f) => {
    const p = {};
    if (f.company) {
      p.company = f.company;
      p.companyExact = 'true';
    }
    ['customer', 'claimNumber', 'from', 'to'].forEach((k) => {
      if (String(f[k] || '').trim()) p[k] = String(f[k]).trim();
    });
    return p;
  };
  // All statuses are loaded so the company figures include pending / rejected claim counts;
  // money totals from the server count approved claims only.
  // The company panel always lists every company (same filters, company not applied)
  const [balanceCompanies, setBalanceCompanies] = useState([]);
  const loadCustomerBalances = async (f = balanceFilters, scope = custScope) => {
    setLoadingCustBalances(true);
    try {
      const res = await api.get('/warranty-claims/customer-balances', {
        params: {
          scope,
          company: f.company || undefined,
          companyExact: f.company ? 'true' : undefined,
          customer: f.customer?.trim() || undefined,
          from: f.from || undefined,
          to: f.to || undefined,
        },
      });
      setCustBalances(res.data?.data || []);
      setCustSummary(res.data?.summary || null);
    } catch (err) {
      notify('error', errMsg(err, 'Could not load warranty customer balances'));
    } finally {
      setLoadingCustBalances(false);
    }
  };
  // View Details: every claim of the customer (not limited by the list filter)
  const openCustomerDetail = async (r) => {
    setCustDetail({ customer: r, claims: [], loading: true });
    try {
      const res = await api.get('/warranty-claims', {
        params: r.customerCode ? { customerCode: r.customerCode } : { customer: r.customerName },
      });
      setCustDetail((d) => (d && d.customer === r ? { ...d, claims: res.data?.data || [], loading: false } : d));
    } catch (err) {
      setCustDetail((d) => (d ? { ...d, loading: false } : d));
      notify('error', errMsg(err, 'Could not load the customer\'s claims'));
    }
  };
  const loadBalance = async (f = balanceFilters, view = balanceView) => {
    if (view === 'customers') {
      await loadCustomerBalances(f);
      if (custDetail) await openCustomerDetail(custDetail.customer);
      return;
    }
    const params = balanceParams(f);
    const overview = f.company
      ? api
          .get('/warranty-claims', { params: { ...params, company: undefined, companyExact: undefined } })
          .then((res) => res.data?.summary?.byCompany || [])
          .catch(() => null)
      : null;
    await loadClaims(params);
    const list = overview ? await overview : null;
    setBalanceCompanies(list);
  };
  // Reload whichever list is on screen after a payment / cheque change
  const refreshClaimList = async () => {
    if (activeTab === 'balance') await loadBalance();
    else await loadClaims({ status: 'Approved,Partially Paid,Fully Paid' });
  };

  const loadClaims = useCallback(async (params = {}) => {
    setLoadingList(true);
    try {
      const res = await api.get('/warranty-claims', { params });
      if (res.data?.success) {
        setClaimsList(res.data.data || []);
        setSummary(res.data.summary || null);
      }
    } catch (err) {
      notify('error', errMsg(err, 'Could not load warranty claims'));
    } finally {
      setLoadingList(false);
    }
  }, [notify]);

  useEffect(() => {
    if (activeTab === 'balance') loadBalance();
    if (activeTab === 'payment') loadClaims({ status: 'Approved,Partially Paid,Fully Paid' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const balanceRows = useMemo(() => {
    const isApproved = (c) => ['Approved', 'Partially Paid', 'Fully Paid'].includes(c.status);
    if (balanceScope === 'all') return claimsList;
    if (balanceScope === 'outstanding') return claimsList.filter((c) => isApproved(c) && c.outstandingBalance > 0.005);
    if (balanceScope === 'settled') return claimsList.filter((c) => c.status === 'Fully Paid');
    return claimsList.filter(isApproved);
  }, [claimsList, balanceScope]);
  // Table footer: approved claims among the rows shown (pending / rejected are never counted)
  const balanceTotals = useMemo(() => {
    const counted = balanceRows.filter((c) => ['Approved', 'Partially Paid', 'Fully Paid'].includes(c.status));
    return {
      count: counted.length,
      approved: round2(counted.reduce((sum, c) => sum + (c.approvedAmount || 0), 0)),
      received: round2(counted.reduce((sum, c) => sum + (c.amountReceived || 0), 0)),
      outstanding: round2(counted.reduce((sum, c) => sum + (c.outstandingBalance || 0), 0)),
    };
  }, [balanceRows]);

  // ===================================================================
  // TAB 3: Receive Warranty Payment
  // ===================================================================
  const emptyPayment = () => ({
    company: '',
    claimId: '',
    paymentDate: today(),
    chequeNo: '',
    chequeDate: today(),
    amount: '',
    bankName: '',
    chequeReference: '',
    remarks: '',
  });
  const [payForm, setPayForm] = useState(emptyPayment);
  const [payClaim, setPayClaim] = useState(null);
  const [payments, setPayments] = useState([]);

  // Claim picker: only approved claims that still have a balance to receive
  const [payQuery, setPayQuery] = useState('');
  const [payListOpen, setPayListOpen] = useState(false);
  const [payHighlight, setPayHighlight] = useState(0);
  const [payFiltering, setPayFiltering] = useState(false);
  const payBoxRef = useRef(null);
  const payInputRef = useRef(null);
  const payClaimLabel = (c) => `${c.claimNumber} — ${displayCustomerName(c.customerName)}`;
  const payClaimOptions = useMemo(
    () => claimsList.filter((c) => PAYABLE.includes(c.status) && c.outstandingBalance > 0.005),
    [claimsList]
  );
  const payMatches = useMemo(() => {
    const q = payQuery.trim().toLowerCase();
    if (!payFiltering || !q) return payClaimOptions;
    return payClaimOptions.filter((c) =>
      [c.claimNumber, c.invoiceNumber, c.customerCode, displayCustomerName(c.customerName), c.warrantyCompany].some((v) =>
        String(v || '').toLowerCase().includes(q)
      )
    );
  }, [payQuery, payFiltering, payClaimOptions]);
  useEffect(() => {
    if (!payListOpen) return undefined;
    const onDown = (e) => {
      if (payBoxRef.current && !payBoxRef.current.contains(e.target)) setPayListOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [payListOpen]);

  const loadPayments = useCallback(async (claimId) => {
    if (!claimId) {
      setPayClaim(null);
      setPayments([]);
      return;
    }
    try {
      const res = await api.get(`/warranty-claims/${claimId}/payments`);
      setPayClaim(res.data?.claim || null);
      setPayments(res.data?.data || []);
    } catch (err) {
      notify('error', errMsg(err, 'Could not load payments'));
    }
  }, [notify]);

  const selectPayClaim = (c) => {
    setPayListOpen(false);
    setPayFiltering(false);
    if (!c) return;
    setPayForm((f) => ({ ...f, claimId: c._id, company: c.warrantyCompany }));
    setPayQuery(payClaimLabel(c));
    loadPayments(c._id);
    setTimeout(() => document.getElementById('wc-cheque-no')?.focus(), 50);
  };
  // New: start over (no claim). Clear: empty the cheque fields, keep the claim.
  const newPayment = () => {
    setPayForm(emptyPayment());
    setPayQuery('');
    setPayFiltering(false);
    loadPayments('');
    loadClaims({ status: 'Approved,Partially Paid,Fully Paid' });
    setTimeout(() => payInputRef.current?.focus(), 50);
  };
  const clearPaymentFields = () => {
    setPayForm((f) => ({ ...emptyPayment(), company: f.company, claimId: f.claimId }));
    setTimeout(() => document.getElementById('wc-cheque-no')?.focus(), 50);
  };

  const openPaymentFor = async (c) => {
    setPayForm({ ...emptyPayment(), company: c.warrantyCompany, claimId: c._id });
    setPayQuery(payClaimLabel(c));
    setPayFiltering(false);
    setActiveTab('payment');
    await loadClaims({ status: 'Approved,Partially Paid,Fully Paid' });
    await loadPayments(c._id);
  };

  const payAmount = parseFloat(payForm.amount);
  const payOutstanding = payClaim ? payClaim.outstandingBalance : 0;
  const payErrors = [];
  if (payClaim) {
    if (!PAYABLE.includes(payClaim.status)) payErrors.push(`Claim is ${payClaim.status}`);
    if (payForm.amount !== '' && !(payAmount > 0)) payErrors.push('Amount must be greater than zero');
    if (payAmount > payOutstanding + 0.005) payErrors.push(`More than outstanding Rs. ${fmtMoney(payOutstanding)}`);
  }
  const duplicateCheque =
    payForm.chequeNo.trim() &&
    payments.find(
      (p) =>
        p.chequeNo.toUpperCase() === payForm.chequeNo.trim().toUpperCase() &&
        p.bankName.toUpperCase() === payForm.bankName.trim().toUpperCase()
    );
  if (duplicateCheque) payErrors.push(`Cheque already recorded (${duplicateCheque.paymentNumber})`);

  const savePayment = async () => {
    if (savingRef.current) return;
    if (!payClaim) return msgBox('Warranty Payment', 'Select the warranty claim being paid.', 'warning');
    if (!payForm.chequeNo.trim()) return msgBox('Warranty Payment', 'Cheque number is required.', 'warning');
    if (!payForm.chequeDate) return msgBox('Warranty Payment', 'Cheque date is required.', 'warning');
    if (!payForm.chequeReference.trim()) return msgBox('Warranty Payment', 'Cheque invoice / reference number is required.', 'warning');
    if (!payForm.bankName.trim()) return msgBox('Warranty Payment', 'Bank name is required.', 'warning');
    if (!(payAmount > 0)) return msgBox('Warranty Payment', 'Cheque amount must be greater than zero.', 'warning');
    if (payErrors.length) return msgBox('Warranty Payment', payErrors.join('\n'), 'warning');

    savingRef.current = true;
    try {
      const after = round2(payOutstanding - payAmount);
      const ok = await confirm({
        title: 'SOFAST POS - Save Payment',
        message:
          `Save cheque ${payForm.chequeNo.trim()} (${payForm.bankName.trim()}) for Rs. ${fmtMoney(payAmount)}?\n\n` +
          `Claim ${payClaim.claimNumber} — ${payClaim.warrantyCompany}\n` +
          `Reference ${payForm.chequeReference.trim()}\n` +
          `Remaining warranty balance: Rs. ${fmtMoney(payOutstanding)} → Rs. ${fmtMoney(after)}\n\n` +
          'The cheque stays Pending until it is realized. The customer balance is not changed.',
        icon: 'question',
      });
      if (!ok) return;
      setSaving(true);
      const res = await api.post(`/warranty-claims/${payClaim._id}/payments`, {
        paymentDate: payForm.paymentDate,
        chequeNo: payForm.chequeNo.trim(),
        chequeDate: payForm.chequeDate,
        amount: payAmount,
        bankName: payForm.bankName.trim(),
        chequeReference: payForm.chequeReference.trim(),
        remarks: payForm.remarks.trim(),
      });
      const c = res.data?.claim;
      setPayForm((f) => ({ ...emptyPayment(), company: f.company, claimId: f.claimId }));
      await loadPayments(payClaim._id);
      await loadClaims({ status: 'Approved,Partially Paid,Fully Paid' });
      loadClaimLookup();
      loadCustomerBalances();
      if (claim._id && String(claim._id) === String(payClaim._id)) refreshOpenClaimMoney();
      await msgBox(
        'Warranty Payment',
        `${res.data?.message}\n\nReceived: Rs. ${fmtMoney(c?.amountReceived)}\nOutstanding: Rs. ${fmtMoney(c?.outstandingBalance)}\nStatus: ${c?.status}`,
        'success'
      );
    } catch (err) {
      await msgBox('Warranty Payment', errMsg(err, 'Could not save the cheque payment'), 'error');
      if (payClaim) loadPayments(payClaim._id);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const changeRealization = async (p, target) => {
    if (savingRef.current) return;
    let realizedDate;
    const ok = await confirm({
      title: 'SOFAST POS - Cheque Status',
      message:
        target === 'Returned'
          ? `Mark cheque ${p.chequeNo} (Rs. ${fmtMoney(p.amount)}) as RETURNED / bounced?\n\nThe amount will no longer count as received and the claim balance goes back up.`
          : target === 'Realized'
            ? `Mark cheque ${p.chequeNo} (Rs. ${fmtMoney(p.amount)}) as REALIZED (cleared in the bank) today?`
            : `Set cheque ${p.chequeNo} back to PENDING realization?`,
      icon: target === 'Returned' ? 'warning' : 'question',
    });
    if (!ok) return;
    if (target === 'Realized') realizedDate = today();
    savingRef.current = true;
    try {
      const res = await api.patch(`/warranty-claims/payments/${p._id}/realization`, {
        realizationStatus: target,
        realizedDate,
      });
      notify('success', res.data?.message || 'Cheque status updated');
      await loadPayments(p.claimId);
      await refreshClaimList();
      if (historyModal) await openHistoryModal(historyModal.claim);
      if (claim._id && String(p.claimId) === String(claim._id)) await refreshOpenClaimMoney();
    } catch (err) {
      await msgBox('Cheque Status', errMsg(err, 'Could not change the cheque status'), 'error');
    } finally {
      savingRef.current = false;
    }
  };

  // Payment totals of the claim open in the form, without reloading the invoice or changing tab
  const refreshOpenClaimMoney = async () => {
    if (!claim._id) return;
    try {
      const res = await api.get(`/warranty-claims/${claim._id}`);
      const c = res.data?.data;
      if (c) {
        setClaim((cur) =>
          cur._id === c._id
            ? {
                ...cur,
                status: c.status,
                approvedAmount: c.approvedAmount,
                amountReceived: c.amountReceived,
                amountRealized: c.amountRealized,
                outstandingBalance: c.outstandingBalance,
                auditLog: c.auditLog || cur.auditLog,
              }
            : cur
        );
      }
    } catch {
      /* the list refresh shows any error */
    }
  };

  // Payment history modal (from Claim History / Credit Balance)
  const [historyModal, setHistoryModal] = useState(null); // {claim, payments}
  const openHistoryModal = async (c) => {
    try {
      const res = await api.get(`/warranty-claims/${c._id}`);
      setHistoryModal({ claim: res.data?.data || c, payments: res.data?.payments || [] });
    } catch (err) {
      notify('error', errMsg(err, 'Could not load payment history'));
    }
  };

  // ===================================================================
  // Invoice dropdown: the selected warranty customer's invoices only
  // ===================================================================
  const invoiceMatches = useMemo(() => {
    const list = customerAccount?.invoices || [];
    const q = invoiceQuery.trim().toLowerCase();
    if (!q || !invoiceFiltering) return list;
    return list.filter((i) => String(i.invoiceNumber || '').toLowerCase().includes(q));
  }, [customerAccount, invoiceQuery, invoiceFiltering]);

  // close the invoice list on an outside click
  useEffect(() => {
    if (!invoiceListOpen) return undefined;
    const onDown = (e) => {
      if (invoiceBoxRef.current && !invoiceBoxRef.current.contains(e.target)) setInvoiceListOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [invoiceListOpen]);

  const selectInvoice = async (i) => {
    setInvoiceListOpen(false);
    if (!i) return;
    if (i.isCancelled) {
      notify('error', `Invoice ${i.invoiceNumber} is cancelled. A warranty claim cannot be made on it.`);
      return;
    }
    if (invoice && invoice.invoiceNumber === i.invoiceNumber) {
      setInvoiceQuery(i.invoiceNumber);
      return;
    }
    if (rows.some((r) => r.selected)) {
      const ok = await confirm({
        title: 'SOFAST POS - Change Invoice',
        message: `Change the invoice to ${i.invoiceNumber}?\n\nThe items ticked on ${invoice?.invoiceNumber || 'the current invoice'} will be cleared.`,
        icon: 'warning',
      });
      if (!ok) {
        setInvoiceQuery(invoice?.invoiceNumber || '');
        return;
      }
    }
    await loadInvoice(i.invoiceNumber);
  };

  // ===================================================================
  // Render helpers
  // ===================================================================
  const renderClaimTab = () => {
    const sm = customerAccount?.summary;
    const custOutstanding = sm ? sm.remainingBalance : null;
    const billVehicle = invoice?.vehicleNumber || '';
    const vehicleNote = !invoice
      ? ''
      : billVehicle && claim.vehicleNumber === billVehicle
        ? 'From the saved record'
        : claim.vehicleNumber
          ? 'Entered manually'
          : 'Not recorded — type it here';
    const show = (v) => (v === undefined || v === null || v === '' ? '—' : v);
    const invoiceAmount = bill ? bill.invoiceTotal : invoice?.netTotal;

    return (
      <div className="wc-tab-body wc-claim-body">
        {/* 1. Warranty Customer Selection */}
        <section className="wc-card wc-sec">
          <div className="wc-card-title">
            <span><span className="wc-sec-no">1</span>Warranty Customer Selection</span>
            <span className="wc-title-right">
              <span className="wc-open-claim">
                <label htmlFor="wc-open-claim">Open Claim</label>
                <input
                  id="wc-open-claim"
                  className="wc-input"
                  list="wc-open-claim-list"
                  placeholder="Claim No."
                  autoComplete="off"
                  value={openClaimNo}
                  onChange={(e) => setOpenClaimNo(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      openClaimFromLookup();
                    }
                  }}
                />
                <datalist id="wc-open-claim-list">
                  {claimLookup.map((c) => (
                    <option key={c._id} value={c.claimNumber}>
                      {`${displayCustomerName(c.customerName)} · Inv ${c.invoiceNumber} · ${c.status}`}
                    </option>
                  ))}
                </datalist>
                <button type="button" className="wc-btn" disabled={!openClaimNo.trim()} onClick={openClaimFromLookup}>
                  Open
                </button>
              </span>
              <span className={statusClass(claim.status)}>{isSaved ? `${claim.claimNumber} · ${claim.status}` : 'New claim — not saved'}</span>
            </span>
          </div>
          <div className="wc-sel-row">
            <label className="wc-label" htmlFor="wc-customer">Warranty Customer</label>
            <div className="wc-cust-box" ref={customerBoxRef}>
              <div className="wc-input-group">
                <input
                  id="wc-customer"
                  ref={customerInputRef}
                  className="wc-input wc-input-strong"
                  placeholder={
                    customersLoaded && warrantyCustomers.length === 0 ? 'No warranty customers yet' : 'Search by customer code or name'
                  }
                  value={customerQuery}
                  disabled={isSaved}
                  autoComplete="off"
                  role="combobox"
                  aria-expanded={customerListOpen}
                  aria-controls="wc-customer-list"
                  onFocus={() => {
                    setCustomerListOpen(true);
                    setCustomerHighlight(0);
                  }}
                  onChange={(e) => {
                    setCustomerQuery(e.target.value);
                    setCustomerListOpen(true);
                    setCustomerHighlight(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setCustomerListOpen(true);
                      setCustomerHighlight((h) => Math.min(h + 1, Math.max(0, customerMatches.length - 1)));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setCustomerHighlight((h) => Math.max(0, h - 1));
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      if (customerListOpen && customerMatches[customerHighlight]) selectCustomer(customerMatches[customerHighlight]);
                      else if (selectedCustomer) invoiceInputRef.current?.focus();
                    } else if (e.key === 'Escape') {
                      if (customerListOpen) {
                        e.stopPropagation();
                        setCustomerListOpen(false);
                        if (selectedCustomer) setCustomerQuery(customerLabel(selectedCustomer));
                      }
                    } else if (e.key === 'Tab') {
                      setCustomerListOpen(false);
                    }
                  }}
                />
                <button
                  type="button"
                  className="wc-icon-btn"
                  title="Show warranty customers"
                  disabled={isSaved}
                  onClick={() => {
                    setCustomerListOpen((o) => !o);
                    customerInputRef.current?.focus();
                  }}
                >
                  &#9660;
                </button>
              </div>
              {customerListOpen && !isSaved && (
                <div className="wc-cust-dropdown" id="wc-customer-list" role="listbox">
                  {customerMatches.length > 0 ? (
                    <table className="wc-table">
                      <thead>
                        <tr>
                          <th>Code</th>
                          <th>Customer Name</th>
                          <th>Telephone</th>
                          <th>Category</th>
                        </tr>
                      </thead>
                      <tbody>
                        {customerMatches.map((c, i) => (
                          <tr
                            key={c._id || c.code}
                            role="option"
                            aria-selected={i === customerHighlight}
                            className={`wc-click-row ${i === customerHighlight ? 'wc-row-active' : ''} ${
                              selectedCustomer?.code === c.code ? 'wc-row-current' : ''
                            }`}
                            onMouseEnter={() => setCustomerHighlight(i)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              selectCustomer(c);
                            }}
                          >
                            <td className="wc-code">{c.code}</td>
                            <td>{c.name}</td>
                            <td>{c.telephone || '—'}</td>
                            <td>{c.category}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="wc-cust-empty">
                      {!customersLoaded
                        ? 'Loading…'
                        : warrantyCustomers.length === 0
                          ? warrantyCategories.length
                            ? `No registered customer is in a Warranty Claim category (${warrantyCategories.join(', ')}). Set the customer's Category in Customer Master.`
                            : 'No category is marked "Warranty Claim". In Customer Master, open Category (...) and tick Warranty Claim.'
                          : `No warranty customer matches '${customerQuery.trim()}'.`}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="wc-sel-facts">
              {selectedCustomer ? (
                <>
                  <span className="wc-fact"><em>Telephone</em>{selectedCustomer.telephone || '—'}</span>
                  {selectedCustomer.category && <span className="wc-cat-chip">{selectedCustomer.category}</span>}
                  <span className="wc-fact">
                    <em>Invoices</em>
                    {customerAccount ? customerAccount.invoices.length : loadingCustomer ? '…' : '—'}
                  </span>
                </>
              ) : (
                <span className="wc-sel-hint">
                  {customersLoaded
                    ? `${warrantyCustomers.length} warranty customer(s) — only customers in a Warranty Claim category are listed`
                    : 'Loading warranty customers…'}
                </span>
              )}
            </div>
          </div>
        </section>

        <div className="wc-info-grid">
          {/* 2. Selected Customer and Invoice Information */}
          <section className="wc-card wc-sec">
            <div className="wc-card-title">
              <span><span className="wc-sec-no">2</span>Selected Customer and Invoice Information</span>
              {invoice?.existingClaims?.length > 0 && (
                <span className="wc-card-title-sub">Other claims on this invoice: {invoice.existingClaims.join(', ')}</span>
              )}
            </div>
            <div className="wc-sel-row wc-sel-row-invoice">
              <label className="wc-label" htmlFor="wc-invoice">Invoice Number</label>
              <div className="wc-cust-box wc-inv-box" ref={invoiceBoxRef}>
                <div className="wc-input-group">
                  <input
                    id="wc-invoice"
                    ref={invoiceInputRef}
                    className={`wc-input wc-input-strong ${invoiceError ? 'invalid' : ''}`}
                    placeholder={
                      !selectedCustomer
                        ? 'Select the warranty customer first'
                        : customerAccount && customerAccount.invoices.length === 0
                          ? 'This customer has no invoices'
                          : `Select or type an invoice of ${selectedCustomer.code}`
                    }
                    value={invoiceQuery}
                    disabled={isSaved || !selectedCustomer}
                    autoComplete="off"
                    role="combobox"
                    aria-expanded={invoiceListOpen}
                    aria-controls="wc-invoice-list"
                    onFocus={(e) => {
                      setInvoiceFiltering(false);
                      setInvoiceListOpen(true);
                      setInvoiceHighlight(0);
                      e.target.select();
                    }}
                    onClick={() => {
                      if (!invoiceListOpen) {
                        setInvoiceFiltering(false);
                        setInvoiceListOpen(true);
                        setInvoiceHighlight(0);
                      }
                    }}
                    onChange={(e) => {
                      setInvoiceFiltering(true);
                      setInvoiceQuery(e.target.value);
                      setInvoiceListOpen(true);
                      setInvoiceHighlight(0);
                      if (invoiceError) setInvoiceError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setInvoiceListOpen(true);
                        setInvoiceHighlight((h) => Math.min(h + 1, Math.max(0, invoiceMatches.length - 1)));
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setInvoiceHighlight((h) => Math.max(0, h - 1));
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        if (invoiceListOpen && invoiceMatches[invoiceHighlight]) selectInvoice(invoiceMatches[invoiceHighlight]);
                        else if (invoiceQuery.trim() && invoiceQuery.trim() !== invoice?.invoiceNumber) {
                          setInvoiceListOpen(false);
                          loadInvoice(invoiceQuery);
                        }
                      } else if (e.key === 'Escape') {
                        if (invoiceListOpen) {
                          e.stopPropagation();
                          setInvoiceListOpen(false);
                          if (invoice) setInvoiceQuery(invoice.invoiceNumber);
                        }
                      } else if (e.key === 'Tab') {
                        setInvoiceListOpen(false);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="wc-icon-btn"
                    title={selectedCustomer ? `Invoices of ${selectedCustomer.name}` : 'Select the warranty customer first'}
                    disabled={isSaved || !selectedCustomer}
                    onClick={() => {
                      setInvoiceFiltering(false);
                      setInvoiceListOpen((o) => !o);
                      invoiceInputRef.current?.focus();
                    }}
                  >
                    &#9660;
                  </button>
                </div>
                {invoiceListOpen && !isSaved && selectedCustomer && (
                  <div className="wc-cust-dropdown wc-inv-dropdown" id="wc-invoice-list" role="listbox">
                    {invoiceMatches.length > 0 ? (
                      <table className="wc-table">
                        <thead>
                          <tr>
                            <th>Invoice No.</th>
                            <th>Issue Date</th>
                            <th className="r">Amount</th>
                            <th className="r">Outstanding</th>
                            <th>Status</th>
                            <th>Claims</th>
                          </tr>
                        </thead>
                        <tbody>
                          {invoiceMatches.map((i, idx) => (
                            <tr
                              key={i._id || i.invoiceNumber}
                              role="option"
                              aria-selected={idx === invoiceHighlight}
                              aria-disabled={i.isCancelled}
                              title={i.isCancelled ? 'Cancelled — a warranty claim cannot be made on it' : ''}
                              className={`wc-click-row ${idx === invoiceHighlight ? 'wc-row-active' : ''} ${
                                invoice?.invoiceNumber === i.invoiceNumber ? 'wc-row-current' : ''
                              } ${i.isCancelled ? 'wc-row-muted' : ''}`}
                              onMouseEnter={() => setInvoiceHighlight(idx)}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                selectInvoice(i);
                              }}
                            >
                              <td className="wc-code">{i.invoiceNumber}</td>
                              <td>{fmtDate(i.date)}</td>
                              <td className="r">{fmtMoney(i.invoiceTotal)}</td>
                              <td className="r">{i.isCancelled ? '—' : fmtMoney(i.outstanding)}</td>
                              <td>
                                <span className={`wc-pay-chip wc-pay-${i.paymentStatus.toLowerCase().replace(/\s+/g, '-')}`}>
                                  {i.isCancelled ? 'Cancelled' : i.paymentStatus}
                                </span>
                              </td>
                              <td>{i.claims.length ? i.claims.join(', ') : '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <div className="wc-cust-empty">
                        {loadingCustomer
                          ? 'Loading invoices…'
                          : customerAccount?.invoices.length
                            ? `No invoice of ${selectedCustomer.code} matches '${invoiceQuery.trim()}'.`
                            : `${selectedCustomer.name} has no invoices.`}
                      </div>
                    )}
                  </div>
                )}
              </div>
              <span className="wc-sel-hint">{loadingInvoice ? 'Loading invoice…' : ''}</span>
            </div>
            {invoiceError && (
              <div className="wc-search-error" role="alert">
                &#9888; {invoiceError}
              </div>
            )}
            <div className={`wc-info-fields ${invoice ? 'loaded' : ''}`}>
              <div className="wc-info"><span>Invoice Number</span><strong className="wc-code">{show(invoice?.invoiceNumber)}</strong></div>
              <div className="wc-info"><span>Invoice Issue Date</span><strong>{invoice ? fmtDate(invoice.date) || '—' : '—'}</strong></div>
              <div className="wc-info wc-info-money">
                <span>Invoice Amount</span>
                <strong>{invoice ? `Rs. ${fmtMoney(invoiceAmount)}` : '—'}</strong>
              </div>
              <div className="wc-info"><span>Customer Code</span><strong className="wc-code">{show(invoice ? invoice.customerCode : selectedCustomer?.code)}</strong></div>
              <div className="wc-info wc-info-wide">
                <span>Customer Name</span>
                <strong>{show(invoice ? displayCustomerName(invoice.customerName) : selectedCustomer?.name)}</strong>
              </div>
              <div className="wc-info"><span>Telephone Number</span><strong>{show(invoice ? invoice.customerTelephone : selectedCustomer?.telephone)}</strong></div>
              <div className="wc-info wc-info-input">
                <label htmlFor="wc-vehicle-info">Vehicle Number</label>
                <input
                  id="wc-vehicle-info"
                  className="wc-input"
                  placeholder={invoice ? 'e.g. WP CAB-1234' : '—'}
                  value={claim.vehicleNumber}
                  disabled={!canEdit || (!invoice && !isSaved)}
                  onChange={(e) => setClaim((c) => ({ ...c, vehicleNumber: e.target.value.toUpperCase() }))}
                />
                {vehicleNote && <small>{vehicleNote}</small>}
              </div>
            </div>
          </section>

          {/* 3. Original Invoice Details and Customer Outstanding Balance */}
          <section className="wc-card wc-sec">
            <div className="wc-card-title">
              <span><span className="wc-sec-no">3</span>Original Invoice Details</span>
              {bill && (
                <button type="button" className="wc-title-link" onClick={() => setShowBillModal(true)}>
                  Payments &amp; Returns ({bill.settlements.length + bill.returns.length})
                </button>
              )}
            </div>
            <div className="wc-orig">
              <div className="wc-balance wc-orig-bill">
                <div className="wc-balance-row"><span>Invoice Number</span><strong className="wc-code">{show(invoice?.invoiceNumber)}</strong></div>
                <div className="wc-balance-row"><span>Invoice Issue Date</span><strong>{invoice ? fmtDate(invoice.date) || '—' : '—'}</strong></div>
                <div className="wc-balance-row"><span>Original Invoice Amount</span><strong>{bill ? fmtMoney(bill.invoiceTotal) : '—'}</strong></div>
                <div
                  className="wc-balance-row"
                  title={bill ? `Paid at sale: ${fmtMoney(bill.paidAtSale)}  ·  Settlements: ${fmtMoney(bill.settlementPayments)}` : ''}
                >
                  <span>Total Paid Amount</span>
                  <strong>{bill ? `− ${fmtMoney(bill.totalPaid)}` : '—'}</strong>
                </div>
                <div className="wc-balance-row">
                  <span>Previous Returns / Adjustments</span>
                  <strong>{bill ? `− ${fmtMoney(bill.totalReturns)}` : '—'}</strong>
                </div>
                <div className={`wc-balance-row wc-balance-sub ${!bill ? '' : bill.outstanding > 0.005 ? 'due' : 'clear'}`}>
                  <span>
                    This Invoice Outstanding
                    {bill && (
                      <span className={`wc-pay-chip wc-pay-${bill.paymentStatus.toLowerCase().replace(/\s+/g, '-')}`}>{bill.paymentStatus}</span>
                    )}
                  </span>
                  <strong>{bill ? fmtMoney(bill.outstanding) : '—'}</strong>
                </div>
                {bill && !bill.reconciles && (
                  <div
                    className="wc-balance-warn"
                    title="The due amount saved on the invoice does not agree with its payment and return records. Nothing has been changed."
                  >
                    &#9888; Saved invoice due: Rs. {fmtMoney(bill.recordedDue)} (does not match)
                  </div>
                )}
              </div>
              <div
                className={`wc-cust-out ${custOutstanding === null ? '' : custOutstanding > 0.005 ? 'due' : 'clear'}`}
                title={
                  sm
                    ? `${sm.invoiceCount} invoice(s): value ${fmtMoney(sm.totalInvoiceValue)} − paid ${fmtMoney(sm.totalPaid)} − returns ${fmtMoney(sm.totalReturns)}`
                    : ''
                }
              >
                <span>Current Customer Outstanding Balance</span>
                <strong>
                  {custOutstanding !== null ? `Rs. ${fmtMoney(custOutstanding)}` : loadingCustomer ? '…' : '—'}
                </strong>
                <small>
                  {selectedCustomer
                    ? `All invoices of ${selectedCustomer.code} · customer credit only, not the warranty company balance`
                    : 'Customer credit only, not the warranty company balance'}
                </small>
                {sm && !sm.reconciles && (
                  <small className="wc-cust-out-warn">&#9888; Saved customer balance: Rs. {fmtMoney(sm.savedBalance)} (does not match)</small>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* 4. Warranty Claim Details */}
        <section className="wc-card wc-sec">
          <div className="wc-card-title">
            <span><span className="wc-sec-no">4</span>Warranty Claim Details</span>
          </div>
          <div className="wc-claim-fields">
            <div className="wc-field">
              <label className="wc-label">Claim Number</label>
              <input className="wc-input wc-input-strong wc-readonly wc-claimno" value={claim.claimNumber} readOnly tabIndex={-1} />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-date">Claim Date</label>
              <input
                id="wc-date"
                type="date"
                className="wc-input"
                value={claim.date}
                disabled={!canEdit}
                onChange={(e) => setClaim((c) => ({ ...c, date: e.target.value }))}
              />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-company">Warranty Company Name</label>
              <input
                id="wc-company"
                className="wc-input"
                list="wc-company-list"
                placeholder="Select or type"
                value={claim.warrantyCompany}
                disabled={!canEdit}
                onChange={(e) => setClaim((c) => ({ ...c, warrantyCompany: e.target.value }))}
              />
              <datalist id="wc-company-list">
                {companies.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-vehicle">Vehicle Number</label>
              <input
                id="wc-vehicle"
                className="wc-input"
                placeholder="e.g. WP CAB-1234"
                value={claim.vehicleNumber}
                disabled={!canEdit}
                onChange={(e) => setClaim((c) => ({ ...c, vehicleNumber: e.target.value.toUpperCase() }))}
              />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-remarks">Remarks</label>
              <input
                id="wc-remarks"
                className="wc-input"
                placeholder="Optional"
                value={claim.remarks}
                disabled={!canEdit}
                onChange={(e) => setClaim((c) => ({ ...c, remarks: e.target.value }))}
              />
            </div>
          </div>
        </section>

        {/* 5. Original Bill Items and Claim Entry */}
        <section className="wc-card wc-card-grow wc-sec">
          <div className="wc-card-title">
            <span>
              <span className="wc-sec-no">5</span>Original Bill Items {invoice ? `— Invoice ${invoice.invoiceNumber}` : ''}
            </span>
            <span className="wc-card-title-sub">Tick the item(s) being claimed, then enter claim qty and amount</span>
          </div>
          <div className="wc-table-scroll">
            <table className="wc-table wc-items-table">
              <colgroup>
                <col style={{ width: 34 }} />
                <col style={{ width: 125 }} />
                <col />
                <col style={{ width: 82 }} />
                <col style={{ width: 98 }} />
                <col style={{ width: 86 }} />
                <col style={{ width: 104 }} />
                <col style={{ width: 86 }} />
                <col style={{ width: 108 }} />
                <col style={{ width: 150 }} />
              </colgroup>
              <thead>
                <tr>
                  <th className="c" title="Claim this item" />
                  <th>Item Code</th>
                  <th>Description</th>
                  <th className="r">Original Qty</th>
                  <th className="r">Selling Price</th>
                  <th className="r">Discount</th>
                  <th className="r">Total</th>
                  <th className="r">Claim Qty</th>
                  <th className="r">Claim Amount</th>
                  <th>Remarks</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => {
                  const err = rowError(r);
                  const disabledRow = !canEdit || (!r.selected && !(r.claimableQty > 0));
                  const partly = Math.abs((r.claimableQty || 0) - (r.invoiceQty || 0)) > 0.005;
                  return (
                    <tr key={r.invoiceLineId || idx} className={`${r.selected ? 'wc-row-selected' : ''} ${disabledRow && !r.selected ? 'wc-row-muted' : ''}`}>
                      <td className="c">
                        <input
                          type="checkbox"
                          checked={r.selected}
                          disabled={disabledRow}
                          aria-label={`Claim ${r.itemCode}`}
                          title={!(r.claimableQty > 0) && !r.selected ? 'Nothing left to claim on this line' : ''}
                          onChange={(e) => updateRow(idx, { selected: e.target.checked })}
                        />
                      </td>
                      <td className="wc-code">{r.itemCode}</td>
                      <td className="wc-ellipsis" title={r.description}>{r.description}</td>
                      <td
                        className="r"
                        title={
                          partly
                            ? `Claimable: ${fmtQty(r.claimableQty)}` +
                              (r.returnedQty ? ` · returned ${fmtQty(r.returnedQty)}` : '') +
                              (r.alreadyClaimedQty ? ` · already claimed ${fmtQty(r.alreadyClaimedQty)}` : '')
                            : ''
                        }
                      >
                        {fmtQty(r.invoiceQty)}
                        {partly && <span className="wc-claimable">max {fmtQty(r.claimableQty)}</span>}
                      </td>
                      <td className="r">{fmtMoney(r.sellingPrice)}</td>
                      <td className="r">{fmtMoney(r.discount)}</td>
                      <td className="r wc-strong">{fmtMoney(r.lineValue)}</td>
                      <td className="r">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          aria-label={`Claim quantity ${r.itemCode}`}
                          className={`wc-cell-input ${err && err !== 'Enter amount' ? 'invalid' : ''}`}
                          value={r.claimQty}
                          disabled={!r.selected || !canEdit}
                          onChange={(e) => updateRow(idx, { claimQty: e.target.value })}
                        />
                      </td>
                      <td className="r">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          aria-label={`Claim amount ${r.itemCode}`}
                          className={`wc-cell-input ${err === 'Enter amount' ? 'invalid' : ''}`}
                          value={r.claimAmount}
                          disabled={!r.selected || !canEdit}
                          onChange={(e) => updateRow(idx, { claimAmount: e.target.value, amountTouched: true })}
                        />
                      </td>
                      <td>
                        <input
                          className="wc-cell-input wc-cell-text"
                          aria-label={`Remarks ${r.itemCode}`}
                          value={r.remarks || ''}
                          disabled={!r.selected || !canEdit}
                          placeholder={err || ''}
                          onChange={(e) => updateRow(idx, { remarks: e.target.value })}
                        />
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && (
                  <tr className="wc-empty-row">
                    <td colSpan={10}>
                      {loadingInvoice
                        ? 'Loading the original bill items…'
                        : selectedCustomer
                          ? 'Select an invoice number above to load the original bill items.'
                          : 'Select a warranty customer, then one of their invoices.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {formErrors.length > 0 && <div className="wc-items-errors">&#9888; {formErrors.join(' · ')}</div>}
        </section>

        {/* Bottom: totals + actions */}
        <section className="wc-card wc-actions-card wc-claim-actions">
          <div className="wc-actions-left">
            <button type="button" className="wc-btn" onClick={() => resetForm()}>
              New
            </button>
            {!isSaved && (
              <>
                <button type="button" className="wc-btn" disabled={saving} onClick={() => handleSave('Draft')}>
                  Save as Draft
                </button>
                <button type="button" className="wc-btn wc-btn-primary" disabled={saving} onClick={() => handleSave('Submitted')}>
                  Save &amp; Submit
                </button>
              </>
            )}
            {isSaved && canEdit && (
              <button type="button" className="wc-btn wc-btn-primary" disabled={saving} onClick={() => handleSave(claim.status)}>
                Update Claim
              </button>
            )}
          </div>
          <div className="wc-claim-totals">
            <span>Selected Items <strong>{selectedRows.length}</strong></span>
            <span>Total Claim Qty <strong>{fmtQty(formQty)}</strong></span>
            <span className="wc-claim-total-amt">Total Claim Amount <strong>Rs. {fmtMoney(formTotal)}</strong></span>
          </div>
          {isSaved && (
            <div className="wc-actions-right">
              <span className="wc-actions-label">Status:</span>
              {claim.status === 'Draft' && (
                <button type="button" className="wc-btn" disabled={saving} onClick={() => openStatusDialog('Submitted')}>
                  Submit
                </button>
              )}
              {['Draft', 'Submitted', 'Rejected'].includes(claim.status) && (
                <button type="button" className="wc-btn" disabled={saving} onClick={() => openStatusDialog('Pending')}>
                  {claim.status === 'Rejected' ? 'Re-open (Pending)' : 'Mark Pending'}
                </button>
              )}
              {['Draft', 'Submitted', 'Pending', 'Approved', 'Partially Paid'].includes(claim.status) && (
                <button type="button" className="wc-btn wc-btn-green" disabled={saving} onClick={() => openStatusDialog('Approved')}>
                  {['Approved', 'Partially Paid'].includes(claim.status) ? 'Change Approved Amount' : 'Approve'}
                </button>
              )}
              {['Draft', 'Submitted', 'Pending'].includes(claim.status) ||
              (claim.status === 'Approved' && !(claim.amountReceived > 0)) ? (
                <button type="button" className="wc-btn wc-btn-red" disabled={saving} onClick={() => openStatusDialog('Rejected')}>
                  Reject
                </button>
              ) : null}
              {PAYABLE.includes(claim.status) && (
                <button type="button" className="wc-btn wc-btn-primary" onClick={() => openPaymentFor(claim)}>
                  Receive Payment
                </button>
              )}
              <button type="button" className="wc-btn" onClick={() => openHistoryModal(claim)}>
                Payment History
              </button>
            </div>
          )}
        </section>

        {isSaved && (
          <section className="wc-summary-strip">
            <div className="wc-summary-box">
              <span>Claim Amount</span>
              <strong>Rs. {fmtMoney(claim.totalClaimAmount)}</strong>
            </div>
            <div className="wc-summary-box">
              <span>Approved Amount</span>
              <strong>{['Approved', 'Partially Paid', 'Fully Paid'].includes(claim.status) ? `Rs. ${fmtMoney(claim.approvedAmount)}` : '—'}</strong>
            </div>
            <div className="wc-summary-box">
              <span>Amount Received</span>
              <strong>Rs. {fmtMoney(claim.amountReceived)}</strong>
            </div>
            <div className="wc-summary-box wc-summary-outstanding">
              <span>Warranty Company Outstanding</span>
              <strong>Rs. {fmtMoney(claim.outstandingBalance)}</strong>
            </div>
            {claim.status === 'Rejected' && claim.rejectedReason && (
              <div className="wc-summary-box wc-summary-rejected">
                <span>Rejected Reason</span>
                <strong>{claim.rejectedReason}</strong>
              </div>
            )}
          </section>
        )}
      </div>
    );
  };

  // ---- Warranty Remaining Balance: by customer ----
  const renderBalanceViewSwitch = () => (
    <div className="wc-bal-view" role="tablist" aria-label="Balance view">
      <span className="wc-bal-view-label">View</span>
      {[
        ['customers', 'By Warranty Customer'],
        ['claims', 'By Claim'],
      ].map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={balanceView === id}
          className={`wc-bal-view-btn ${balanceView === id ? 'active' : ''}`}
          onClick={() => {
            if (balanceView === id) return;
            setBalanceView(id);
            loadBalance(balanceFilters, id);
          }}
        >
          {label}
        </button>
      ))}
      <span className="wc-bal-view-note">Warranty company receivables only · separate from customer credit</span>
    </div>
  );

  const renderCustomerBalanceView = () => {
    const s = custSummary || {};
    const companyNames = [...new Set([...companies, ...(summary?.byCompany || []).map((g) => g.company)])]
      .filter((n) => n && n !== '(none)')
      .sort((a, b) => a.localeCompare(b));
    const setScope = (v) => {
      setCustScope(v);
      loadCustomerBalances(balanceFilters, v);
    };
    const shown = {
      claims: custBalances.reduce((t, r) => t + r.totalClaims, 0),
      approved: round2(custBalances.reduce((t, r) => t + r.totalApprovedAmount, 0)),
      received: round2(custBalances.reduce((t, r) => t + r.totalReceived, 0)),
      remaining: round2(custBalances.reduce((t, r) => t + r.remainingBalance, 0)),
    };
    const scopeText = { all: 'all warranty customers', outstanding: 'customers with an outstanding balance', paid: 'fully paid customers' }[custScope];
    return (
      <div className="wc-tab-body">
        {renderBalanceViewSwitch()}
        <section className="wc-card">
          <div
            className="wc-filter-row wc-cbal-filters"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
                e.preventDefault();
                loadCustomerBalances();
              }
            }}
          >
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-cbal-scope">Show</label>
              <select id="wc-cbal-scope" className="wc-input" value={custScope} onChange={(e) => setScope(e.target.value)}>
                <option value="outstanding">Outstanding Customers</option>
                <option value="paid">Fully Paid Customers</option>
                <option value="all">All Warranty Customers</option>
              </select>
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-cbal-company">Warranty Company</label>
              <select
                id="wc-cbal-company"
                className="wc-input"
                value={balanceFilters.company}
                onChange={(e) => {
                  const next = { ...balanceFilters, company: e.target.value };
                  setBalanceFilters(next);
                  loadCustomerBalances(next);
                }}
              >
                <option value="">All companies</option>
                {companyNames.map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-cbal-customer">Customer Name / Code</label>
              <input
                id="wc-cbal-customer"
                className="wc-input"
                placeholder="Name or code"
                value={balanceFilters.customer}
                onChange={(e) => setBalanceFilters((f) => ({ ...f, customer: e.target.value }))}
              />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-cbal-from">Claim Date From</label>
              <input
                id="wc-cbal-from"
                type="date"
                className="wc-input"
                value={balanceFilters.from}
                onChange={(e) => setBalanceFilters((f) => ({ ...f, from: e.target.value }))}
              />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-cbal-to">To</label>
              <input
                id="wc-cbal-to"
                type="date"
                className="wc-input"
                value={balanceFilters.to}
                onChange={(e) => setBalanceFilters((f) => ({ ...f, to: e.target.value }))}
              />
            </div>
            <div className="wc-field wc-field-btn wc-filter-buttons">
              <button type="button" className="wc-btn wc-btn-primary" onClick={() => loadCustomerBalances()}>Search</button>
              <button
                type="button"
                className="wc-btn"
                onClick={() => {
                  setBalanceFilters(emptyBalanceFilters);
                  setCustScope('outstanding');
                  loadCustomerBalances(emptyBalanceFilters, 'outstanding');
                }}
              >
                Clear
              </button>
            </div>
          </div>
        </section>

        <section className="wc-bal-summary" aria-label="Warranty Remaining Balance by customer">
          <div className="wc-bal-summary-head">
            <span className="wc-bal-summary-title">Warranty Remaining Balance</span>
            <span className="wc-bal-summary-scope">
              {balanceFilters.company || 'All warranty companies'}
              {custSummary && (
                <>
                  {' '}· {s.totalCustomers} warranty customer{s.totalCustomers === 1 ? '' : 's'} with claims ({s.approvedClaims} approved
                  {s.pendingClaims ? `, ${s.pendingClaims} pending` : ''}
                  {s.rejectedClaims ? `, ${s.rejectedClaims} rejected` : ''} claims)
                </>
              )}
            </span>
            <span className="wc-bal-summary-note">Approved claims only · pending and rejected claims not counted</span>
          </div>
          <div className="wc-bal-kpis wc-cbal-kpis">
            <div className="wc-bal-kpi wc-cbal-kpi-count">
              <span>Total Warranty Customers</span>
              <strong>{custSummary ? s.totalCustomers : '—'}</strong>
              <small>{custSummary ? `unique customers with claims · ${s.fullyPaidCustomers} fully paid` : ''}</small>
            </div>
            <div className={`wc-bal-kpi wc-cbal-kpi-count ${s.customersWithOutstanding ? 'wc-cbal-kpi-due' : ''}`}>
              <span>Customers with Outstanding Claims</span>
              <strong>{custSummary ? s.customersWithOutstanding : '—'}</strong>
              <small>
                {custSummary ? `${s.outstandingClaims} approved claim${s.outstandingClaims === 1 ? '' : 's'} with a balance` : ''}
              </small>
            </div>
            <div className="wc-bal-kpi">
              <span>Total Approved Warranty Claims</span>
              <strong>Rs. {fmtMoney(s.totalApprovedAmount)}</strong>
              <small>{custSummary ? `${s.approvedClaims} approved claim${s.approvedClaims === 1 ? '' : 's'}` : ''}</small>
            </div>
            <div className="wc-bal-kpi wc-bal-kpi-realized">
              <span>Total Payments Received</span>
              <strong>Rs. {fmtMoney(s.totalReceived)}</strong>
              <small className={s.pendingRealization > 0.005 ? 'wc-bal-warn' : ''}>
                {s.pendingRealization > 0.005
                  ? `Realized Rs. ${fmtMoney(s.totalRealized)} · Rs. ${fmtMoney(s.pendingRealization)} not yet cleared`
                  : `Realized Rs. ${fmtMoney(s.totalRealized)}`}
              </small>
            </div>
            <div className={`wc-bal-kpi ${s.totalRemaining > 0.005 ? 'wc-bal-kpi-due' : 'wc-bal-kpi-clear'}`}>
              <span>Total Remaining Warranty Balance</span>
              <strong>Rs. {fmtMoney(s.totalRemaining)}</strong>
              <small>{s.totalRemaining > 0.005 ? 'Approved − received' : 'Nothing owed by the warranty companies'}</small>
            </div>
          </div>
        </section>

        <section className="wc-card wc-card-grow">
          <div className="wc-card-title">
            <span>Warranty Customer Balance</span>
            <span className="wc-card-title-sub">
              {loadingCustBalances ? 'Loading…' : `${custBalances.length} ${scopeText}`}
            </span>
          </div>
          <div className="wc-table-scroll">
            <table className="wc-table wc-bal-table wc-cbal-table">
              <thead>
                <tr>
                  <th>Customer Code</th>
                  <th>Customer Name</th>
                  <th>Telephone</th>
                  <th>Warranty Company</th>
                  <th className="r">Claims</th>
                  <th className="r">Approved Claim Amount</th>
                  <th className="r">Amount Received</th>
                  <th className="r">Remaining Balance</th>
                  <th>Status</th>
                  <th className="c">View Details</th>
                </tr>
              </thead>
              <tbody>
                {custBalances.map((r) => {
                  const due = r.remainingBalance > 0.005;
                  return (
                    <tr key={r.customerCode || r.customerName} className={r.approvedClaims === 0 ? 'wc-bal-row-muted' : ''}>
                      <td className="wc-code">{r.customerCode || '—'}</td>
                      <td className="wc-ellipsis" title={r.customerName}>{r.customerName}</td>
                      <td>{r.telephone || '—'}</td>
                      <td className="wc-ellipsis" title={r.warrantyCompany}>{r.warrantyCompany || '—'}</td>
                      <td
                        className="r"
                        title={`${r.approvedClaims} approved, ${r.outstandingClaims} outstanding, ${r.pendingClaims} pending, ${r.rejectedClaims} rejected`}
                      >
                        {r.totalClaims}
                        {r.approvedClaims !== r.totalClaims && <span className="wc-bal-sub">{r.approvedClaims} approved</span>}
                      </td>
                      <td className="r">{r.approvedClaims ? fmtMoney(r.totalApprovedAmount) : '—'}</td>
                      <td className="r">
                        {r.approvedClaims ? fmtMoney(r.totalReceived) : '—'}
                        {r.pendingRealization > 0.005 && (
                          <span className="wc-bal-sub wc-bal-uncleared">{fmtMoney(r.pendingRealization)} not cleared</span>
                        )}
                      </td>
                      <td className={`r wc-strong ${r.approvedClaims === 0 ? '' : due ? 'wc-bal-due' : 'wc-bal-paid'}`}>
                        {r.approvedClaims ? fmtMoney(r.remainingBalance) : 'Not counted'}
                      </td>
                      <td>
                        <span
                          className={`wc-bal-status ${r.approvedClaims === 0 ? 'wc-bal-status-na' : due ? 'wc-bal-status-due' : 'wc-bal-status-paid'}`}
                          title={r.lastClaimDate ? `Last claim ${fmtDate(r.lastClaimDate)}` : ''}
                        >
                          {r.approvedClaims === 0 ? 'Not approved' : due ? 'Outstanding' : 'Fully Paid'}
                        </span>
                      </td>
                      <td className="c">
                        <button type="button" className="wc-link-btn" onClick={() => openCustomerDetail(r)}>
                          View
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {!loadingCustBalances && custBalances.length === 0 && (
                  <tr className="wc-empty-row">
                    <td colSpan={10}>
                      {custScope === 'outstanding'
                        ? 'No warranty customer has an outstanding approved claim for this filter.'
                        : custScope === 'paid'
                          ? 'No fully paid warranty customer for this filter.'
                          : 'No warranty claims for this filter.'}
                    </td>
                  </tr>
                )}
              </tbody>
              {custBalances.length > 0 && (
                <tfoot>
                  <tr>
                    <td colSpan={4}>
                      TOTAL ({custBalances.length} customer{custBalances.length === 1 ? '' : 's'})
                    </td>
                    <td className="r">{shown.claims}</td>
                    <td className="r">{fmtMoney(shown.approved)}</td>
                    <td className="r">{fmtMoney(shown.received)}</td>
                    <td className={`r ${shown.remaining > 0.005 ? 'wc-bal-due' : 'wc-bal-paid'}`}>{fmtMoney(shown.remaining)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>
      </div>
    );
  };

  const renderCustomerDetailModal = () => {
    if (!custDetail) return null;
    const r = custDetail.customer;
    const list = custDetail.claims || [];
    const approved = list.filter((c) => ['Approved', 'Partially Paid', 'Fully Paid'].includes(c.status));
    const invoiceNos = [...new Set(list.map((c) => c.invoiceNumber).filter(Boolean))];
    const tot = {
      approved: round2(approved.reduce((t, c) => t + (c.approvedAmount || 0), 0)),
      received: round2(approved.reduce((t, c) => t + (c.amountReceived || 0), 0)),
      remaining: round2(approved.reduce((t, c) => t + (c.outstandingBalance || 0), 0)),
    };
    return (
      <div className="wc-modal-backdrop" onClick={() => setCustDetail(null)}>
        <div
          className="wc-dialog wc-dialog-wide wc-cdetail"
          role="dialog"
          aria-label={`Warranty claims of ${r.customerName}`}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setCustDetail(null);
          }}
        >
          <div className="wc-dialog-title">
            <span>Warranty Claims — {r.customerCode ? `${r.customerCode} - ` : ''}{r.customerName}</span>
            <button type="button" aria-label="Close" onClick={() => setCustDetail(null)}>&#x2715;</button>
          </div>
          <div className="wc-dialog-body">
            <div className="wc-cdetail-head">
              <span><em>Customer Code</em>{r.customerCode || '—'}</span>
              <span><em>Telephone</em>{r.telephone || '—'}</span>
              <span><em>Warranty Company</em>{r.warrantyCompany || '—'}</span>
              <span className="wc-cdetail-invoices" title={invoiceNos.join(', ')}>
                <em>Related Invoices</em>{invoiceNos.length ? invoiceNos.join(', ') : '—'}
              </span>
              <span><em>Approved</em>Rs. {fmtMoney(tot.approved)}</span>
              <span><em>Payments Received</em>Rs. {fmtMoney(tot.received)}</span>
              <span className={tot.remaining > 0.005 ? 'wc-bal-due' : 'wc-bal-paid'}>
                <em>Remaining Warranty Balance</em>Rs. {fmtMoney(tot.remaining)}
              </span>
            </div>
            <div className="wc-modal-table">
              <table className="wc-table wc-bal-table">
                <thead>
                  <tr>
                    <th>Claim No.</th>
                    <th>Original Invoice No.</th>
                    <th>Claim Date</th>
                    <th>Warranty Company</th>
                    <th className="r">Approved Claim Amount</th>
                    <th className="r">Amount Received</th>
                    <th className="r">Remaining Balance</th>
                    <th>Claim Status</th>
                    <th className="c">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((c) => {
                    const counted = ['Approved', 'Partially Paid', 'Fully Paid'].includes(c.status);
                    const uncleared = round2((c.amountReceived || 0) - (c.amountRealized || 0));
                    return (
                      <tr key={c._id} className={counted ? '' : 'wc-bal-row-muted'}>
                        <td className="wc-code">{c.claimNumber}</td>
                        <td className="wc-code">{c.invoiceNumber}</td>
                        <td>{fmtDate(c.date)}</td>
                        <td className="wc-ellipsis" title={c.warrantyCompany}>{c.warrantyCompany}</td>
                        <td className="r">{counted ? fmtMoney(c.approvedAmount) : '—'}</td>
                        <td className="r">
                          {counted ? fmtMoney(c.amountReceived) : '—'}
                          {counted && uncleared > 0.005 && (
                            <span className="wc-bal-sub wc-bal-uncleared">{fmtMoney(uncleared)} not cleared</span>
                          )}
                        </td>
                        <td className={`r wc-strong ${!counted ? '' : c.outstandingBalance > 0.005 ? 'wc-bal-due' : 'wc-bal-paid'}`}>
                          {counted ? fmtMoney(c.outstandingBalance) : 'Not counted'}
                        </td>
                        <td><span className={statusClass(c.status)}>{c.status}</span></td>
                        <td className="c wc-bal-actions">
                          <button
                            type="button"
                            className="wc-link-btn"
                            onClick={() => {
                              setCustDetail(null);
                              openClaim(c.claimNumber);
                            }}
                          >
                            Open
                          </button>
                          {PAYABLE.includes(c.status) && (
                            <button
                              type="button"
                              className="wc-link-btn"
                              onClick={() => {
                                setCustDetail(null);
                                openPaymentFor(c);
                              }}
                            >
                              Receive
                            </button>
                          )}
                          {counted && (
                            <button type="button" className="wc-link-btn" onClick={() => openHistoryModal(c)}>
                              Payments
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {custDetail.loading && (
                    <tr className="wc-empty-row"><td colSpan={9}>Loading…</td></tr>
                  )}
                  {!custDetail.loading && list.length === 0 && (
                    <tr className="wc-empty-row"><td colSpan={9}>No warranty claims for this customer in the current filter.</td></tr>
                  )}
                </tbody>
                {approved.length > 0 && (
                  <tfoot>
                    <tr>
                      <td colSpan={4}>TOTAL ({approved.length} approved of {list.length})</td>
                      <td className="r">{fmtMoney(tot.approved)}</td>
                      <td className="r">{fmtMoney(tot.received)}</td>
                      <td className={`r ${tot.remaining > 0.005 ? 'wc-bal-due' : 'wc-bal-paid'}`}>{fmtMoney(tot.remaining)}</td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <div className="wc-cdetail-note">
              Remaining Warranty Balance = approved claims − cheques received (returned cheques not counted). Pending and rejected
              claims are listed but not counted. This is money owed by the warranty company, not the customer.
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderBalanceTab = () => {
    if (balanceView === 'customers') return renderCustomerBalanceView();
    const s = summary || {};
    const companyRows = (balanceFilters.company && balanceCompanies) || s.byCompany || [];
    const companyNames = [...new Set([...companies, ...companyRows.map((g) => g.company)])]
      .filter((n) => n && n !== '(none)')
      .sort((a, b) => a.localeCompare(b));
    const applyCompany = (name) => {
      const next = { ...balanceFilters, company: name };
      setBalanceFilters(next);
      loadBalance(next);
    };
    const scopeLabel = { approved: 'approved', outstanding: 'outstanding', settled: 'fully paid', all: '' }[balanceScope];
    return (
      <div className="wc-tab-body">
        {renderBalanceViewSwitch()}
        {/* Filters */}
        <section className="wc-card">
          <div
            className="wc-filter-row wc-bal-filters"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
                e.preventDefault();
                loadBalance();
              }
            }}
          >
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-bal-company">Warranty Company</label>
              <select
                id="wc-bal-company"
                className="wc-input"
                value={balanceFilters.company}
                onChange={(e) => applyCompany(e.target.value)}
              >
                <option value="">All companies</option>
                {companyNames.map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-bal-customer">Customer</label>
              <input
                id="wc-bal-customer"
                className="wc-input"
                placeholder="Name or code"
                value={balanceFilters.customer}
                onChange={(e) => setBalanceFilters((f) => ({ ...f, customer: e.target.value }))}
              />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-bal-claim">Claim No.</label>
              <input
                id="wc-bal-claim"
                className="wc-input"
                placeholder="WC-…"
                value={balanceFilters.claimNumber}
                onChange={(e) => setBalanceFilters((f) => ({ ...f, claimNumber: e.target.value }))}
              />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-bal-from">Claim Date From</label>
              <input
                id="wc-bal-from"
                type="date"
                className="wc-input"
                value={balanceFilters.from}
                onChange={(e) => setBalanceFilters((f) => ({ ...f, from: e.target.value }))}
              />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-bal-to">To</label>
              <input
                id="wc-bal-to"
                type="date"
                className="wc-input"
                value={balanceFilters.to}
                onChange={(e) => setBalanceFilters((f) => ({ ...f, to: e.target.value }))}
              />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-bal-scope">Show</label>
              <select id="wc-bal-scope" className="wc-input" value={balanceScope} onChange={(e) => setBalanceScope(e.target.value)}>
                <option value="approved">Approved claims</option>
                <option value="outstanding">Outstanding only</option>
                <option value="settled">Fully paid only</option>
                <option value="all">All claims (incl. pending / rejected)</option>
              </select>
            </div>
            <div className="wc-field wc-field-btn wc-filter-buttons">
              <button type="button" className="wc-btn wc-btn-primary" onClick={() => loadBalance()}>Search</button>
              <button
                type="button"
                className="wc-btn"
                onClick={() => {
                  setBalanceFilters(emptyBalanceFilters);
                  setBalanceScope('approved');
                  loadBalance(emptyBalanceFilters);
                }}
              >
                Clear
              </button>
            </div>
          </div>
        </section>

        {/* Warranty Remaining Balance summary */}
        <section className="wc-bal-summary" aria-label="Warranty Remaining Balance">
          <div className="wc-bal-summary-head">
            <span className="wc-bal-summary-title">Warranty Remaining Balance</span>
            <span className="wc-bal-summary-scope">
              {balanceFilters.company ? balanceFilters.company : 'All warranty companies'}
              {s.totalClaims !== undefined && (
                <>
                  {' '}· {s.totalClaims} claim{s.totalClaims === 1 ? '' : 's'} ({s.approvedClaims || 0} approved
                  {s.pendingClaims ? `, ${s.pendingClaims} pending` : ''}
                  {s.rejectedClaims ? `, ${s.rejectedClaims} rejected` : ''})
                </>
              )}
            </span>
            <span className="wc-bal-summary-note">Approved claims only · separate from customer credit</span>
          </div>
          <div className="wc-bal-kpis">
            <div className="wc-bal-kpi">
              <span>Total Approved Warranty Claims</span>
              <strong>Rs. {fmtMoney(s.totalApprovedAmount)}</strong>
              <small>{s.approvedClaims || 0} approved claim{s.approvedClaims === 1 ? '' : 's'}</small>
            </div>
            <div className="wc-bal-kpi">
              <span>Total Cheque Payments Received</span>
              <strong>Rs. {fmtMoney(s.approvedReceived ?? s.totalReceived)}</strong>
              <small>Cheques not returned (cleared + not yet cleared)</small>
            </div>
            <div className="wc-bal-kpi wc-bal-kpi-realized">
              <span>Total Realized Payments</span>
              <strong>Rs. {fmtMoney(s.approvedRealized ?? s.totalRealized)}</strong>
              <small className={s.pendingRealization > 0.005 ? 'wc-bal-warn' : ''}>
                {s.pendingRealization > 0.005
                  ? `Rs. ${fmtMoney(s.pendingRealization)} in cheques not yet cleared`
                  : 'All received cheques are cleared'}
              </small>
            </div>
            <div className={`wc-bal-kpi ${s.totalOutstanding > 0.005 ? 'wc-bal-kpi-due' : 'wc-bal-kpi-clear'}`}>
              <span>Total Outstanding Warranty Balance</span>
              <strong>Rs. {fmtMoney(s.totalOutstanding)}</strong>
              <small>
                {s.totalOutstanding > 0.005
                  ? `${s.outstandingClaims || 0} claim${s.outstandingClaims === 1 ? '' : 's'} · Rs. ${fmtMoney(s.unrealizedBalance)} if only cleared cheques count`
                  : 'Nothing owed by the warranty companies'}
              </small>
            </div>
          </div>
        </section>

        <div className="wc-bal-main">
          {/* Claims table */}
          <section className="wc-card wc-card-grow">
            <div className="wc-card-title">
              <span>Warranty Claims{scopeLabel ? ` — ${scopeLabel}` : ''}</span>
              <span className="wc-card-title-sub">Remaining = Approved − Received</span>
            </div>
            <div className="wc-table-scroll">
              <table className="wc-table wc-bal-table">
                <thead>
                  <tr>
                    <th>Claim No.</th>
                    <th>Date</th>
                    <th>Customer Name</th>
                    <th>Invoice No.</th>
                    <th>Warranty Company</th>
                    <th className="r">Approved Amount</th>
                    <th className="r">Amount Received</th>
                    <th className="r">Remaining Balance</th>
                    <th>Claim Status</th>
                    <th className="c">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {balanceRows.map((c) => {
                    const counted = ['Approved', 'Partially Paid', 'Fully Paid'].includes(c.status);
                    const due = c.outstandingBalance || 0;
                    return (
                      <tr key={c._id} className={counted ? '' : 'wc-bal-row-muted'}>
                        <td className="wc-code">
                          <button type="button" className="wc-bal-claim-link" title={`Open claim ${c.claimNumber}`} onClick={() => openClaim(c._id)}>
                            {c.claimNumber}
                          </button>
                        </td>
                        <td>{fmtDate(c.date)}</td>
                        <td className="wc-ellipsis" title={`${c.customerCode || ''} ${displayCustomerName(c.customerName)}`}>
                          {displayCustomerName(c.customerName)}
                        </td>
                        <td>{c.invoiceNumber}</td>
                        <td className="wc-ellipsis" title={c.warrantyCompany}>{c.warrantyCompany}</td>
                        {counted ? (
                          <>
                            <td className="r">{fmtMoney(c.approvedAmount)}</td>
                            <td className="r">
                              {fmtMoney(c.amountReceived)}
                              {c.pendingRealization > 0.005 && (
                                <span className="wc-bal-uncleared" title="Cheques received but not yet realized">
                                  {fmtMoney(c.pendingRealization)} not cleared
                                </span>
                              )}
                            </td>
                            <td className={`r wc-strong ${due > 0.005 ? 'wc-bal-due' : 'wc-bal-paid'}`}>
                              {fmtMoney(due)}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="r wc-muted">—</td>
                            <td className="r wc-muted">—</td>
                            <td className="r wc-muted" title="Pending and rejected claims are not counted">Not counted</td>
                          </>
                        )}
                        <td><span className={statusClass(c.status)}>{c.status}</span></td>
                        <td className="c wc-actions-cell">
                          {PAYABLE.includes(c.status) && (
                            <button type="button" className="wc-link-btn" onClick={() => openPaymentFor(c)}>Receive</button>
                          )}
                          {counted && (
                            <button type="button" className="wc-link-btn" onClick={() => openHistoryModal(c)}>Payments</button>
                          )}
                          {!counted && (
                            <button type="button" className="wc-link-btn" onClick={() => openClaim(c._id)}>Open</button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!loadingList && balanceRows.length === 0 && (
                    <tr className="wc-empty-row">
                      <td colSpan={10}>
                        {balanceScope === 'outstanding'
                          ? 'No outstanding warranty balance for this selection.'
                          : 'No warranty claims for this selection.'}
                      </td>
                    </tr>
                  )}
                  {loadingList && (
                    <tr className="wc-empty-row">
                      <td colSpan={10}>Loading…</td>
                    </tr>
                  )}
                </tbody>
                {balanceRows.length > 0 && (
                  <tfoot>
                    <tr>
                      <td colSpan={5}>TOTAL ({balanceTotals.count} approved of {balanceRows.length} shown)</td>
                      <td className="r">{fmtMoney(balanceTotals.approved)}</td>
                      <td className="r">{fmtMoney(balanceTotals.received)}</td>
                      <td className={`r ${balanceTotals.outstanding > 0.005 ? 'wc-bal-due' : 'wc-bal-paid'}`}>
                        {fmtMoney(balanceTotals.outstanding)}
                      </td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </section>

          {/* By warranty company */}
          <section className="wc-card wc-bal-companies">
            <div className="wc-card-title">
              <span>By Warranty Company</span>
              {balanceFilters.company && (
                <button type="button" className="wc-title-link" onClick={() => applyCompany('')}>Show all</button>
              )}
            </div>
            <div className="wc-bal-company-list">
              {companyRows.length === 0 && <div className="wc-bal-company-empty">No claims for this selection.</div>}
              {companyRows.map((g) => (
                <button
                  type="button"
                  key={g.company}
                  className={`wc-bal-company ${balanceFilters.company.toLowerCase() === g.company.toLowerCase() ? 'active' : ''}`}
                  onClick={() => applyCompany(balanceFilters.company.toLowerCase() === g.company.toLowerCase() ? '' : g.company)}
                  title={`Show only ${g.company}`}
                >
                  <span className="wc-bal-company-name">
                    {g.company}
                    <em>
                      {g.totalClaims} claim{g.totalClaims === 1 ? '' : 's'} · {g.approvedClaims} approved
                    </em>
                  </span>
                  <span className="wc-bal-company-figs">
                    <span>Approved <b>{fmtMoney(g.totalApprovedAmount)}</b></span>
                    <span>Received <b>{fmtMoney(g.totalReceived)}</b></span>
                    <span>
                      Remaining{' '}
                      <b className={g.totalOutstanding > 0.005 ? 'wc-bal-due' : 'wc-bal-paid'}>{fmtMoney(g.totalOutstanding)}</b>
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    );
  };

  const renderPaymentsTable = (list, { compact = false } = {}) => (
    <table className="wc-table">
      <thead>
        <tr>
          <th>Payment No.</th>
          <th>Payment Date</th>
          <th>Cheque No.</th>
          <th>Cheque Date</th>
          <th>Cheque Ref.</th>
          <th>Bank</th>
          <th className="r">Amount</th>
          <th>Cheque Status</th>
          {!compact && <th>Remarks</th>}
          <th className="c">Actions</th>
        </tr>
      </thead>
      <tbody>
        {list.map((p) => (
          <tr key={p._id} className={p.realizationStatus === 'Returned' ? 'wc-row-returned' : ''}>
            <td className="wc-code">{p.paymentNumber}</td>
            <td>{fmtDate(p.paymentDate)}</td>
            <td>{p.chequeNo}</td>
            <td>{fmtDate(p.chequeDate)}</td>
            <td>{p.chequeReference || '—'}</td>
            <td>{p.bankName}</td>
            <td className="r wc-strong">{fmtMoney(p.amount)}</td>
            <td>
              <span className={`wc-cheque wc-cheque-${p.realizationStatus.toLowerCase()}`}>{p.realizationStatus}</span>
              {p.realizedDate && <span className="wc-muted"> {fmtDate(p.realizedDate)}</span>}
            </td>
            {!compact && <td className="wc-ellipsis" title={p.remarks}>{p.remarks}</td>}
            <td className="c wc-actions-cell">
              {p.realizationStatus === 'Pending' && (
                <>
                  <button type="button" className="wc-link-btn" onClick={() => changeRealization(p, 'Realized')}>Realized</button>
                  <button type="button" className="wc-link-btn wc-link-red" onClick={() => changeRealization(p, 'Returned')}>Returned</button>
                </>
              )}
              {p.realizationStatus === 'Realized' && (
                <>
                  <button type="button" className="wc-link-btn" onClick={() => changeRealization(p, 'Pending')}>Undo</button>
                  <button type="button" className="wc-link-btn wc-link-red" onClick={() => changeRealization(p, 'Returned')}>Returned</button>
                </>
              )}
              {p.realizationStatus === 'Returned' && (
                <button type="button" className="wc-link-btn" onClick={() => changeRealization(p, 'Pending')}>Undo</button>
              )}
            </td>
          </tr>
        ))}
        {list.length === 0 && (
          <tr className="wc-empty-row">
            <td colSpan={compact ? 9 : 10}>No cheque payments recorded yet.</td>
          </tr>
        )}
      </tbody>
    </table>
  );

  const renderPaymentTab = () => {
    const c = payClaim;
    const canPay = Boolean(c) && PAYABLE.includes(c.status) && c.outstandingBalance > 0.005;
    const after = c && payAmount > 0 ? round2(c.outstandingBalance - payAmount) : null;
    const due = c ? c.outstandingBalance > 0.005 : false;
    return (
      <div className="wc-tab-body wc-pay-body">
        {/* 1. Select Warranty Claim */}
        <section className="wc-card wc-sec">
          <div className="wc-card-title">
            <span><span className="wc-sec-no">1</span>Select Warranty Claim</span>
            {c && <span className={statusClass(c.status)}>{c.status}</span>}
          </div>
          <div className="wc-sel-row">
            <label className="wc-label" htmlFor="wc-pay-claim">Warranty Claim No.</label>
            <div className="wc-cust-box wc-pay-box" ref={payBoxRef}>
              <div className="wc-input-group">
                <input
                  id="wc-pay-claim"
                  ref={payInputRef}
                  className="wc-input wc-input-strong"
                  placeholder={
                    loadingList
                      ? 'Loading claims…'
                      : payClaimOptions.length
                        ? 'Search claim no., customer, invoice or company'
                        : 'No approved claim with a balance to receive'
                  }
                  value={payQuery}
                  autoComplete="off"
                  role="combobox"
                  aria-expanded={payListOpen}
                  aria-controls="wc-pay-claim-list"
                  onFocus={(e) => {
                    setPayFiltering(false);
                    setPayListOpen(true);
                    setPayHighlight(0);
                    e.target.select();
                  }}
                  onClick={() => {
                    if (!payListOpen) {
                      setPayFiltering(false);
                      setPayListOpen(true);
                    }
                  }}
                  onChange={(e) => {
                    setPayQuery(e.target.value);
                    setPayFiltering(true);
                    setPayListOpen(true);
                    setPayHighlight(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setPayListOpen(true);
                      setPayHighlight((h) => Math.min(h + 1, Math.max(0, payMatches.length - 1)));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setPayHighlight((h) => Math.max(0, h - 1));
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      if (payListOpen && payMatches[payHighlight]) selectPayClaim(payMatches[payHighlight]);
                    } else if (e.key === 'Escape') {
                      if (payListOpen) {
                        e.stopPropagation();
                        setPayListOpen(false);
                        if (c) setPayQuery(payClaimLabel(c));
                      }
                    } else if (e.key === 'Tab') {
                      setPayListOpen(false);
                    }
                  }}
                />
                <button
                  type="button"
                  className="wc-icon-btn"
                  title="Approved claims with a balance"
                  onClick={() => {
                    setPayFiltering(false);
                    setPayListOpen((o) => !o);
                    payInputRef.current?.focus();
                  }}
                >
                  &#9660;
                </button>
              </div>
              {payListOpen && (
                <div className="wc-cust-dropdown wc-pay-dropdown" id="wc-pay-claim-list" role="listbox">
                  {payMatches.length > 0 ? (
                    <table className="wc-table">
                      <thead>
                        <tr>
                          <th>Claim No.</th>
                          <th>Customer</th>
                          <th>Invoice No.</th>
                          <th>Warranty Company</th>
                          <th className="r">Approved</th>
                          <th className="r">Remaining</th>
                        </tr>
                      </thead>
                      <tbody>
                        {payMatches.map((m, idx) => (
                          <tr
                            key={m._id}
                            role="option"
                            aria-selected={idx === payHighlight}
                            className={`wc-click-row ${idx === payHighlight ? 'wc-row-active' : ''} ${c && c._id === m._id ? 'wc-row-current' : ''}`}
                            onMouseEnter={() => setPayHighlight(idx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              selectPayClaim(m);
                            }}
                          >
                            <td className="wc-code">{m.claimNumber}</td>
                            <td>{m.customerCode ? `${m.customerCode} - ` : ''}{displayCustomerName(m.customerName)}</td>
                            <td>{m.invoiceNumber}</td>
                            <td>{m.warrantyCompany}</td>
                            <td className="r">{fmtMoney(m.approvedAmount)}</td>
                            <td className="r wc-strong wc-bal-due">{fmtMoney(m.outstandingBalance)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="wc-cust-empty">
                      {payClaimOptions.length
                        ? 'No approved claim matches this search.'
                        : 'No approved warranty claim has a balance to receive. Approve a claim on the Warranty Claim tab first.'}
                    </div>
                  )}
                </div>
              )}
            </div>
            <span className="wc-sel-hint">
              {payClaimOptions.length} approved claim{payClaimOptions.length === 1 ? '' : 's'} with a balance
            </span>
          </div>
          <div className="wc-pay-info">
            <div className="wc-info"><span>Warranty Company</span><strong>{c ? c.warrantyCompany || '—' : '—'}</strong></div>
            <div className="wc-info"><span>Customer Name</span><strong>{c ? displayCustomerName(c.customerName) : '—'}</strong></div>
            <div className="wc-info"><span>Customer Code</span><strong>{c ? c.customerCode || '—' : '—'}</strong></div>
            <div className="wc-info"><span>Original Invoice No.</span><strong>{c ? c.invoiceNumber : '—'}</strong></div>
            <div className="wc-info wc-info-money"><span>Approved Claim Amount</span><strong>{c ? `Rs. ${fmtMoney(c.approvedAmount)}` : '—'}</strong></div>
            <div className="wc-info wc-info-money">
              <span>Previously Received</span>
              <strong>{c ? `Rs. ${fmtMoney(c.amountReceived)}` : '—'}</strong>
              {c && c.pendingRealization > 0.005 && <small>Rs. {fmtMoney(c.pendingRealization)} not yet cleared</small>}
            </div>
            <div className={`wc-info wc-info-money wc-pay-remaining ${!c ? '' : due ? 'is-due' : 'is-paid'}`}>
              <span>Remaining Warranty Balance</span>
              <strong>{c ? `Rs. ${fmtMoney(c.outstandingBalance)}` : '—'}</strong>
            </div>
          </div>
        </section>

        {/* 2. Cheque Details */}
        <section className="wc-card wc-sec">
          <div className="wc-card-title">
            <span><span className="wc-sec-no">2</span>Cheque Details</span>
            <span className="wc-card-title-sub">
              {!c
                ? 'Select the warranty claim first'
                : canPay
                  ? 'Enter the cheque exactly as given by the warranty company'
                  : `No payment can be received — claim is ${c.status}`}
            </span>
          </div>
          <div className="wc-pay-fields">
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-cheque-no">Cheque Number *</label>
              <input
                id="wc-cheque-no"
                className={`wc-input ${duplicateCheque ? 'invalid' : ''}`}
                value={payForm.chequeNo}
                disabled={!canPay}
                autoComplete="off"
                onChange={(e) => setPayForm((f) => ({ ...f, chequeNo: e.target.value }))}
              />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-cheque-date">Cheque Date *</label>
              <input
                id="wc-cheque-date"
                type="date"
                className="wc-input"
                value={payForm.chequeDate}
                disabled={!canPay}
                onChange={(e) => setPayForm((f) => ({ ...f, chequeDate: e.target.value }))}
              />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-pay-ref">Cheque Invoice / Reference No. *</label>
              <input
                id="wc-pay-ref"
                className="wc-input"
                placeholder="Warranty company's reference"
                value={payForm.chequeReference}
                disabled={!canPay}
                autoComplete="off"
                onChange={(e) => setPayForm((f) => ({ ...f, chequeReference: e.target.value }))}
              />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-cheque-amount">Cheque Amount *</label>
              <input
                id="wc-cheque-amount"
                type="number"
                min="0"
                step="any"
                className={`wc-input wc-num ${payForm.amount !== '' && payErrors.some((e) => /Amount|outstanding/i.test(e)) ? 'invalid' : ''}`}
                placeholder={canPay ? `max ${fmtMoney(payOutstanding)}` : '0.00'}
                value={payForm.amount}
                disabled={!canPay}
                onChange={(e) => setPayForm((f) => ({ ...f, amount: e.target.value }))}
              />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-bank">Bank Name *</label>
              <input
                id="wc-bank"
                className={`wc-input ${duplicateCheque ? 'invalid' : ''}`}
                list="wc-bank-list"
                placeholder="Select or type"
                value={payForm.bankName}
                disabled={!canPay}
                onChange={(e) => setPayForm((f) => ({ ...f, bankName: e.target.value }))}
              />
              <datalist id="wc-bank-list">
                {banks.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </div>
          </div>
          <div className="wc-pay-fields wc-pay-fields-2">
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-pay-date">Received Date</label>
              <input
                id="wc-pay-date"
                type="date"
                className="wc-input"
                value={payForm.paymentDate}
                disabled={!canPay}
                onChange={(e) => setPayForm((f) => ({ ...f, paymentDate: e.target.value }))}
              />
            </div>
            <div className="wc-field">
              <label className="wc-label" htmlFor="wc-pay-remarks">Remarks</label>
              <input
                id="wc-pay-remarks"
                className="wc-input"
                placeholder="Optional"
                value={payForm.remarks}
                disabled={!canPay}
                onChange={(e) => setPayForm((f) => ({ ...f, remarks: e.target.value }))}
              />
            </div>
            <div className="wc-pay-after">
              {after !== null && payErrors.length === 0 && (
                <>
                  Remaining after this cheque{' '}
                  <strong className={after > 0.005 ? 'wc-bal-due' : 'wc-bal-paid'}>Rs. {fmtMoney(after)}</strong>
                </>
              )}
            </div>
          </div>
          {payErrors.length > 0 && <div className="wc-error-line">&#9888; {payErrors.join(' · ')}</div>}
          <div className="wc-pay-actions">
            <button type="button" className="wc-btn wc-btn-primary" disabled={saving || !canPay} onClick={savePayment}>
              {saving ? 'Saving…' : 'Save Payment'}
            </button>
            <button type="button" className="wc-btn" disabled={saving} onClick={newPayment}>New</button>
            <button type="button" className="wc-btn" disabled={saving || !canPay} onClick={clearPaymentFields}>Clear</button>
            <span className="wc-pay-note">
              A new cheque stays Pending until it is marked Realized (cleared). The customer&apos;s own invoice balance is not changed.
            </span>
          </div>
        </section>

        {/* Cheques received for the claim */}
        <section className="wc-card wc-card-grow">
          <div className="wc-card-title">
            <span>Cheques Received {c ? `— ${c.claimNumber}` : ''}</span>
            {c && (
              <span className="wc-card-title-sub">
                {payments.length} cheque{payments.length === 1 ? '' : 's'}
                {c.pendingRealization > 0 ? ` · Pending realization Rs. ${fmtMoney(c.pendingRealization)}` : ''}
              </span>
            )}
          </div>
          <div className="wc-table-scroll">
            {c ? renderPaymentsTable(payments) : <div className="wc-empty-block">Select a warranty claim to see its cheques.</div>}
          </div>
        </section>
      </div>
    );
  };

  return (
    <div className="wc-window">
      <div className="wc-titlebar">
        <span className="wc-titlebar-text">Warranty Claim &mdash; Sales and Service</span>
        <button type="button" className="wc-titlebar-close" title="Close" onClick={() => navigate('/management')}>
          &#x2715;
        </button>
      </div>
      <ClassicNavbar activeMenu="sales-service" />

      <div className="wc-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            className={`wc-tab ${activeTab === t.id ? 'active' : ''}`}
            onClick={() => setActiveTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <main className="wc-main">
        {notification && (
          <div className={`wc-notification ${notification.type}`}>
            <span>{notification.message}</span>
            <button type="button" onClick={() => setNotification(null)}>&#x2715;</button>
          </div>
        )}
        {activeTab === 'claim' && renderClaimTab()}
        {activeTab === 'balance' && renderBalanceTab()}
        {activeTab === 'payment' && renderPaymentTab()}
      </main>

      {/* Approve / Reject / status dialog */}
      {statusDialog && (
        <div className="wc-modal-backdrop" onClick={() => setStatusDialog(null)}>
          <div className="wc-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="wc-dialog-title">
              <span>
                {statusDialog.status === 'Approved'
                  ? `Approve Claim ${claim.claimNumber}`
                  : statusDialog.status === 'Rejected'
                    ? `Reject Claim ${claim.claimNumber}`
                    : `Set Claim ${claim.claimNumber} to ${statusDialog.status}`}
              </span>
              <button type="button" onClick={() => setStatusDialog(null)}>&#x2715;</button>
            </div>
            <div className="wc-dialog-body">
              <div className="wc-dialog-info">
                Claim amount: <strong>Rs. {fmtMoney(claim.totalClaimAmount)}</strong>
                {claim.amountReceived > 0 && (
                  <>
                    {' '}· Already received: <strong>Rs. {fmtMoney(claim.amountReceived)}</strong>
                  </>
                )}
              </div>
              {statusDialog.status === 'Approved' && (
                <div className="wc-field">
                  <label className="wc-label">Approved Amount (Rs.)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    className="wc-input wc-num wc-input-strong"
                    autoFocus
                    value={statusDialog.amount}
                    onChange={(e) => setStatusDialog((d) => ({ ...d, amount: e.target.value }))}
                  />
                </div>
              )}
              <div className="wc-field">
                <label className="wc-label">{statusDialog.status === 'Rejected' ? 'Reason for rejection *' : 'Note (optional)'}</label>
                <input
                  className="wc-input"
                  autoFocus={statusDialog.status !== 'Approved'}
                  value={statusDialog.note}
                  onChange={(e) => setStatusDialog((d) => ({ ...d, note: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitStatus();
                  }}
                />
              </div>
            </div>
            <div className="wc-dialog-footer">
              <button
                type="button"
                className={`wc-btn ${statusDialog.status === 'Rejected' ? 'wc-btn-red' : 'wc-btn-primary'}`}
                disabled={saving}
                onClick={submitStatus}
              >
                {statusDialog.status === 'Approved' ? 'Approve' : statusDialog.status === 'Rejected' ? 'Reject Claim' : 'Save'}
              </button>
              <button type="button" className="wc-btn" onClick={() => setStatusDialog(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Payment history / audit modal */}
      {historyModal && (
        <div className="wc-modal-backdrop" onClick={() => setHistoryModal(null)}>
          <div className="wc-dialog wc-dialog-wide" onClick={(e) => e.stopPropagation()}>
            <div className="wc-dialog-title">
              <span>
                Payment History — {historyModal.claim.claimNumber} ({historyModal.claim.warrantyCompany})
              </span>
              <button type="button" onClick={() => setHistoryModal(null)}>&#x2715;</button>
            </div>
            <div className="wc-dialog-body">
              <div className="wc-summary-strip wc-summary-strip-tight">
                <div className="wc-summary-box">
                  <span>Customer</span>
                  <strong>{displayCustomerName(historyModal.claim.customerName)} · Inv {historyModal.claim.invoiceNumber}</strong>
                </div>
                <div className="wc-summary-box">
                  <span>Approved</span>
                  <strong>Rs. {fmtMoney(historyModal.claim.approvedAmount)}</strong>
                </div>
                <div className="wc-summary-box">
                  <span>Received</span>
                  <strong>Rs. {fmtMoney(historyModal.claim.amountReceived)}</strong>
                </div>
                <div className="wc-summary-box wc-summary-outstanding">
                  <span>Outstanding</span>
                  <strong>Rs. {fmtMoney(historyModal.claim.outstandingBalance)}</strong>
                </div>
                <div className="wc-summary-box">
                  <span>Status</span>
                  <strong><span className={statusClass(historyModal.claim.status)}>{historyModal.claim.status}</span></strong>
                </div>
              </div>
              <div className="wc-modal-table">{renderPaymentsTable(historyModal.payments, { compact: true })}</div>
              <div className="wc-audit">
                <div className="wc-audit-title">Audit history</div>
                {(historyModal.claim.auditLog || []).slice().reverse().map((a, i) => (
                  <div key={i} className="wc-audit-row">
                    <span className="wc-muted">{new Date(a.at).toLocaleString()}</span>
                    <strong>{a.action}</strong>
                    <span>{a.details}</span>
                    <span className="wc-muted">by {a.by}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="wc-dialog-footer">
              <button type="button" className="wc-btn" onClick={() => setHistoryModal(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* Original bill: payments & returns (read-only) */}
      {renderCustomerDetailModal()}

      {showBillModal && bill && (
        <div className="wc-modal-backdrop" onClick={() => setShowBillModal(false)}>
          <div className="wc-dialog wc-dialog-wide" onClick={(e) => e.stopPropagation()}>
            <div className="wc-dialog-title">
              <span>
                Invoice {invoice.invoiceNumber} — Payments &amp; Returns ({displayCustomerName(invoice.customerName)})
              </span>
              <button type="button" onClick={() => setShowBillModal(false)}>&#x2715;</button>
            </div>
            <div className="wc-dialog-body">
              <div className="wc-summary-strip wc-summary-strip-tight">
                <div className="wc-summary-box"><span>Invoice Total</span><strong>Rs. {fmtMoney(bill.invoiceTotal)}</strong></div>
                <div className="wc-summary-box"><span>Paid at Sale</span><strong>Rs. {fmtMoney(bill.paidAtSale)}</strong></div>
                <div className="wc-summary-box"><span>Settlements</span><strong>Rs. {fmtMoney(bill.settlementPayments)}</strong></div>
                <div className="wc-summary-box"><span>Returns</span><strong>Rs. {fmtMoney(bill.totalReturns)}</strong></div>
                <div className="wc-summary-box wc-summary-outstanding"><span>Outstanding</span><strong>Rs. {fmtMoney(bill.outstanding)}</strong></div>
              </div>
              <div className="wc-audit-title">Payments received</div>
              <div className="wc-modal-table">
                <table className="wc-table">
                  <thead>
                    <tr>
                      <th>Receipt No.</th>
                      <th>Date</th>
                      <th>Method</th>
                      <th>Cheque / Bank</th>
                      <th className="r">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bill.paidAtSale > 0.005 && (
                      <tr>
                        <td className="wc-code">At sale</td>
                        <td>{fmtDate(invoice.date)}</td>
                        <td>{bill.paymentMethod || '—'}</td>
                        <td />
                        <td className="r">{fmtMoney(bill.paidAtSale)}</td>
                      </tr>
                    )}
                    {bill.settlements.map((s) => (
                      <tr key={s.receiptNo}>
                        <td className="wc-code">{s.receiptNo}</td>
                        <td>{fmtDate(s.date)}</td>
                        <td>{s.method}</td>
                        <td>{[s.chequeNo, s.bank].filter(Boolean).join(' / ')}</td>
                        <td className="r">{fmtMoney(s.amount)}</td>
                      </tr>
                    ))}
                    {bill.paidAtSale <= 0.005 && bill.settlements.length === 0 && (
                      <tr className="wc-empty-row"><td colSpan={5}>No payments recorded for this invoice.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="wc-audit-title">Previous returns</div>
              <div className="wc-modal-table">
                <table className="wc-table">
                  <thead>
                    <tr>
                      <th>Return No.</th>
                      <th>Date</th>
                      <th className="r">Qty</th>
                      <th className="r">Refunded in Cash</th>
                      <th className="r">Return Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bill.returns.map((r) => (
                      <tr key={r.returnNumber}>
                        <td className="wc-code">{r.returnNumber}</td>
                        <td>{fmtDate(r.date)}</td>
                        <td className="r">{fmtQty(r.qty)}</td>
                        <td className="r">{fmtMoney(r.refundPaid)}</td>
                        <td className="r">{fmtMoney(r.amount)}</td>
                      </tr>
                    ))}
                    {bill.returns.length === 0 && (
                      <tr className="wc-empty-row"><td colSpan={5}>No returns on this invoice.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="wc-note">
                Current outstanding = invoice total − payments − returns credited to the bill
                {bill.returnsRefunded > 0.005 ? ' (returns refunded in cash are not credited)' : ''}.
                {!bill.reconciles && ` The due amount saved on the invoice is Rs. ${fmtMoney(bill.recordedDue)}, which does not agree with these records.`}
                {' '}This screen is read-only and does not change the invoice, its payments or the customer balance.
              </div>
            </div>
            <div className="wc-dialog-footer">
              <button type="button" className="wc-btn" onClick={() => setShowBillModal(false)}>Close</button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

export default WarrantyClaim;
