import { useState, useRef, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import { useConfirmDialog } from '../../hooks/useConfirmDialog';
import { handleEnterNavigation } from '../../hooks/useEnterKeyNavigation';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useConfirm } from '../../context/ConfirmContext';
import './CustomerMaster.css';
import { withDailySalesNames, DAILY_SALES_NAME } from '../../utils/dailySales';

const CM_ICON_PATHS = {
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  card: 'M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM2 10h20M6 15h4',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35',
  save: 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2zM17 21v-8H7v8M7 3v5h8',
  plus: 'M12 5v14M5 12h14',
  edit: 'M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6',
  x: 'M18 6 6 18M6 6l12 12',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
};

/** Small line icon used on the Customer Details screen. */
function CmIcon({ name, size = 14 }) {
  return (
    <svg
      className="cm-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={CM_ICON_PATHS[name]} />
    </svg>
  );
}

/**
 * Customer Master / Customer Details
 * Blue-and-white desktop ERP layout: Basic Information, Credit & Other Settings, Customer Directory
 */
function CustomerMaster() {
  const navigate = useNavigate();
  const { confirmSave, confirmDelete } = useConfirmDialog();
  const { isAdmin } = useAuth();
  const { confirm } = useConfirm();

  // Navigation Menubar state
  const [activeDropdown, setActiveDropdown] = useState('master-files');
  const menuRef = useRef(null);

  // Notification Banner
  const [notification, setNotification] = useState(null);

  // Loading States
  const [loading, setLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Customers Data List
  const [customersList, setCustomersList] = useState([]);

  // Form State matching the reference image
  const [formData, setFormData] = useState({
    _id: null,
    code: '',
    name: '',
    address: '',
    telephone1: '',
    telephone2: '',
    route: '',
    category: '',
    accNo: '',
    target: '',
    notes: '',
    gtnAllowed: 'Yes',
    discount: '0.00',
    creditLimit: '0.00',
    dueAmount: '0.00',
    creditPeriod: '0',
    use2ndPrice: 'No',
    vatNo: '',
    status: 'Active',
  });

  // Search Modal State
  const [searchModal, setSearchModal] = useState({
    isOpen: false,
    search: '',
  });

  // Table filter search
  const [tableSearch, setTableSearch] = useState('');

  // Top Menu Items
  const topMenuItems = [
    { id: 'master-files', label: 'Master Files', hasDropdown: true },
    { id: 'stock-control', label: 'Stock Control System', hasDropdown: true },
    { id: 'sales-service', label: 'Sales and Service', hasDropdown: true },
    { id: 'approvement', label: 'Approvement', hasDropdown: true },
    { id: 'reports', label: 'Reports', path: '/reports' },
    { id: 'accounting', label: 'Accounting', path: '/management' },
    { id: 'administration', label: 'Administration', hasDropdown: true },
  ];

  const masterFilesDropdownItems = [
    { id: 'item-master', label: 'Item Master', path: '/item-master' },
    { id: 'supplier-master', label: 'Supplier Master', path: '/supplier-master' },
    { id: 'customer-details', label: 'Customer Details', path: '/customer-details' },
    { id: 'alternative-product', label: 'Alternative Product', path: '/alternative-product' },
  ];

  const stockControlDropdownItems = [
    { id: 'good-receive-note', label: 'Good Receive Note (GRN)', path: '/grn' },
    { id: 'good-return-note', label: 'Good Return Note (GREN)', path: '/good-return-note' },
    { id: 'damage', label: 'Damage', path: '/damage' },
  ];


  const salesServiceDropdownItems = [
    { id: 'create-invoice', label: 'Create Invoice', path: '/invoice' },
    { id: 'settlement-invoice', label: 'Settlement Invoice', path: '/settlement-invoice' },
    { id: 'remaining-balance', label: 'Remaining Balance', path: '/remaining-balance' },
    { id: 'warranty-claim', label: 'Warranty Claim', path: '/warranty-claim' },
  ];

  const approvementDropdownItems = [
    { id: 'payment-voucher', label: 'Payment Voucher', path: '/payment-voucher' },
    { id: 'petty-cash', label: 'Petty Cash', path: '/petty-cash' },
    { id: 'leave-request', label: 'Leave Request', path: '/leave-request' },
  ];

  const administrationDropdownItems = [
    { id: 'printer-setup', label: 'Printer Setup', path: '/printer-setup' },
    ...(isAdmin ? [{ id: 'new-user', label: 'New User', path: '/new-user' }] : []),
  ];

  // Route & Category options (saved master lists; built-in names are used only if the list cannot load)
  const defaultRoutes = ['Main Route', 'Colombo Route', 'Galle Route', 'Kandy Route', 'Route 1', 'Route 2', 'Direct'];
  const defaultCategories = ['Regular Customer', 'Retail Customer', 'Wholesale Customer', 'Credit Customer', 'Corporate', 'VIP'];
  const [lookups, setLookups] = useState({ route: null, category: null });

  const fetchLookups = async (type) => {
    try {
      const res = await api.get(`/customers/lookups/${type}`);
      if (res.data?.success) setLookups((prev) => ({ ...prev, [type]: res.data.data || [] }));
    } catch (err) {
      console.error(`Failed to load ${type} list:`, err);
    }
  };

  const isWarrantyCategory = Boolean(
    formData.category &&
      (lookups.category || []).some((l) => l.warrantyEligible && l.name.toLowerCase() === String(formData.category).trim().toLowerCase())
  );

  const buildOptions = (type, defaults, current) => {
    const fromList = lookups[type]
      ? lookups[type].map((l) => l.name)
      : [...defaults, ...customersList.map((c) => c[type]).filter(Boolean)];
    const names = [...fromList, current].filter(Boolean);
    const seen = new Set();
    return names.filter((n) => {
      const k = n.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };

  const dynamicRoutes = useMemo(
    () => buildOptions('route', defaultRoutes, formData.route),
    [lookups.route, customersList, formData.route]
  );

  const dynamicCategories = useMemo(
    () => buildOptions('category', defaultCategories, formData.category),
    [lookups.category, customersList, formData.category]
  );

  // ---------- Route / Category master form ("..." buttons) ----------
  const LOOKUP_LABEL = { route: 'Route', category: 'Category' };
  const emptyLookupForm = { _id: null, name: '', description: '', warrantyEligible: false };
  const [lookupModal, setLookupModal] = useState(null); // 'route' | 'category' | null
  const [lookupForm, setLookupForm] = useState(emptyLookupForm);
  const [lookupSearch, setLookupSearch] = useState('');
  const [lookupError, setLookupError] = useState('');
  const [lookupSaving, setLookupSaving] = useState(false);
  const lookupNameRef = useRef(null);

  const openLookupModal = (type) => {
    setLookupModal(type);
    setLookupForm(emptyLookupForm);
    setLookupSearch('');
    setLookupError('');
    fetchLookups(type);
    setTimeout(() => lookupNameRef.current?.focus(), 50);
  };

  const closeLookupModal = () => {
    setLookupModal(null);
    setLookupForm(emptyLookupForm);
    setLookupError('');
  };

  const clearLookupForm = () => {
    setLookupForm(emptyLookupForm);
    setLookupError('');
    setTimeout(() => lookupNameRef.current?.focus(), 30);
  };

  const selectLookup = (name) => {
    if (!lookupModal) return;
    setFormData((prev) => ({ ...prev, [lookupModal]: name }));
    showNotification(`${LOOKUP_LABEL[lookupModal]} '${name}' selected`, 'success');
    closeLookupModal();
  };

  const saveLookup = async () => {
    if (lookupSaving || !lookupModal) return;
    const type = lookupModal;
    const label = LOOKUP_LABEL[type];
    const name = lookupForm.name.replace(/\s+/g, ' ').trim();
    if (!name) {
      setLookupError(`Enter the ${label.toLowerCase()} name`);
      lookupNameRef.current?.focus();
      return;
    }
    const list = lookups[type] || [];
    const dup = list.find((l) => l.name.toLowerCase() === name.toLowerCase() && String(l._id) !== String(lookupForm._id));
    if (dup && dup._id) {
      setLookupError(`${label} '${dup.name}' already exists`);
      lookupNameRef.current?.focus();
      return;
    }
    const editing = list.find((l) => lookupForm._id && String(l._id) === String(lookupForm._id));
    if (editing && editing.name !== name && editing.customerCount > 0) {
      const ok = await confirm({
        title: `SOFAST POS - Rename ${label}`,
        message: `Rename '${editing.name}' to '${name}'?\n\n${editing.customerCount} customer(s) using '${editing.name}' will be changed to '${name}'.`,
        icon: 'question',
      });
      if (!ok) return;
    }
    setLookupSaving(true);
    setLookupError('');
    try {
      const payload = { name, description: lookupForm.description };
      if (type === 'category') payload.warrantyEligible = Boolean(lookupForm.warrantyEligible);
      const res = lookupForm._id
        ? await api.put(`/customers/lookups/${type}/${lookupForm._id}`, payload)
        : await api.post(`/customers/lookups/${type}`, payload);
      showNotification(res.data?.message || `${label} saved`, 'success');
      // keep the customer form in step with a rename
      if (editing && res.data?.oldName && formData[type] && formData[type].toLowerCase() === res.data.oldName.toLowerCase()) {
        setFormData((prev) => ({ ...prev, [type]: name }));
      }
      await fetchLookups(type);
      if (res.data?.customersUpdated) fetchCustomers();
      clearLookupForm();
    } catch (err) {
      setLookupError(err.response?.data?.message || `Could not save the ${label.toLowerCase()}`);
    } finally {
      setLookupSaving(false);
    }
  };

  const deleteLookup = async (row) => {
    if (!lookupModal || !row?._id) return;
    const label = LOOKUP_LABEL[lookupModal];
    if (row.customerCount > 0) {
      await confirm({
        title: `SOFAST POS - Delete ${label}`,
        message: `'${row.name}' is used by ${row.customerCount} customer(s) and cannot be deleted.`,
        icon: 'warning',
        okOnly: true,
      });
      return;
    }
    const ok = await confirm({
      title: `SOFAST POS - Delete ${label}`,
      message: `Delete ${label.toLowerCase()} '${row.name}'?`,
      icon: 'warning',
    });
    if (!ok) return;
    try {
      const res = await api.delete(`/customers/lookups/${lookupModal}/${row._id}`);
      showNotification(res.data?.message || `${label} deleted`, 'success');
      if (String(lookupForm._id) === String(row._id)) clearLookupForm();
      await fetchLookups(lookupModal);
    } catch (err) {
      setLookupError(err.response?.data?.message || `Could not delete the ${label.toLowerCase()}`);
    }
  };

  // Esc closes the Route / Category form (unless a confirm box is open on top of it)
  useEffect(() => {
    if (!lookupModal) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], .sofast-msgbox-overlay, .confirm-dialog-overlay')) return;
      closeLookupModal();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [lookupModal]);

  const lookupRows = useMemo(() => {
    const list = (lookupModal && lookups[lookupModal]) || [];
    const q = lookupSearch.trim().toLowerCase();
    return q ? list.filter((l) => l.name.toLowerCase().includes(q) || (l.description || '').toLowerCase().includes(q)) : list;
  }, [lookupModal, lookups, lookupSearch]);

  const notificationTimer = useRef(null);
  const showNotification = (msg, type = 'success') => {
    setNotification({ message: msg, type });
    // a new message restarts the timer, so an older timer cannot hide it early
    clearTimeout(notificationTimer.current);
    notificationTimer.current = setTimeout(() => {
      setNotification(null);
    }, 4000);
  };
  useEffect(() => () => clearTimeout(notificationTimer.current), []);

  // 1. Fetch Customers from MongoDB
  const fetchCustomers = async () => {
    try {
      setLoading(true);
      const res = await api.get('/customers?limit=2000');
      if (res.data?.data) {
        setCustomersList(withDailySalesNames(res.data.data));
      }
    } catch (err) {
      console.error('Failed to fetch customers:', err);
    } finally {
      setLoading(false);
    }
  };

  // 2. Fetch Next Customer Code
  const fetchNextCode = async () => {
    try {
      const res = await api.get('/customers/next-code');
      if (res.data?.nextCode) {
        setFormData((prev) => ({ ...prev, code: res.data.nextCode }));
      }
    } catch (err) {
      console.error('Failed to fetch next customer code:', err);
    }
  };

  useEffect(() => {
    fetchCustomers();
    fetchNextCode();
    fetchLookups('route');
    fetchLookups('category');
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setActiveDropdown(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // Form Field Change Handler
  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  // Select Customer from Table or Search Modal
  const handleSelectCustomer = (customer, { quiet = false } = {}) => {
    const tel1 = customer.telephone1 || customer.telephone || '';
    const tel2 = customer.telephone2 || (Array.isArray(customer.telephoneNumbers) && customer.telephoneNumbers[1]) || '';

    const isGtn = customer.gtnAllowed === 'Yes' || customer.gtnAllowed === true || customer.cusGtn === 1;
    const is2nd = customer.use2ndPrice === 'Yes' || customer.use2ndPrice === true || customer.use2Price === 1;

    setFormData({
      _id: customer._id || null,
      code: customer.code || customer.customerCode || '',
      name: customer.name || '',
      address: customer.address || '',
      telephone1: tel1,
      telephone2: tel2,
      route: customer.route || '',
      category: customer.category || '',
      accNo: customer.accNo || '',
      target: customer.target !== undefined && customer.target !== '' ? String(customer.target) : '',
      notes: customer.notes || customer.remark || '',
      gtnAllowed: isGtn ? 'Yes' : 'No',
      discount: customer.discount !== undefined ? Number(customer.discount).toFixed(2) : '0.00',
      creditLimit: customer.creditLimit !== undefined ? Number(customer.creditLimit).toFixed(2) : '0.00',
      dueAmount: customer.dueAmount !== undefined ? Number(customer.dueAmount).toFixed(2) : '0.00',
      creditPeriod: String(customer.creditPeriod || '0'),
      use2ndPrice: is2nd ? 'Yes' : 'No',
      vatNo: customer.vatNo || customer.vatNumber || '',
      status: customer.status || 'Active',
    });

    setSearchModal({ isOpen: false, search: '' });
    if (!quiet) showNotification(`Loaded Customer: ${customer.code || customer.customerCode} - ${customer.name}`, 'info');
  };

  // Handle Customer Code Blur / Enter (Auto-lookup existing customer)
  const handleCodeBlur = async () => {
    const trimmed = (formData.code || '').trim().toUpperCase();
    if (!trimmed) return;

    const found = customersList.find(
      (c) => (c.code || c.customerCode || '').toUpperCase() === trimmed
    );
    if (found) {
      handleSelectCustomer(found);
      return;
    }

    try {
      const res = await api.get(`/customers/${encodeURIComponent(trimmed)}`);
      if (res.data?.data) {
        handleSelectCustomer(res.data.data);
      }
    } catch (e) {
      // Not found, treat as new code entry
    }
  };

  // BUTTON: NEW
  const handleNew = (options) => {
    setFormData({
      _id: null,
      code: '',
      name: '',
      address: '',
      telephone1: '',
      telephone2: '',
      route: '',
      category: '',
      accNo: '',
      target: '',
      notes: '',
      gtnAllowed: 'Yes',
      discount: '0.00',
      creditLimit: '0.00',
      dueAmount: '0.00',
      creditPeriod: '0',
      use2ndPrice: 'No',
      vatNo: '',
      status: 'Active',
    });
    fetchNextCode();
    if (!options?.quiet) showNotification('Form cleared. Ready for new Customer entry.', 'info');
  };

  // BUTTON: CANCEL
  const handleCancel = () => {
    if (formData._id) {
      const original = customersList.find((c) => c._id === formData._id);
      if (original) {
        handleSelectCustomer(original);
        showNotification('Cancelled changes. Restored saved customer record.', 'info');
        return;
      }
    }
    handleNew();
  };

  // BUTTON: SAVE
  const handleSave = async () => {
    if (!formData.name || !formData.name.trim()) {
      showNotification('Customer Name is required', 'error');
      return;
    }

    const confirmed = await confirmSave('Do you want to save this record?');
    if (!confirmed) return;

    try {
      setIsSaving(true);

      // The system Daily Sales customer keeps its stored name unless the user really renames it.
      const storedName = formData._id ? customersList.find((c) => c._id === formData._id)?.storedName : '';
      const payload = {
        code: formData.code?.trim(),
        name: storedName && formData.name.trim() === DAILY_SALES_NAME ? storedName : formData.name.trim(),
        address: formData.address || '',
        telephone: formData.telephone1 || '',
        telephone1: formData.telephone1 || '',
        telephone2: formData.telephone2 || '',
        route: formData.route || '',
        category: formData.category || '',
        accNo: formData.accNo || '',
        target: parseFloat(formData.target) || 0,
        notes: formData.notes || '',
        gtnAllowed: formData.gtnAllowed || 'Yes',
        discount: parseFloat(formData.discount) || 0,
        creditLimit: parseFloat(formData.creditLimit) || 0,
        dueAmount: parseFloat(formData.dueAmount) || 0,
        creditPeriod: parseInt(formData.creditPeriod, 10) || 0,
        use2ndPrice: formData.use2ndPrice || 'No',
        vatNo: formData.vatNo || '',
        status: formData.status || 'Active',
      };

      let res;
      if (formData._id) {
        // Update existing customer
        res = await api.put(`/customers/${formData._id}`, payload);
        if (res.data?.success) {
          showNotification(`Customer '${formData.name}' updated successfully!`, 'success');
        }
      } else {
        // Create new customer
        res = await api.post('/customers', payload);
        if (res.data?.success) {
          showNotification(`Customer '${formData.name}' saved successfully with Code '${res.data.data?.code}'!`, 'success');
        }
      }

      fetchCustomers();
      if (res.data?.data) {
        // keep the saved / updated message on screen
        handleSelectCustomer(res.data.data, { quiet: true });
      }
    } catch (err) {
      const errMsg = err.response?.data?.message || 'Failed to save customer';
      showNotification(errMsg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // BUTTON: DELETE
  const handleDelete = async () => {
    if (!formData.code && !formData._id) {
      showNotification('No customer selected to delete', 'error');
      return;
    }

    const customerName = formData.name || formData.code;
    const confirmDel = await confirm({
      title: 'SOFAST POS - Delete Customer',
      message: `Are you sure you want to delete Customer '${formData.code} - ${customerName}'?\n\nIMPORTANT: Customers with active sales invoices, payments, settlements, or outstanding balances cannot be deleted.`,
      icon: 'warning',
      defaultFocus: 'no',
    });
    if (!confirmDel) return;

    try {
      const targetId = formData._id || formData.code;
      const res = await api.delete(`/customers/${encodeURIComponent(targetId)}`);
      if (res.data?.success) {
        showNotification(`Customer '${customerName}' deleted successfully`, 'success');
        handleNew({ quiet: true });
        fetchCustomers();
      }
    } catch (err) {
      const errMsg = err.response?.data?.message || 'Failed to delete customer';
      showNotification(errMsg, 'error');
    }
  };

  // Filter for Search Modal
  const modalSearchResults = useMemo(() => {
    const q = searchModal.search.toLowerCase().trim();
    if (!q) return customersList.slice(0, 50);
    return customersList.filter(
      (c) =>
        c.code?.toLowerCase().includes(q) ||
        c.name?.toLowerCase().includes(q) ||
        c.telephone?.toLowerCase().includes(q) ||
        c.telephone1?.toLowerCase().includes(q) ||
        c.telephone2?.toLowerCase().includes(q) ||
        c.address?.toLowerCase().includes(q)
    );
  }, [customersList, searchModal.search]);

  // Filter for Bottom Table
  const filteredTableCustomers = useMemo(() => {
    const q = tableSearch.toLowerCase().trim();
    if (!q) return customersList;
    return customersList.filter(
      (c) =>
        c.code?.toLowerCase().includes(q) ||
        c.name?.toLowerCase().includes(q) ||
        c.telephone?.toLowerCase().includes(q) ||
        c.telephone1?.toLowerCase().includes(q) ||
        c.telephone2?.toLowerCase().includes(q) ||
        c.category?.toLowerCase().includes(q) ||
        c.route?.toLowerCase().includes(q) ||
        c.vatNo?.toLowerCase().includes(q)
    );
  }, [customersList, tableSearch]);

  const isExisting = Boolean(formData._id);
  const savedRecord = isExisting ? customersList.find((c) => c._id === formData._id) : null;
  const isSystemDailySales = Boolean(savedRecord?.storedName);
  const dueValue = parseFloat(formData.dueAmount) || 0;
  const creditLimitValue = parseFloat(formData.creditLimit) || 0;
  const availableCredit = creditLimitValue - dueValue;
  const money = (n) =>
    Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  // BUTTON: UPDATE (saves changes to the loaded customer; same save routine as Save)
  const handleUpdate = () => {
    if (!formData._id) {
      showNotification('Select a customer from the directory before using Update', 'error');
      return;
    }
    handleSave();
  };

  return (
    <div className="cust-master-page cm-page">
      {/* 1. Application Title Bar */}
      <header className="cust-titlebar cm-appbar">
        <div className="cust-titlebar-brand">
          <svg className="cust-titlebar-car-icon" viewBox="0 0 24 24">
            <path d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z" />
          </svg>
          <span className="cust-titlebar-heading">SOFAST MOTORS - Management System</span>
        </div>
        <div className="cust-titlebar-controls">
          <button type="button" className="control-btn" aria-label="Minimize">&#8212;</button>
          <button type="button" className="control-btn" aria-label="Maximize">&#9633;</button>
          <button
            type="button"
            className="control-btn close"
            aria-label="Close"
            onClick={() => navigate('/management')}
          >
            &#x2715;
          </button>
        </div>
      </header>

      {/* 2. Top Classic Menu Bar */}
      <ClassicNavbar activeMenu="master-files" />

      {/* 3. Main Form Section */}
      <main className="cm-canvas">
        <div className="cm-window">
          {/* Window header */}
          <div className="cm-window-head">
            <div className="cm-window-title">
              <span className="cm-window-icon"><CmIcon name="users" size={18} /></span>
              <div>
                <h1>Customer Details</h1>
                <span className="cm-window-sub">Master Files &rsaquo; Customer Details</span>
              </div>
            </div>
            <div className="cm-window-head-right">
              {isExisting ? (
                <span className="cm-mode-pill cm-mode-edit">
                  <CmIcon name="edit" size={12} /> Editing {formData.code}
                </span>
              ) : (
                <span className="cm-mode-pill cm-mode-new">
                  <CmIcon name="plus" size={12} /> New customer
                </span>
              )}
              <button
                type="button"
                className="cm-window-close"
                aria-label="Close"
                title="Close"
                onClick={() => navigate('/management')}
              >
                &#x2715;
              </button>
            </div>
          </div>

          {/* Notification */}
          {notification && (
            <div className={`cm-alert ${notification.type}`} role="status">
              <span>{notification.message}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setNotification(null)}>
                &#x2715;
              </button>
            </div>
          )}

          {/* Two sections */}
          <div
            className="cm-sections"
            onKeyDown={(e) => handleEnterNavigation(e, { saveButtonSelector: '.cm-actions .cm-btn-save' })}
          >
            {/* ===================== Basic Information ===================== */}
            <section className="cm-card cm-card-basic">
              <div className="cm-card-head">
                <CmIcon name="user" size={14} />
                <span>Basic Information</span>
              </div>
              <div className="cm-card-body cm-grid-basic">
                {/* Code */}
                <label className="cm-label" htmlFor="cm-code">Code</label>
                <div className="cm-field cm-span-3 cm-code-row">
                  <input
                    id="cm-code"
                    type="text"
                    name="code"
                    list="customer-code-list"
                    className="cm-input cm-input-code"
                    value={formData.code}
                    onChange={handleChange}
                    onBlur={handleCodeBlur}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCodeBlur();
                      } else if (e.key === 'F2') {
                        setSearchModal({ isOpen: true, search: '' });
                      }
                    }}
                    onDoubleClick={() => setSearchModal({ isOpen: true, search: '' })}
                    title="Customer Code (Enter to load, double-click or F2 to search)"
                    placeholder="Customer Code"
                  />
                  <button
                    type="button"
                    className="cm-icon-btn"
                    title="Find customer (F2)"
                    onClick={() => setSearchModal({ isOpen: true, search: '' })}
                  >
                    <CmIcon name="search" size={14} /> Find
                  </button>
                  <span className="cm-code-hint">
                    {isExisting
                      ? isSystemDailySales
                        ? 'System customer for daily (cash) sales'
                        : 'Saved customer record'
                      : 'Next free code is filled in automatically'}
                  </span>
                  <datalist id="customer-code-list">
                    {customersList.map((c) => (
                      <option key={c._id || c.code} value={c.code || c.customerCode}>
                        {c.name}
                      </option>
                    ))}
                  </datalist>
                </div>

                {/* Name */}
                <label className="cm-label" htmlFor="cm-name">
                  Name <span className="cm-req">*</span>
                </label>
                <div className="cm-field cm-span-3">
                  <input
                    id="cm-name"
                    type="text"
                    name="name"
                    className="cm-input cm-input-name"
                    value={formData.name}
                    onChange={handleChange}
                    placeholder="Customer Name"
                  />
                  {isSystemDailySales && <span className="cm-sys-tag" title={`Shown as Daily Sales; stored as "${savedRecord.storedName}"`}>System customer</span>}
                </div>

                {/* Address */}
                <label className="cm-label cm-label-top" htmlFor="cm-address">Address</label>
                <div className="cm-field cm-span-3">
                  <textarea
                    id="cm-address"
                    name="address"
                    className="cm-input cm-textarea"
                    value={formData.address}
                    onChange={handleChange}
                    placeholder="Address"
                    rows={2}
                  />
                </div>

                {/* Telephone No */}
                <label className="cm-label" htmlFor="cm-tel1">Telephone No</label>
                <div className="cm-field cm-span-3 cm-pair">
                  <input
                    id="cm-tel1"
                    type="text"
                    name="telephone1"
                    className="cm-input"
                    value={formData.telephone1}
                    onChange={handleChange}
                    placeholder="Telephone 1"
                  />
                  <input
                    type="text"
                    name="telephone2"
                    className="cm-input"
                    value={formData.telephone2}
                    onChange={handleChange}
                    placeholder="Telephone 2"
                    aria-label="Telephone 2"
                  />
                </div>

                {/* Route */}
                <label className="cm-label" htmlFor="cm-route">Route</label>
                <div className="cm-field cm-lookup">
                  <select id="cm-route" name="route" className="cm-input cm-select" value={formData.route} onChange={handleChange}>
                    <option value="">-- Select Route --</option>
                    {dynamicRoutes.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="cm-dots-btn"
                    title="Add / manage routes"
                    onClick={() => openLookupModal('route')}
                  >
                    ...
                  </button>
                </div>

                {/* Category */}
                <label className="cm-label cm-label-2" htmlFor="cm-category">Category</label>
                <div className="cm-field cm-lookup">
                  <select
                    id="cm-category"
                    name="category"
                    className="cm-input cm-select"
                    value={formData.category}
                    onChange={handleChange}
                  >
                    <option value="">-- Select Category --</option>
                    {dynamicCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="cm-dots-btn"
                    title="Add / manage categories"
                    onClick={() => openLookupModal('category')}
                  >
                    ...
                  </button>
                  {isWarrantyCategory && (
                    <span className="cust-warranty-tag cm-warranty-tag" title="This customer can be selected in Warranty Claim">
                      <CmIcon name="shield" size={11} /> Warranty
                    </span>
                  )}
                </div>

                {/* Account No */}
                <label className="cm-label" htmlFor="cm-accno">Account No</label>
                <div className="cm-field">
                  <input
                    id="cm-accno"
                    type="text"
                    name="accNo"
                    className="cm-input"
                    value={formData.accNo}
                    onChange={handleChange}
                    placeholder="Account Number"
                  />
                </div>

                {/* Target */}
                <label className="cm-label cm-label-2" htmlFor="cm-target">Target</label>
                <div className="cm-field">
                  <input
                    id="cm-target"
                    type="text"
                    name="target"
                    className="cm-input cm-num"
                    value={formData.target}
                    onChange={handleChange}
                    placeholder="0.00"
                  />
                </div>

                {/* Notes */}
                <label className="cm-label cm-label-top" htmlFor="cm-notes">Notes</label>
                <div className="cm-field cm-span-3">
                  <textarea
                    id="cm-notes"
                    name="notes"
                    className="cm-input cm-textarea"
                    value={formData.notes}
                    onChange={handleChange}
                    placeholder="Customer Notes / Remarks"
                    rows={2}
                  />
                </div>
              </div>
            </section>

            {/* ================= Credit & Other Settings ================= */}
            <section className="cm-card cm-card-credit">
              <div className="cm-card-head">
                <CmIcon name="card" size={14} />
                <span>Credit &amp; Other Settings</span>
              </div>
              <div className="cm-card-body">
                <div className={`cm-due ${dueValue > 0 ? 'cm-due-owing' : 'cm-due-clear'}`}>
                  <div className="cm-due-label">
                    Due Amount
                    <small>Outstanding balance (calculated from invoices)</small>
                  </div>
                  <div className="cm-due-value" title="Outstanding Due Balance (read-only)">
                    <span>Rs.</span> {money(dueValue)}
                  </div>
                </div>
                {creditLimitValue > 0 && (
                  <div className={`cm-credit-line ${availableCredit < 0 ? 'cm-over' : ''}`}>
                    {availableCredit < 0
                      ? `Over credit limit by Rs. ${money(-availableCredit)}`
                      : `Available credit: Rs. ${money(availableCredit)}`}
                  </div>
                )}

                <div className="cm-grid-credit">
                  {/* G.T.N. Allowed */}
                  <label className="cm-label" htmlFor="cm-gtn">G.T.N. Allowed</label>
                  <label className="cm-check">
                    <input
                      id="cm-gtn"
                      type="checkbox"
                      name="gtnAllowed"
                      checked={formData.gtnAllowed === 'Yes'}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          gtnAllowed: e.target.checked ? 'Yes' : 'No',
                        }))
                      }
                    />
                    <span>{formData.gtnAllowed === 'Yes' ? 'Yes' : 'No'}</span>
                  </label>

                  {/* Discount */}
                  <label className="cm-label" htmlFor="cm-discount">Discount</label>
                  <div className="cm-field cm-unit">
                    <input
                      id="cm-discount"
                      type="number"
                      step="0.01"
                      name="discount"
                      className="cm-input cm-num"
                      value={formData.discount}
                      onChange={handleChange}
                    />
                    <span className="cm-unit-label">%</span>
                  </div>

                  {/* Credit Limit */}
                  <label className="cm-label" htmlFor="cm-credit-limit">Credit Limit</label>
                  <div className="cm-field cm-unit">
                    <input
                      id="cm-credit-limit"
                      type="number"
                      step="0.01"
                      name="creditLimit"
                      className="cm-input cm-num"
                      value={formData.creditLimit}
                      onChange={handleChange}
                    />
                    <span className="cm-unit-label">Rs.</span>
                  </div>

                  {/* Credit Period */}
                  <label className="cm-label" htmlFor="cm-credit-period">Credit Period</label>
                  <div className="cm-field cm-unit">
                    <input
                      id="cm-credit-period"
                      type="number"
                      name="creditPeriod"
                      className="cm-input cm-num"
                      value={formData.creditPeriod}
                      onChange={handleChange}
                    />
                    <span className="cm-unit-label">Days</span>
                  </div>

                  {/* Use 2nd Price */}
                  <label className="cm-label" htmlFor="cm-2nd">Use 2nd Price</label>
                  <label className="cm-check">
                    <input
                      id="cm-2nd"
                      type="checkbox"
                      name="use2ndPrice"
                      checked={formData.use2ndPrice === 'Yes'}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          use2ndPrice: e.target.checked ? 'Yes' : 'No',
                        }))
                      }
                    />
                    <span>{formData.use2ndPrice === 'Yes' ? 'Yes' : 'No'}</span>
                  </label>

                  {/* VAT No */}
                  <label className="cm-label" htmlFor="cm-vat">VAT No</label>
                  <div className="cm-field">
                    <input
                      id="cm-vat"
                      type="text"
                      name="vatNo"
                      className="cm-input"
                      value={formData.vatNo}
                      onChange={handleChange}
                      placeholder="VAT Number"
                    />
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Action Buttons */}
          <div className="cm-actions">
            <button
              type="button"
              className="cm-btn cm-btn-save"
              onClick={handleSave}
              disabled={isSaving}
              title={isExisting ? 'Save changes to this customer' : 'Save as a new customer'}
            >
              <CmIcon name="save" size={14} /> {isSaving ? 'Saving...' : 'Save'}
            </button>
            <button type="button" className="cm-btn cm-btn-new" onClick={handleNew} title="Clear the form for a new customer">
              <CmIcon name="plus" size={14} /> New
            </button>
            <button
              type="button"
              className="cm-btn cm-btn-update"
              onClick={handleUpdate}
              disabled={!isExisting || isSaving}
              title={isExisting ? `Update ${formData.code}` : 'Select a customer to update'}
            >
              <CmIcon name="edit" size={14} /> Update
            </button>
            <button
              type="button"
              className="cm-btn cm-btn-delete"
              onClick={handleDelete}
              disabled={!isExisting}
              title={isExisting ? `Delete ${formData.code}` : 'Select a customer to delete'}
            >
              <CmIcon name="trash" size={14} /> Delete
            </button>
            <button type="button" className="cm-btn cm-btn-cancel" onClick={handleCancel} title="Discard unsaved changes">
              <CmIcon name="x" size={14} /> Cancel
            </button>
            <span className="cm-keys">
              <kbd>F2</kbd> Find customer &nbsp;&middot;&nbsp; <kbd>Enter</kbd> Next field
            </span>
          </div>

          {/* Customer Directory */}
          <section className="cm-directory">
            <div className="cm-directory-head">
              <div className="cm-directory-title">
                <CmIcon name="list" size={14} />
                <span>Customer Directory</span>
                <span className="cm-count">
                  {tableSearch.trim()
                    ? `${filteredTableCustomers.length} of ${customersList.length} records`
                    : `${customersList.length} records`}
                </span>
              </div>
              <div className="cm-search">
                <CmIcon name="search" size={14} />
                <input
                  type="text"
                  placeholder="Search by code, name or telephone..."
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  aria-label="Search customers"
                />
                {tableSearch && (
                  <button type="button" aria-label="Clear search" onClick={() => setTableSearch('')}>
                    &#x2715;
                  </button>
                )}
              </div>
            </div>

            <div className="cm-table-viewport">
              <table className="cm-table">
                <thead>
                  <tr>
                    <th className="cm-c">#</th>
                    <th>Code</th>
                    <th>Name</th>
                    <th>Telephone No</th>
                    <th>Category</th>
                    <th className="cm-r">Credit Limit</th>
                    <th className="cm-r">Due Amount</th>
                    <th className="cm-r">Discount %</th>
                    <th>Route</th>
                    <th className="cm-c">Use 2nd Price</th>
                    <th>VAT No</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTableCustomers.length === 0 ? (
                    <tr className="cm-empty-row">
                      <td colSpan="11">
                        {loading
                          ? 'Loading customers...'
                          : tableSearch.trim()
                            ? `No customer matches "${tableSearch.trim()}"`
                            : 'No customer records found'}
                      </td>
                    </tr>
                  ) : (
                    filteredTableCustomers.map((cust, idx) => {
                      const isSelected = isExisting ? cust._id === formData._id : false;
                      const due = Number(cust.dueAmount || 0);
                      const uses2nd = cust.use2ndPrice === 'Yes' || cust.use2ndPrice === true || cust.use2Price === 1;
                      return (
                        <tr
                          key={cust._id || cust.code || idx}
                          className={isSelected ? 'cm-selected' : ''}
                          onClick={() => handleSelectCustomer(cust)}
                          aria-selected={isSelected}
                        >
                          <td className="cm-c cm-muted">{idx + 1}</td>
                          <td className="cm-code-cell">{cust.code || cust.customerCode}</td>
                          <td className="cm-name-cell">
                            {cust.name}
                            {cust.storedName && <span className="cm-sys-tag cm-sys-tag-sm">System</span>}
                          </td>
                          <td>{cust.telephone1 || cust.telephone || '-'}</td>
                          <td>{cust.category || '-'}</td>
                          <td className="cm-r">{money(cust.creditLimit)}</td>
                          <td className={`cm-r ${due > 0 ? 'cm-due-cell' : ''}`}>{money(due)}</td>
                          <td className="cm-r">{Number(cust.discount || 0).toFixed(2)}%</td>
                          <td>{cust.route || '-'}</td>
                          <td className="cm-c">{uses2nd ? 'Yes' : 'No'}</td>
                          <td>{cust.vatNo || '-'}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </main>

      {/* Route / Category Master Modal */}
      {lookupModal && (
        <div className="cust-modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && closeLookupModal()}>
          <div className="cust-modal-window cust-lookup-window">
            <div className="cust-modal-titlebar">
              <span>{lookupModal === 'route' ? 'Route Master' : 'Customer Category Master'}</span>
              <button
                type="button"
                className="control-btn close"
                style={{ width: '24px', height: '20px' }}
                onClick={closeLookupModal}
              >
                &#x2715;
              </button>
            </div>
            <div className="cust-modal-body">
              <fieldset className="cust-lookup-fieldset">
                <legend>{lookupForm._id ? `Edit ${LOOKUP_LABEL[lookupModal]}` : `Add New ${LOOKUP_LABEL[lookupModal]}`}</legend>
                <div className="cust-lookup-row">
                  <label className="dotted-label-blue" htmlFor="cust-lookup-name">
                    {LOOKUP_LABEL[lookupModal]} Name <span className="cust-req">*</span>
                  </label>
                  <input
                    id="cust-lookup-name"
                    ref={lookupNameRef}
                    type="text"
                    maxLength={60}
                    className={`cust-input ${lookupError ? 'cust-input-invalid' : ''}`}
                    placeholder={lookupModal === 'route' ? 'e.g. Matara Route' : 'e.g. Fleet Customer'}
                    value={lookupForm.name}
                    onChange={(e) => {
                      setLookupForm((f) => ({ ...f, name: e.target.value }));
                      if (lookupError) setLookupError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        document.getElementById('cust-lookup-desc')?.focus();
                      }
                    }}
                  />
                </div>
                <div className="cust-lookup-row">
                  <label className="dotted-label-blue" htmlFor="cust-lookup-desc">Description</label>
                  <input
                    id="cust-lookup-desc"
                    type="text"
                    maxLength={200}
                    className="cust-input"
                    placeholder="Optional"
                    value={lookupForm.description}
                    onChange={(e) => setLookupForm((f) => ({ ...f, description: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        saveLookup();
                      }
                    }}
                  />
                </div>
                {lookupModal === 'category' && (
                  <div className="cust-lookup-row">
                    <span className="dotted-label-blue">Warranty Claim</span>
                    <label className="cust-lookup-check">
                      <input
                        type="checkbox"
                        checked={Boolean(lookupForm.warrantyEligible)}
                        onChange={(e) => setLookupForm((f) => ({ ...f, warrantyEligible: e.target.checked }))}
                      />
                      Customers in this category can make Warranty Claims
                    </label>
                  </div>
                )}
                {lookupError && <div className="cust-lookup-error">&#9888; {lookupError}</div>}
                <div className="cust-lookup-actions">
                  <button type="button" className="cust-btn-classic" onClick={clearLookupForm}>
                    {lookupForm._id ? 'Cancel Edit' : 'Clear'}
                  </button>
                  <button type="button" className="cust-btn-classic cust-btn-save" disabled={lookupSaving} onClick={saveLookup}>
                    {lookupSaving ? 'Saving...' : lookupForm._id ? 'Update' : 'Save'}
                  </button>
                </div>
              </fieldset>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <span className="dotted-label-blue" style={{ width: 'auto' }}>Search:</span>
                <input
                  type="text"
                  className="cust-input"
                  style={{ flex: 1, padding: '4px 8px' }}
                  placeholder={`Filter ${lookupModal === 'route' ? 'routes' : 'categories'}...`}
                  value={lookupSearch}
                  onChange={(e) => setLookupSearch(e.target.value)}
                />
              </div>

              <div className="modal-table-viewport cust-lookup-table">
                <table className="cust-data-table">
                  <thead>
                    <tr>
                      <th style={{ width: '35px', textAlign: 'center' }}>#</th>
                      <th>{LOOKUP_LABEL[lookupModal]} Name</th>
                      <th>Description</th>
                      {lookupModal === 'category' && <th style={{ width: '80px', textAlign: 'center' }}>Warranty</th>}
                      <th style={{ width: '85px', textAlign: 'right' }}>Customers</th>
                      <th style={{ width: '190px', textAlign: 'center' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lookups[lookupModal] === null ? (
                      <tr>
                        <td colSpan={lookupModal === 'category' ? 6 : 5} style={{ textAlign: 'center', padding: '20px', color: '#666' }}>Loading...</td>
                      </tr>
                    ) : lookupRows.length === 0 ? (
                      <tr>
                        <td colSpan={lookupModal === 'category' ? 6 : 5} style={{ textAlign: 'center', padding: '20px', color: '#666' }}>
                          No {lookupModal === 'route' ? 'routes' : 'categories'} found
                        </td>
                      </tr>
                    ) : (
                      lookupRows.map((row, idx) => {
                        const isCurrent = (formData[lookupModal] || '').toLowerCase() === row.name.toLowerCase();
                        const isEditing = row._id && String(row._id) === String(lookupForm._id);
                        return (
                          <tr
                            key={row._id || `ns-${row.name}`}
                            className={isEditing ? 'cust-lookup-editing' : isCurrent ? 'cust-lookup-current' : ''}
                            onDoubleClick={() => selectLookup(row.name)}
                            title="Double-click to select"
                          >
                            <td style={{ textAlign: 'center', color: '#666' }}>{idx + 1}</td>
                            <td style={{ fontWeight: 'bold', color: '#000080' }}>
                              {row.name}
                              {isCurrent && <span className="cust-lookup-tag">current</span>}
                            </td>
                            <td style={{ whiteSpace: 'normal' }}>
                              {row.notSaved ? <i style={{ color: '#8a6d00' }}>Used on customers, not in the list</i> : row.description || '-'}
                            </td>
                            {lookupModal === 'category' && (
                              <td style={{ textAlign: 'center' }}>
                                {row.warrantyEligible ? <span className="cust-warranty-tag">&#10003; Yes</span> : <span style={{ color: '#999' }}>-</span>}
                              </td>
                            )}
                            <td style={{ textAlign: 'right' }}>{row.customerCount || 0}</td>
                            <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                              <button
                                type="button"
                                className="cust-btn-classic cust-btn-mini"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  selectLookup(row.name);
                                }}
                              >
                                Select
                              </button>
                              <button
                                type="button"
                                className="cust-btn-classic cust-btn-mini"
                                disabled={!row._id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLookupForm({ _id: row._id, name: row.name, description: row.description || '', warrantyEligible: Boolean(row.warrantyEligible) });
                                  setLookupError('');
                                  setTimeout(() => lookupNameRef.current?.focus(), 30);
                                }}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                className="cust-btn-classic cust-btn-mini delete"
                                disabled={!row._id}
                                title={row.customerCount > 0 ? 'In use — cannot be deleted' : ''}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteLookup(row);
                                }}
                              >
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
            <div className="cust-modal-footer">
              <span className="cust-lookup-hint">
                Double-click a row or press Select to use it for this customer.
              </span>
              <button type="button" className="cust-btn-classic" onClick={closeLookupModal}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customer Search Modal */}
      {searchModal.isOpen && (
        <div className="cust-modal-overlay">
          <div className="cust-modal-window">
            <div className="cust-modal-titlebar">
              <span>Customer Search Lookup</span>
              <button
                type="button"
                className="control-btn close"
                style={{ width: '24px', height: '20px' }}
                onClick={() => setSearchModal({ isOpen: false, search: '' })}
              >
                &#x2715;
              </button>
            </div>
            <div className="cust-modal-body">
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <span className="dotted-label-blue" style={{ width: 'auto' }}>Search:</span>
                <input
                  type="text"
                  className="cust-input"
                  style={{ flex: 1, padding: '4px 8px' }}
                  placeholder="Type Code, Name, or Telephone Number..."
                  autoFocus
                  value={searchModal.search}
                  onChange={(e) => setSearchModal({ ...searchModal, search: e.target.value })}
                />
              </div>

              <div className="modal-table-viewport">
                <table className="cust-data-table">
                  <thead>
                    <tr>
                      <th style={{ width: '35px', textAlign: 'center' }}>#</th>
                      <th style={{ width: '110px' }}>Code</th>
                      <th>Customer Name</th>
                      <th style={{ width: '130px' }}>Telephone</th>
                      <th style={{ width: '130px' }}>Address</th>
                      <th style={{ width: '70px', textAlign: 'center' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {modalSearchResults.length === 0 ? (
                      <tr>
                        <td colSpan="6" style={{ textAlign: 'center', padding: '20px', color: '#666' }}>
                          No customers found
                        </td>
                      </tr>
                    ) : (
                      modalSearchResults.map((cust, idx) => (
                        <tr key={cust._id || cust.code} onClick={() => handleSelectCustomer(cust)}>
                          <td style={{ textAlign: 'center', color: '#666' }}>{idx + 1}</td>
                          <td style={{ fontWeight: 'bold', color: '#000080' }}>
                            {cust.code || cust.customerCode}
                          </td>
                          <td>{cust.name}</td>
                          <td>{cust.telephone1 || cust.telephone || '-'}</td>
                          <td>{cust.address || '-'}</td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              type="button"
                              className="cust-btn-classic"
                              style={{ height: '20px', minWidth: '50px', padding: '0 4px', fontSize: '11px' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectCustomer(cust);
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
            <div className="cust-modal-footer">
              <button
                type="button"
                className="cust-btn-classic"
                onClick={() => setSearchModal({ isOpen: false, search: '' })}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default CustomerMaster;
