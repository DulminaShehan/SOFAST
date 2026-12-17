import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import api from '../../services/api';
import './ClassicNavbar.css';

/**
 * ClassicNavbar Component
 * Standard Visual Basic 6 / Windows 95/XP ERP Menubar matching Customer Details.
 * Provides unified, bulletproof navigation across every tab in the system.
 */
function ClassicNavbar({ activeMenu = '', className = '' }) {
  const [activeDropdown, setActiveDropdown] = useState(null);
  const [paymentReminders, setPaymentReminders] = useState([]);
  const menuRef = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();
  const currentPath = (location.pathname || '').toLowerCase().replace(/\/+$/, '');
  const { currentUser, isAdmin, hasPermission, logout } = useAuth();

  const canViewAccounting = isAdmin || hasPermission('accounting');

  const fetchPaymentReminders = useCallback(async () => {
    if (!canViewAccounting) return;
    try {
      const res = await api.get('/have-to-pay/reminders');
      if (res.data?.success) {
        const list = res.data.data || [];
        const uniqueMap = new Map();
        for (const r of list) {
          if (!uniqueMap.has(r.grnNumber)) uniqueMap.set(r.grnNumber, r);
        }
        setPaymentReminders(Array.from(uniqueMap.values()));
      }
    } catch {
      // Ignore transient network errors in navbar
    }
  }, [canViewAccounting]);

  useEffect(() => {
    fetchPaymentReminders();
    const handler = () => fetchPaymentReminders();
    window.addEventListener('sofast:supplier-reminders-updated', handler);
    return () => window.removeEventListener('sofast:supplier-reminders-updated', handler);
  }, [fetchPaymentReminders]);

  const topMenuItems = [
    {
      id: 'master-files',
      label: 'Master Files',
      hasDropdown: true,
      defaultPath: '/management',
      permitted: isAdmin || hasPermission('item-master') || hasPermission('supplier-master') || hasPermission('customer-details') || hasPermission('alternative-product') || hasPermission('update-new-price'),
    },
    {
      id: 'stock-control',
      label: 'Stock Control System',
      hasDropdown: true,
      defaultPath: '/grn',
      permitted: isAdmin || hasPermission('grn') || hasPermission('good-return-note') || hasPermission('damage') || hasPermission('stock-adjustment') || hasPermission('gtn') || hasPermission('create-label'),
    },
    {
      id: 'sales-service',
      label: 'Sales and Service',
      hasDropdown: true,
      defaultPath: '/invoice',
      permitted: true,
    },
    {
      id: 'approvement',
      label: 'Approvement',
      hasDropdown: true,
      defaultPath: '/approvement',
      permitted: isAdmin || hasPermission('payment-voucher') || hasPermission('petty-cash') || hasPermission('leave-request') || hasPermission('grn-approval'),
    },
    {
      id: 'reports',
      label: 'Reports',
      hasDropdown: true,
      defaultPath: '/reports',
      permitted: isAdmin || hasPermission('reports'),
    },
    {
      id: 'accounting',
      label: 'Accounting',
      hasDropdown: true,
      defaultPath: '/have-to-pay',
      permitted: isAdmin || hasPermission('accounting'),
    },
    // Administration is strictly hidden from non-admin accounts
    ...(isAdmin
      ? [{ id: 'administration', label: 'Administration', hasDropdown: true, defaultPath: '/printer-setup', permitted: true }]
      : []),
  ].filter((item) => item.permitted !== false);

  const reportsDropdownItems = (isAdmin || hasPermission('reports'))
    ? [
        { id: 'reports-dashboard', label: '📊 Reports Dashboard', path: '/reports?tab=dashboard', badge: 'New' },
        { id: 'invoice-report', label: '🧾 Invoice Report (All Invoices)', path: '/reports?tab=invoices', badge: 'New' },
        { id: 'stock-report', label: '📋 Stock Report', path: '/reports?tab=stock_report', badge: 'New' },
        { id: 'manual-stock-report', label: '📦 Manual Stock Report', path: '/reports?tab=manual_stock', badge: 'New' },
        { id: 'daily-settlements', label: '💰 Daily Settlements Details', path: '/reports?tab=settlements' },
        { id: 'grn-report', label: '📥 Goods Received Notes (GRN)', path: '/reports?tab=grn' },
        { id: 'invoice-returns', label: '🔄 Invoice Returns Report', path: '/reports?tab=invoice_returns' },
        { id: 'daily-sales', label: '📈 Daily Sales & Profit Report', path: '/reports?tab=daily_sales' },
        { id: 'closing-stock', label: '📦 Closing Stock Report (170-Page Inventory)', path: '/reports?tab=closing_stock' },
        { id: 'alternative-products', label: '🔄 Alternative Products Report', path: '/reports?tab=alternative_products' },
        { id: 'supplier-purchases', label: '🚚 Supplier Wise Purchases', path: '/reports?tab=supplier_purchases' },
        { id: 'top-selling', label: '🔥 Top Selling Items Report', path: '/reports?tab=top_selling' },
        { id: 'non-moving', label: '⏳ Non Moving Inventory Report', path: '/reports?tab=non_moving' },
        { id: 'goods-return-notes', label: '↩️ Goods Return Notes (G.R.E.N.)', path: '/reports?tab=goods_return_notes' },
        { id: 'stock-adjustments-report', label: '🔧 Stock Adjustment Report', path: '/reports?tab=stock_adjustments', badge: 'New' },
        { id: 'purchase-order-report', label: '🛒 Purchase Order Report', path: '/reports?tab=purchase_order', badge: 'New' },
        { id: 'open-reports-center', label: '📊 Open Reports Center', path: '/reports', badge: 'Hub' },
      ]
    : [];

  // Master Files: exactly the five master forms. `paths` = every route that opens the form (for highlighting).
  const masterFilesDropdownItems = [
    { id: 'item-master', label: '📦 Item Master', path: '/item-master', permKey: 'item-master', paths: ['/item-master'] },
    { id: 'supplier-master', label: '🚚 Supplier Master', path: '/supplier-master', permKey: 'supplier-master', paths: ['/supplier-master'] },
    {
      id: 'customer-details',
      label: '👥 Customer Details',
      path: '/customer-details',
      permKey: 'customer-details',
      paths: ['/customer-details', '/customer-master', '/master-files/customer-details', '/master-files/customer-master'],
    },
    {
      id: 'alternative-product',
      label: '🔄 Alternative Product',
      path: '/alternative-product',
      permKey: 'alternative-product',
      paths: ['/alternative-product', '/master-files/alternative-product', '/master-file/alternative-product'],
    },
    {
      id: 'update-new-price',
      label: '💲 Update New Price',
      path: '/update-new-price',
      permKey: 'update-new-price',
      paths: ['/update-new-price', '/master-files/update-new-price'],
    },
  ].filter((item) => isAdmin || !item.permKey || hasPermission(item.permKey));
  const onMasterForm = masterFilesDropdownItems.some((item) => item.paths.includes(currentPath));

  const stockControlDropdownItems = [
    ...(isAdmin ? [{ id: 'stock-control-hub', label: '📦 Stock Control (Overview)', path: '/grn', badge: 'Hub' }] : []),
    { id: 'good-receive-note', label: '📥 Good Receive Note (GRN)', path: '/grn', permKey: 'grn' },
    { id: 'good-return-note', label: '↩️ Good Return Note (GREN)', path: '/good-return-note', permKey: 'good-return-note' },
    { id: 'damage', label: '⚠️ Damage', path: '/damage', permKey: 'damage' },
    { id: 'stock-adjustment', label: '🔧 Stock Adjustment', path: '/stock-adjustment', permKey: 'stock-adjustment' },
    { id: 'gtn', label: '🔀 Good Transfer Note (GTN)', path: '/gtn', permKey: 'gtn' },
    { id: 'create-label', label: '🏷️ Create Label', path: '/create-label', permKey: 'create-label' },
  ].filter((item) => isAdmin || !item.permKey || hasPermission(item.permKey));

  const salesServiceDropdownItems = [
    ...(isAdmin ? [{ id: 'sales-service-hub', label: '🧾 Sales & Service (Overview)', path: '/invoice', badge: 'Hub' }] : []),
    { id: 'create-invoice', label: '🧾 Create Invoice', path: '/invoice', permKey: 'invoice' },
    { id: 'estimate', label: '📝 Estimate', path: '/estimate', permKey: 'estimate' },
    { id: 'manual-invoice', label: '📝 Manual Invoice', path: '/manual-invoice', permKey: 'invoice' },
    { id: 'settlement-invoice', label: '💰 Settlement Invoice', path: '/settlement-invoice', permKey: 'settlement-invoice' },
    { id: 'remaining-balance', label: '⚖️ Remaining Balance', path: '/remaining-balance', permKey: 'remaining-balance' },
    { id: 'warranty-claim', label: '🛡️ Warranty Claim', path: '/warranty-claim', permKey: 'warranty-claim' },
  ].filter((item) => isAdmin || !item.permKey || hasPermission(item.permKey));

  const approvementDropdownItems = [
    ...(isAdmin ? [{ id: 'approvement-hub', label: '🛡️ Approvement System (Overview)', path: '/approvement', badge: 'Hub' }] : []),
    { id: 'payment-voucher', label: '💳 Payment Voucher', path: '/payment-voucher', permKey: 'payment-voucher' },
    { id: 'petty-cash', label: '💵 Petty Cash', path: '/petty-cash', permKey: 'petty-cash' },
    { id: 'leave-request', label: '📝 Leave Request', path: '/leave-request', permKey: 'leave-request' },
    { id: 'grn-approval', label: '📋 GRN Approval (A-GRN)', path: '/grn-approval', permKey: 'grn-approval', badge: 'New' },
    ...(isAdmin
      ? [{ id: 'receive-inbox', label: '📥 Admin Receive Inbox', path: '/receive-inbox', badge: 'Admin' }]
      : []),
  ].filter((item) => isAdmin || !item.permKey || hasPermission(item.permKey));

  const accountingDropdownItems = (isAdmin || hasPermission('accounting'))
    ? [
        { id: 'have-to-pay', label: '💳 Have to Pay (Supplier GRN Payables)', path: '/have-to-pay', badge: 'New' },
        { id: 'accounting-hub', label: '📘 Accounting Overview', path: '/management', badge: 'Hub' },
      ]
    : [];

  // Administration dropdown is strictly empty for non-admin accounts
  const administrationDropdownItems = isAdmin
    ? [
        { id: 'printer-setup', label: '🖨️ Printer Setup', path: '/printer-setup' },
        { id: 'new-user', label: '👤 New User & Permissions', path: '/new-user', badge: 'Admin' },
        { id: 'company-details', label: '🏢 Details (Company Info)', path: '/administration/details', badge: 'Admin' },
      ]
    : [];

  // Close dropdown on outside click or Escape key
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setActiveDropdown(null);
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setActiveDropdown(null);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleTopMenuClick = (item) => {
    if (item.hasDropdown) {
      if (activeDropdown === item.id) {
        // If clicking again on the open dropdown header, navigate to default screen
        setActiveDropdown(null);
        if (item.defaultPath) {
          navigate(item.defaultPath);
        }
      } else {
        setActiveDropdown(item.id);
      }
    } else if (item.path) {
      setActiveDropdown(null);
      navigate(item.path);
    }
  };

  const handleDropdownItemClick = (path) => {
    setActiveDropdown(null);
    if (path) {
      navigate(path);
    }
  };

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <nav className={`cust-menubar-container ${className}`} ref={menuRef} aria-label="SOFAST Application Navigation">
      <div className="cust-menubar-left">
        <ul className="cust-menubar" role="menubar">
          {topMenuItems.map((item) => {
            const isItemActive =
              activeMenu === item.id || activeDropdown === item.id || (item.id === 'master-files' && onMasterForm);
            return (
              <li key={item.id} className="cust-menubar-item" role="none">
                <button
                  type="button"
                  className={`cust-menubar-button ${isItemActive ? 'active' : ''} ${
                    activeDropdown === item.id ? 'dropdown-open' : ''
                  }`}
                  role="menuitem"
                  aria-haspopup={item.hasDropdown ? 'true' : 'false'}
                  aria-expanded={activeDropdown === item.id}
                  onClick={() => handleTopMenuClick(item)}
                  title={item.hasDropdown ? `Click to open menu, or click again to go to ${item.label}` : item.label}
                >
                  {item.label}
                </button>

                {/* 1. Master Files Dropdown */}
                {item.id === 'master-files' && activeDropdown === 'master-files' && (
                  <ul className="cust-dropdown-menu" role="menu">
                    {masterFilesDropdownItems.map((dropItem) => (
                      <li key={dropItem.id} className="cust-dropdown-entry" role="none">
                        <button
                          type="button"
                          className={`cust-dropdown-item-btn ${dropItem.paths.includes(currentPath) ? 'selected' : ''}`}
                          role="menuitem"
                          aria-current={dropItem.paths.includes(currentPath) ? 'page' : undefined}
                          onClick={() => handleDropdownItemClick(dropItem.path)}
                        >
                          <span className="cust-dropdown-item-left">{dropItem.label}</span>
                          {dropItem.badge && (
                            <span className={`cust-dropdown-badge ${dropItem.badge === 'Hub' ? 'hub-badge' : ''}`}>
                              {dropItem.badge}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {/* 2. Stock Control System Dropdown */}
                {item.id === 'stock-control' && activeDropdown === 'stock-control' && (
                  <ul className="cust-dropdown-menu" role="menu">
                    {stockControlDropdownItems.map((dropItem) => (
                      <li key={dropItem.id} className="cust-dropdown-entry" role="none">
                        <button
                          type="button"
                          className="cust-dropdown-item-btn"
                          role="menuitem"
                          onClick={() => handleDropdownItemClick(dropItem.path)}
                        >
                          <span className="cust-dropdown-item-left">{dropItem.label}</span>
                          {dropItem.badge && (
                            <span className={`cust-dropdown-badge ${dropItem.badge === 'Hub' ? 'hub-badge' : ''}`}>
                              {dropItem.badge}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {/* 3. Sales and Service Dropdown */}
                {item.id === 'sales-service' && activeDropdown === 'sales-service' && (
                  <ul className="cust-dropdown-menu" role="menu">
                    {salesServiceDropdownItems.map((dropItem) => (
                      <li key={dropItem.id} className="cust-dropdown-entry" role="none">
                        <button
                          type="button"
                          className="cust-dropdown-item-btn"
                          role="menuitem"
                          onClick={() => handleDropdownItemClick(dropItem.path)}
                        >
                          <span className="cust-dropdown-item-left">{dropItem.label}</span>
                          {dropItem.badge && (
                            <span className={`cust-dropdown-badge ${dropItem.badge === 'Hub' ? 'hub-badge' : ''}`}>
                              {dropItem.badge}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {/* 4. Approvement Dropdown */}
                {item.id === 'approvement' && activeDropdown === 'approvement' && (
                  <ul className="cust-dropdown-menu" role="menu">
                    {approvementDropdownItems.map((dropItem) => (
                      <li key={dropItem.id} className="cust-dropdown-entry" role="none">
                        <button
                          type="button"
                          className="cust-dropdown-item-btn"
                          role="menuitem"
                          onClick={() => handleDropdownItemClick(dropItem.path)}
                        >
                          <span className="cust-dropdown-item-left">{dropItem.label}</span>
                          {dropItem.badge && (
                            <span className={`cust-dropdown-badge ${dropItem.badge === 'Admin' ? 'admin-badge' : 'hub-badge'}`}>
                              {dropItem.badge}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {/* 5. Reports Dropdown */}
                {item.id === 'reports' && activeDropdown === 'reports' && (
                  <ul className="cust-dropdown-menu" role="menu" style={{ minWidth: '320px' }}>
                    {reportsDropdownItems.map((dropItem) => (
                      <li key={dropItem.id} className="cust-dropdown-entry" role="none">
                        <button
                          type="button"
                          className="cust-dropdown-item-btn"
                          role="menuitem"
                          onClick={() => handleDropdownItemClick(dropItem.path)}
                        >
                          <span className="cust-dropdown-item-left">{dropItem.label}</span>
                          {dropItem.badge && (
                            <span className={`cust-dropdown-badge ${dropItem.badge === 'New' ? 'admin-badge' : 'hub-badge'}`}>
                              {dropItem.badge}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {/* 5b. Accounting Dropdown */}
                {item.id === 'accounting' && activeDropdown === 'accounting' && (
                  <ul className="cust-dropdown-menu" role="menu" style={{ minWidth: '290px' }}>
                    {accountingDropdownItems.map((dropItem) => (
                      <li key={dropItem.id} className="cust-dropdown-entry" role="none">
                        <button
                          type="button"
                          className={`cust-dropdown-item-btn ${currentPath === dropItem.path ? 'selected' : ''}`}
                          role="menuitem"
                          onClick={() => handleDropdownItemClick(dropItem.path)}
                        >
                          <span className="cust-dropdown-item-left">{dropItem.label}</span>
                          {dropItem.badge && (
                            <span className={`cust-dropdown-badge ${dropItem.badge === 'New' ? 'admin-badge' : 'hub-badge'}`}>
                              {dropItem.badge}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {/* 6. Administration Dropdown */}
                {item.id === 'administration' && activeDropdown === 'administration' && (
                  <ul className="cust-dropdown-menu" role="menu">
                    {administrationDropdownItems.map((dropItem) => (
                      <li key={dropItem.id} className="cust-dropdown-entry" role="none">
                        <button
                          type="button"
                          className="cust-dropdown-item-btn"
                          role="menuitem"
                          onClick={() => handleDropdownItemClick(dropItem.path)}
                        >
                          <span className="cust-dropdown-item-left">{dropItem.label}</span>
                          {dropItem.badge && (
                            <span className="cust-dropdown-badge admin-badge">{dropItem.badge}</span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* Right side: Supplier Payment Reminders, User info & Logout */}
      <div className="cust-menubar-right">
        {canViewAccounting && paymentReminders.length > 0 && (
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() =>
                setActiveDropdown((prev) => (prev === 'reminders' ? null : 'reminders'))
              }
              style={{
                background: paymentReminders.some((r) => r.isOverdue) ? '#dc2626' : '#ea580c',
                color: '#ffffff',
                border: '1px solid rgba(255,255,255,0.45)',
                borderRadius: '3px',
                padding: '3px 9px',
                fontSize: '11px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
              title="Supplier Payment Reminders (Due within 5 days or Overdue)"
            >
              🔔 Due ({paymentReminders.length})
            </button>
            {activeDropdown === 'reminders' && (
              <div
                className="cust-dropdown-menu"
                style={{
                  right: 0,
                  left: 'auto',
                  minWidth: '340px',
                  maxHeight: '300px',
                  overflowY: 'auto',
                  padding: '6px',
                }}
              >
                <div
                  style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    color: '#0b3a75',
                    padding: '4px 6px',
                    borderBottom: '1px solid #cbd5e1',
                    marginBottom: '4px',
                  }}
                >
                  Supplier Payment Reminder ({paymentReminders.length})
                </div>
                {paymentReminders.map((rem) => (
                  <button
                    key={rem.id}
                    type="button"
                    className="cust-dropdown-item-btn"
                    style={{
                      display: 'block',
                      textAlign: 'left',
                      whiteSpace: 'normal',
                      padding: '6px 8px',
                      borderBottom: '1px solid #e2e8f0',
                      background: rem.isOverdue ? '#fef2f2' : '#fff7ed',
                    }}
                    onClick={() => handleDropdownItemClick('/have-to-pay')}
                  >
                    <div style={{ fontWeight: 700, fontSize: '11px', color: rem.isOverdue ? '#b91c1c' : '#9a3412' }}>
                      {rem.message}
                    </div>
                    <div style={{ fontSize: '10px', color: '#475569', marginTop: '2px' }}>
                      GRN: {rem.grnNumber} | Due: {rem.supplierPaymentDueDate}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {currentUser && (
          <div className="cust-user-pill">
            <span>👤</span>
            <span style={{ fontWeight: 600 }}>{currentUser.username}</span>
            <span className={`cust-user-role-badge ${isAdmin ? 'admin' : 'user'}`}>
              {isAdmin ? 'ADMIN' : 'USER'}
            </span>
          </div>
        )}
        <button
          type="button"
          className="cust-logout-btn"
          onClick={handleLogout}
          title="Sign out of SOFAST system"
        >
          Logout
        </button>
      </div>
    </nav>
  );
}

export default ClassicNavbar;
