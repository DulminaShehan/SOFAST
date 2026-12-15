import mongoose from 'mongoose';
import Invoice from '../models/Invoice.js';
import Settlement from '../models/Settlement.js';
import InvoiceReturn from '../models/InvoiceReturn.js';
import Customer from '../models/Customer.js';
import WarrantyClaim, { WARRANTY_CLAIM_STATUSES } from '../models/WarrantyClaim.js';
import WarrantyPayment, { CHEQUE_REALIZATION_STATUSES } from '../models/WarrantyPayment.js';
import { getWarrantyCategories, categoryKey } from './customerLookupController.js';
import { isDailySalesName, displayCustomerName } from '../utils/dailySales.js';

/**
 * Warranty Claim & Warranty Cheque Payment
 *
 * Rules:
 *  - Every claim is linked to a valid original Sales Invoice (never modified here).
 *  - New claims are made for a registered customer whose Customer Master Category is
 *    marked "Warranty Claim" (Category Master), and only on that customer's own invoices.
 *    Daily Sales (the former Walk-in Customer) is never a warranty customer.
 *  - Warranty receivables are separate from the customer's normal credit balance:
 *    nothing here touches invoices, settlements, customer balances or stock.
 *  - Only Approved / Partially Paid / Fully Paid claims count as receivable.
 *    Outstanding = Approved Amount − Amount Received (non-returned cheques).
 *  - Cheque payments can never exceed the outstanding balance (atomic check),
 *    the same cheque (bank + number) cannot be recorded twice on a claim,
 *    and payments are never deleted (a bounced cheque is marked 'Returned').
 */

const APPROVED_STATUSES = ['Approved', 'Partially Paid', 'Fully Paid'];
const EDITABLE_STATUSES = ['Draft', 'Submitted', 'Pending'];
const OPEN_STATUSES = ['Draft', 'Submitted', 'Pending'];
const EPS = 0.005;

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const userOf = (req) =>
  String(req.headers['x-username'] || req.user?.username || '').trim() || 'Admin';

const outstandingOf = (claim) =>
  APPROVED_STATUSES.includes(claim.status)
    ? Math.max(0, round2((claim.approvedAmount || 0) - (claim.amountReceived || 0)))
    : 0;

// Status that follows from the payments (only for approved claims)
const paymentStatusOf = (approvedAmount, amountReceived) => {
  if (amountReceived <= EPS) return 'Approved';
  if (amountReceived < approvedAmount - EPS) return 'Partially Paid';
  return 'Fully Paid';
};

const withComputed = (claim) => ({
  ...claim,
  outstandingBalance: outstandingOf(claim),
  pendingRealization: Math.max(0, round2((claim.amountReceived || 0) - (claim.amountRealized || 0))),
});

const parseDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
};

// ---------- numbering ----------
const nextNumber = async (Model, field, prefix) => {
  const docs = await Model.find({}, { [field]: 1, no: 1 }).lean();
  let max = 0;
  docs.forEach((d) => {
    const m = String(d[field] || '').match(new RegExp(`^${prefix}-(\\d+)$`, 'i'));
    const n = m ? parseInt(m[1], 10) : Number(d.no) || 0;
    if (n > max && n < 10000000) max = n;
  });
  const no = max + 1;
  return { no, number: `${prefix}-${String(no).padStart(4, '0')}` };
};

// ---------- invoice helpers ----------
const findInvoice = async (ref) => {
  const trimmed = String(ref || '').trim();
  if (!trimmed) return null;
  if (mongoose.Types.ObjectId.isValid(trimmed) && trimmed.length === 24) {
    const byId = await Invoice.findById(trimmed).lean();
    if (byId) return byId;
  }
  const padded = /^\d{1,4}$/.test(trimmed) ? trimmed.padStart(4, '0') : trimmed;
  const numVal = parseInt(trimmed, 10);
  return Invoice.findOne({
    $or: [
      { invoiceNumber: trimmed },
      { invoiceNumber: padded },
      { invoiceNumber: new RegExp(`^${escapeRegex(trimmed)}$`, 'i') },
      ...(isNaN(numVal) || !/^\d+$/.test(trimmed) ? [] : [{ no: numVal }]),
    ],
  }).lean();
};

const invoiceLineKey = (li, idx) => (li && li._id ? String(li._id) : `idx-${idx}`);

const normalizeInvoiceLines = (invoice) =>
  (Array.isArray(invoice.lineItems) ? invoice.lineItems : []).map((li, idx) => {
    const qty = Number(li.quantity !== undefined ? li.quantity : li.qty || 0);
    const netPrice = Number(li.price ?? li.unitPrice ?? li.rate ?? 0);
    // The bill stores the discounted unit price in price/unitPrice and the original
    // selling price in rate: show the original price so Price x Qty - Discount = Total.
    const rate = Number(li.rate || 0);
    const price = rate > netPrice ? rate : netPrice;
    const value = Number(li.value ?? li.total ?? li.finalPrice ?? qty * netPrice);
    const gross = round2(qty * price);
    const discount =
      Number(li.discountAmount) > 0
        ? round2(li.discountAmount)
        : Math.max(0, round2(gross - value));
    return {
      invoiceLineId: invoiceLineKey(li, idx),
      itemCode: li.itemCode || li.code || '',
      description: li.description || '',
      invoiceQty: qty,
      sellingPrice: price,
      discount,
      discountPercentage: Number(li.discountPercentage || 0),
      lineValue: round2(value),
      netUnitPrice: qty > 0 ? round2(value / qty) : price,
      returnedQty: Number(li.returnedQuantity || 0),
      isService: Boolean(li.isService),
    };
  });

const isCancelledInvoice = (inv) => /cancel|void|deleted/i.test(String(inv.status || ''));

/**
 * Read-only payment position of an invoice, taken from the saved records:
 *  - Original total   = the invoice's saved net total (never recalculated)
 *  - Paid at sale     = amount applied when the bill was made (min of customer paid, total)
 *  - Settlements      = invoicesettlements rows for this invoice (amount applied)
 *  - Returns          = invoice_returns rows (COMPLETED) for this invoice
 *  - Outstanding      = Total − Paid at sale − Settlements − Returns (+ cash refunded on returns)
 *  - recordedDue      = the invoice's saved dueAmount (summed for the customer balance);
 *                       when it disagrees with the records above, reconciles = false.
 * Nothing is written.
 */
const SETTLEMENT_FIELDS = { receiptNo: 1, date: 1, method: 1, amount: 1, chequeNo: 1, bank: 1, invoiceNumber: 1, invoiceNo: 1, invoiceId: 1 };
const RETURN_FIELDS = {
  returnNumber: 1, date: 1, totalRefundAmount: 1, balanceAdjusted: 1, refundPaid: 1, totalReturnedQuantity: 1,
  originalInvoiceNumber: 1, originalInvoiceId: 1,
};

const invoiceBillPosition = async (invoice) => {
  const invNum = String(invoice.invoiceNumber || '').trim();
  const numRx = new RegExp(`^${escapeRegex(invNum)}$`, 'i');
  const keys = [invNum];
  if (invoice.no !== undefined && invoice.no !== null) keys.push(String(invoice.no));

  const [settlements, returns] = await Promise.all([
    Settlement.find(
      { $or: [{ invoiceNumber: { $in: keys } }, { invoiceNo: { $in: keys } }, { invoiceNumber: numRx }, ...(invoice._id ? [{ invoiceId: invoice._id }] : [])] },
      SETTLEMENT_FIELDS
    )
      .sort({ date: 1, no: 1 })
      .lean(),
    InvoiceReturn.find(
      {
        $or: [{ originalInvoiceNumber: numRx }, ...(invoice._id ? [{ originalInvoiceId: invoice._id }] : [])],
        status: { $ne: 'CANCELLED' },
      },
      RETURN_FIELDS
    )
      .sort({ date: 1 })
      .lean(),
  ]);
  return computeBillPosition(invoice, settlements, returns);
};

/** Same as invoiceBillPosition for many invoices, with two queries in total. */
const billPositionsFor = async (invoices) => {
  if (!invoices.length) return [];
  const keys = new Set();
  const ids = [];
  invoices.forEach((inv) => {
    const n = String(inv.invoiceNumber || '').trim();
    if (n) [n, n.toUpperCase(), n.toLowerCase()].forEach((k) => keys.add(k));
    if (inv.no !== undefined && inv.no !== null) keys.add(String(inv.no));
    if (inv._id) ids.push(inv._id);
  });
  const keyList = [...keys];
  const [settlements, returns] = await Promise.all([
    Settlement.find(
      { $or: [{ invoiceNumber: { $in: keyList } }, { invoiceNo: { $in: keyList } }, { invoiceId: { $in: ids } }] },
      SETTLEMENT_FIELDS
    )
      .sort({ date: 1, no: 1 })
      .lean(),
    InvoiceReturn.find(
      { $or: [{ originalInvoiceNumber: { $in: keyList } }, { originalInvoiceId: { $in: ids } }], status: { $ne: 'CANCELLED' } },
      RETURN_FIELDS
    )
      .sort({ date: 1 })
      .lean(),
  ]);
  const low = (v) => String(v ?? '').trim().toLowerCase();
  return invoices.map((inv) => {
    const n = low(inv.invoiceNumber);
    const no = inv.no !== undefined && inv.no !== null ? String(inv.no) : null;
    const id = inv._id ? String(inv._id) : null;
    const mine = (num, alt, ref) =>
      (n && (low(num) === n || low(alt) === n)) ||
      (no && (String(num ?? '') === no || String(alt ?? '') === no)) ||
      (id && ref && String(ref) === id);
    return computeBillPosition(
      inv,
      settlements.filter((s) => mine(s.invoiceNumber, s.invoiceNo, s.invoiceId)),
      returns.filter((r) => (n && low(r.originalInvoiceNumber) === n) || (id && r.originalInvoiceId && String(r.originalInvoiceId) === id))
    );
  });
};

const computeBillPosition = (invoice, settlements, returns) => {
  const invoiceTotal = round2(invoice.netTotal ?? invoice.amountToPay ?? invoice.value ?? 0);
  const settlementPayments = round2(settlements.reduce((s, x) => s + (Number(x.amount) || 0), 0));

  // Paid at the time of sale. Settlements later overwrite invoice.paidAmount, so prefer
  // customerPaidAmount (written only when the bill is saved), capped at the bill total.
  let paidAtSale = 0;
  if (invoice.customerPaidAmount !== undefined && invoice.customerPaidAmount !== null) {
    paidAtSale = Math.min(Number(invoice.customerPaidAmount) || 0, invoiceTotal);
  } else if (settlements.length === 0) {
    paidAtSale = Math.min(Number(invoice.paidAmount ?? invoice.amountReceived ?? 0) || 0, invoiceTotal);
  }
  paidAtSale = Math.max(0, round2(paidAtSale));

  const totalPaid = round2(paidAtSale + settlementPayments);
  const totalReturns = returns.length
    ? round2(returns.reduce((s, r) => s + (Number(r.totalRefundAmount) || 0), 0))
    : round2(invoice.totalReturnedAmount || 0);
  const returnsRefunded = round2(returns.reduce((s, r) => s + (Number(r.refundPaid) || 0), 0));

  const cancelled = isCancelledInvoice(invoice);
  const hasDue = invoice.dueAmount !== undefined && invoice.dueAmount !== null && !isNaN(Number(invoice.dueAmount));
  const recordedDue = hasDue ? Math.max(0, round2(invoice.dueAmount)) : null;
  // Total − every payment − returns credited to the bill (a return refunded in cash
  // gives that money back, so it does not reduce what is still owed).
  const derived = Math.max(0, round2(invoiceTotal - totalPaid - totalReturns + returnsRefunded));
  const outstanding = cancelled ? 0 : derived;

  let paymentStatus = 'Unpaid';
  if (cancelled) paymentStatus = 'Cancelled';
  else if (outstanding <= EPS) paymentStatus = 'Fully Paid';
  else if (totalPaid > EPS || totalReturns > EPS) paymentStatus = 'Partially Paid';

  return {
    subTotal: round2(invoice.subTotal || 0),
    totalDiscount: round2(invoice.totalDiscount || 0),
    specialDiscount: round2(invoice.specialDiscount || 0),
    invoiceTotal,
    paidAtSale,
    settlementPayments,
    totalPaid,
    totalReturns,
    returnsRefunded,
    outstanding,
    recordedDue: cancelled ? 0 : recordedDue,
    reconciles: cancelled || recordedDue === null || Math.abs(recordedDue - outstanding) <= 0.01,
    paymentStatus,
    isHold: Boolean(invoice.isHold),
    paymentMethod: invoice.paymentMethod || invoice.paidBy || '',
    settlements: settlements.map((s) => ({
      receiptNo: s.receiptNo,
      date: s.date,
      method: s.method,
      amount: round2(s.amount),
      chequeNo: s.chequeNo || '',
      bank: s.bank || '',
    })),
    returns: returns.map((r) => ({
      returnNumber: r.returnNumber,
      date: r.date,
      qty: Number(r.totalReturnedQuantity || 0),
      amount: round2(r.totalRefundAmount),
      refundPaid: round2(r.refundPaid),
    })),
  };
};

// ---------- warranty customers ----------
const codeRx = (code) => new RegExp(`^\\s*${escapeRegex(String(code || '').trim())}\\s*$`, 'i');
const customerCodeOf = (c) => String(c?.code || c?.customerCode || '').trim();
const invoiceCustomerCode = (inv) => String(inv?.customerCode || inv?.cuscode || '').trim();
const sameCode = (a, b) => Boolean(a) && Boolean(b) && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const telephoneOf = (c) =>
  c?.telephone || c?.telephone1 || (Array.isArray(c?.telephoneNumbers) && c.telephoneNumbers[0]) || c?.telephone2 || '';

/** Daily Sales is never a warranty customer, whatever its category. */
const isWarrantyCustomer = (customer, categories) =>
  Boolean(customer) &&
  !isDailySalesName(customer.name) &&
  categories.some((c) => c.key === categoryKey(customer.category));

const customerBrief = (c) => ({
  _id: c._id,
  code: customerCodeOf(c),
  name: c.name || '',
  telephone: telephoneOf(c),
  category: String(c.category || '').replace(/\s+/g, ' ').trim(),
  route: c.route || '',
  address: c.address || '',
  vehicleNo: c.vehicleNo || '',
});

const findCustomerByCode = (code) =>
  Customer.findOne({ $or: [{ code: codeRx(code) }, { customerCode: codeRx(code) }] }).lean();

const notWarrantyCustomerMessage = (customer, categories) => {
  if (isDailySalesName(customer.name)) {
    return `${displayCustomerName(customer.name)} (${customerCodeOf(customer)}) is not a registered warranty customer`;
  }
  const allowed = categories.map((c) => c.name).join(', ') || 'none set';
  return (
    `${customer.name} (${customerCodeOf(customer)}) is in category '${customer.category || 'none'}', which is not a Warranty Claim category. ` +
    `Warranty Claim categories: ${allowed}. Mark a category in Customer Master → Category (...).`
  );
};

// Qty already claimed per invoice line on other active (non-rejected) claims
const claimedQtyByLine = async (invoiceNumber, excludeClaimId) => {
  const q = { invoiceNumber, status: { $ne: 'Rejected' } };
  if (excludeClaimId) q._id = { $ne: excludeClaimId };
  const claims = await WarrantyClaim.find(q, { lineItems: 1, claimNumber: 1 }).lean();
  const map = {};
  claims.forEach((c) =>
    (c.lineItems || []).forEach((l) => {
      const k = l.invoiceLineId || l.itemCode;
      map[k] = round2((map[k] || 0) + Number(l.claimQty || 0));
    })
  );
  return { map, claims: claims.map((c) => c.claimNumber) };
};

const findClaim = async (ref) => {
  const s = String(ref || '').trim();
  if (!s) return null;
  if (mongoose.Types.ObjectId.isValid(s) && s.length === 24) {
    const c = await WarrantyClaim.findById(s);
    if (c) return c;
  }
  return WarrantyClaim.findOne({ claimNumber: new RegExp(`^${escapeRegex(s)}$`, 'i') });
};

// Validate header + lines against the invoice. Returns { error } or { data }.
// requireCustomer: new claims must name a warranty customer that owns the invoice.
const buildClaimData = async (body, excludeClaimId, { requireCustomer = false } = {}) => {
  const invoice = await findInvoice(body.invoiceNumber || body.invoiceId);
  if (!invoice) return { error: [404, `Original invoice '${body.invoiceNumber || ''}' not found`] };
  if (isCancelledInvoice(invoice)) {
    return { error: [400, `Invoice ${invoice.invoiceNumber} is cancelled — a warranty claim cannot be made on it`] };
  }

  let customer = null;
  const selectedCode = String(body.customerCode || '').trim();
  if (requireCustomer) {
    if (!selectedCode) return { error: [400, 'Select the warranty customer first'] };
    customer = await findCustomerByCode(selectedCode);
    if (!customer) return { error: [404, `Customer '${selectedCode}' not found`] };
    const categories = await getWarrantyCategories();
    if (!isWarrantyCustomer(customer, categories)) return { error: [400, notWarrantyCustomerMessage(customer, categories)] };
  }
  if (selectedCode && !sameCode(invoiceCustomerCode(invoice), selectedCode)) {
    return {
      error: [
        400,
        `Invoice ${invoice.invoiceNumber} does not belong to customer ${selectedCode}` +
          ` (it was billed to ${invoiceCustomerCode(invoice) ? invoiceCustomerCode(invoice) + ' – ' : ''}${displayCustomerName(invoice.customerName || invoice.cusname)})`,
      ],
    };
  }

  const warrantyCompany = String(body.warrantyCompany || '').trim();
  if (!warrantyCompany) return { error: [400, 'Warranty company name is required'] };

  const date = parseDate(body.date) || new Date();
  const invLines = normalizeInvoiceLines(invoice);
  const { map: claimedMap } = await claimedQtyByLine(invoice.invoiceNumber, excludeClaimId);

  const rows = Array.isArray(body.lineItems) ? body.lineItems : [];
  if (rows.length === 0) return { error: [400, 'Select at least one invoice item for the warranty claim'] };

  const seen = new Set();
  const lines = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const inv =
      invLines.find((l) => r.invoiceLineId && l.invoiceLineId === String(r.invoiceLineId)) ||
      invLines.find((l) => !r.invoiceLineId && l.itemCode.toLowerCase() === String(r.itemCode || '').toLowerCase());
    if (!inv) {
      return { error: [400, `Row ${i + 1}: item '${r.itemCode || ''}' is not on invoice ${invoice.invoiceNumber}`] };
    }
    if (seen.has(inv.invoiceLineId)) {
      return { error: [400, `Row ${i + 1}: item '${inv.itemCode}' is selected twice`] };
    }
    seen.add(inv.invoiceLineId);

    const claimQty = round2(r.claimQty);
    if (!(claimQty > 0)) return { error: [400, `Row ${i + 1} (${inv.itemCode}): claim quantity must be greater than zero`] };
    const already = claimedMap[inv.invoiceLineId] || claimedMap[inv.itemCode] || 0;
    const maxQty = round2(inv.invoiceQty - inv.returnedQty - already);
    if (claimQty > maxQty + EPS) {
      return {
        error: [
          400,
          `Row ${i + 1} (${inv.itemCode}): claim quantity ${claimQty} is more than the claimable quantity ${Math.max(0, maxQty)}` +
            ` (invoiced ${inv.invoiceQty}` +
            (inv.returnedQty ? `, returned ${inv.returnedQty}` : '') +
            (already ? `, already claimed ${already}` : '') +
            ')',
        ],
      };
    }

    const claimAmount = round2(r.claimAmount);
    if (!(claimAmount >= 0) || isNaN(claimAmount)) {
      return { error: [400, `Row ${i + 1} (${inv.itemCode}): claim amount cannot be negative`] };
    }

    lines.push({
      invoiceLineId: inv.invoiceLineId,
      itemCode: inv.itemCode,
      description: inv.description,
      invoiceQty: inv.invoiceQty,
      sellingPrice: inv.sellingPrice,
      discount: inv.discount,
      lineValue: inv.lineValue,
      claimQty,
      claimAmount,
      remarks: String(r.remarks || '').trim(),
    });
  }

  const totalClaimAmount = round2(lines.reduce((s, l) => s + l.claimAmount, 0));
  if (!(totalClaimAmount > 0)) return { error: [400, 'Total claim amount must be greater than zero'] };

  return {
    data: {
      date,
      invoiceId: invoice._id,
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.date,
      invoiceTotal: round2(invoice.netTotal ?? invoice.amountToPay ?? invoice.value ?? 0),
      customerCode: customer ? customerCodeOf(customer) : invoice.customerCode || invoice.cuscode || '',
      customerName: customer?.name || invoice.customerName || invoice.cusname || '',
      customerTelephone: invoice.customerTelephone || invoice.telephone || telephoneOf(customer) || '',
      vehicleNumber: String(body.vehicleNumber || '').trim().toUpperCase(),
      warrantyCompany,
      remarks: String(body.remarks || '').trim(),
      lineItems: lines,
      totalClaimAmount,
    },
  };
};

// Re-derive a payment-driven status with an optimistic check (no lost updates).
const settlePaymentStatus = async (claimId, by, action, details) => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const c = await WarrantyClaim.findById(claimId).lean();
    if (!c) return null;
    const newStatus = APPROVED_STATUSES.includes(c.status)
      ? paymentStatusOf(c.approvedAmount, c.amountReceived)
      : c.status;
    const res = await WarrantyClaim.findOneAndUpdate(
      { _id: claimId, amountReceived: c.amountReceived, status: c.status },
      {
        $set: { status: newStatus, updatedBy: by },
        $push: { auditLog: { action, status: newStatus, details, by, at: new Date() } },
      },
      { new: true }
    ).lean();
    if (res) return res;
  }
  return WarrantyClaim.findById(claimId).lean();
};

// =====================================================================
// Endpoints
// =====================================================================

export const getNextClaimNumber = async (req, res, next) => {
  try {
    const { no, number } = await nextNumber(WarrantyClaim, 'claimNumber', 'WC');
    return res.json({ success: true, data: { no, claimNumber: number } });
  } catch (err) {
    next(err);
  }
};

export const getWarrantyCompanies = async (req, res, next) => {
  try {
    const names = await WarrantyClaim.distinct('warrantyCompany');
    const clean = [...new Set(names.map((n) => String(n || '').trim()).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b)
    );
    return res.json({ success: true, data: clean });
  } catch (err) {
    next(err);
  }
};

/** Invoice + its lines with how much of each line can still be claimed. */
export const getInvoiceForClaim = async (req, res, next) => {
  try {
    const invoice = await findInvoice(req.params.invoiceNumber);
    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: `Invoice number '${String(req.params.invoiceNumber || '').trim()}' does not exist. Check the number and try again.`,
      });
    }
    // With a selected warranty customer, only that customer's invoices may be opened.
    const forCustomer = String(req.query.customerCode || '').trim();
    if (forCustomer && !sameCode(invoiceCustomerCode(invoice), forCustomer)) {
      return res.status(400).json({
        success: false,
        code: 'OTHER_CUSTOMER',
        message:
          `Invoice ${invoice.invoiceNumber} does not belong to the selected customer (${forCustomer}). ` +
          `It was billed to ${invoiceCustomerCode(invoice) ? invoiceCustomerCode(invoice) + ' – ' : ''}${displayCustomerName(invoice.customerName || invoice.cusname)}.`,
      });
    }
    let excludeId = null;
    if (req.query.excludeClaim) {
      const ex = await findClaim(req.query.excludeClaim);
      if (ex) excludeId = ex._id;
    }
    const { map, claims } = await claimedQtyByLine(invoice.invoiceNumber, excludeId);
    const lines = normalizeInvoiceLines(invoice).map((l) => {
      const already = map[l.invoiceLineId] || map[l.itemCode] || 0;
      return {
        ...l,
        alreadyClaimedQty: already,
        claimableQty: Math.max(0, round2(l.invoiceQty - l.returnedQty - already)),
      };
    });
    const customerCode = invoice.customerCode || invoice.cuscode || '';
    let customer = null;
    if (customerCode) {
      const rx = new RegExp(`^${escapeRegex(customerCode)}$`, 'i');
      customer = await Customer.findOne(
        { $or: [{ code: rx }, { customerCode: rx }] },
        { telephone: 1, telephone1: 1, telephone2: 1, vehicleNo: 1, address: 1 }
      ).lean();
    }
    const bill = await invoiceBillPosition(invoice);
    return res.json({
      success: true,
      data: {
        _id: invoice._id,
        invoiceNumber: invoice.invoiceNumber,
        date: invoice.date,
        status: invoice.status,
        isCancelled: isCancelledInvoice(invoice),
        customerCode,
        customerName: displayCustomerName(invoice.customerName || invoice.cusname),
        customerTelephone:
          invoice.customerTelephone || invoice.telephone || customer?.telephone || customer?.telephone1 || customer?.telephone2 || '',
        customerAddress: invoice.customerAddress || customer?.address || '',
        vehicleNumber: String(invoice.vehicleNo || invoice.vehicleNumber || customer?.vehicleNo || '').trim().toUpperCase(),
        netTotal: bill.invoiceTotal,
        bill,
        lineItems: lines,
        existingClaims: claims,
      },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Registered customers that can make a warranty claim: Customer Master Category is one of
 * the categories marked "Warranty Claim". Daily Sales is never included.
 * ?search= matches code or name.
 */
export const getWarrantyCustomers = async (req, res, next) => {
  try {
    const categories = await getWarrantyCategories();
    if (!categories.length) {
      return res.json({ success: true, data: [], categories: [] });
    }
    const q = { category: { $in: categories.map((c) => codeRx(c.name)) } };
    const search = String(req.query.search || '').trim();
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      q.$or = [{ code: rx }, { customerCode: rx }, { name: rx }];
    }
    const rows = await Customer.find(q).sort({ code: 1 }).lean();
    const data = rows.filter((c) => isWarrantyCustomer(c, categories)).map(customerBrief);
    return res.json({ success: true, data, categories: categories.map((c) => c.name) });
  } catch (err) {
    next(err);
  }
};

/**
 * One warranty customer: details, balance over all their invoices and the invoice list.
 * Read only. Hold and cancelled bills are listed but not counted, as in the customer balance.
 */
export const getWarrantyCustomer = async (req, res, next) => {
  try {
    const code = String(req.params.code || '').trim();
    const customer = code ? await findCustomerByCode(code) : null;
    if (!customer) return res.status(404).json({ success: false, message: `Customer '${code}' not found` });
    const categories = await getWarrantyCategories();
    if (!isWarrantyCustomer(customer, categories)) {
      return res.status(400).json({ success: false, message: notWarrantyCustomerMessage(customer, categories) });
    }

    const custCode = customerCodeOf(customer);
    const invoices = await Invoice.find(
      { $or: [{ customerCode: codeRx(custCode) }, { cuscode: codeRx(custCode) }] },
      {
        invoiceNumber: 1, no: 1, date: 1, netTotal: 1, amountToPay: 1, value: 1, subTotal: 1, totalDiscount: 1,
        specialDiscount: 1, customerPaidAmount: 1, paidAmount: 1, amountReceived: 1, totalReturnedAmount: 1,
        dueAmount: 1, status: 1, isHold: 1, paymentMethod: 1, paidBy: 1, vehicleNo: 1, 'lineItems.itemCode': 1,
      }
    )
      .sort({ date: -1, no: -1 })
      .lean();
    const positions = await billPositionsFor(invoices);
    const claims = await WarrantyClaim.find(
      { invoiceNumber: { $in: invoices.map((i) => i.invoiceNumber) }, status: { $ne: 'Rejected' } },
      { invoiceNumber: 1, claimNumber: 1 }
    ).lean();

    const summary = {
      invoiceCount: 0, totalInvoiceValue: 0, totalPaid: 0, totalReturns: 0, remainingBalance: 0, savedBalance: 0,
    };
    const list = invoices.map((inv, i) => {
      const b = positions[i];
      const cancelled = isCancelledInvoice(inv);
      const counted = !cancelled && !inv.isHold;
      if (counted) {
        summary.invoiceCount += 1;
        summary.totalInvoiceValue += b.invoiceTotal;
        summary.totalPaid += b.totalPaid;
        summary.totalReturns += b.totalReturns - b.returnsRefunded; // returns credited to the bills
        summary.remainingBalance += b.outstanding;
      }
      // the saved customer balance (syncCustomerOutstandingBalance): unpaid, not cancelled, not on hold
      if (Number(inv.dueAmount) > 0 && inv.status !== 'cancelled' && inv.isHold !== true) {
        summary.savedBalance += Number(inv.dueAmount);
      }
      return {
        _id: inv._id,
        invoiceNumber: inv.invoiceNumber,
        date: inv.date,
        itemCount: Array.isArray(inv.lineItems) ? inv.lineItems.length : 0,
        invoiceTotal: b.invoiceTotal,
        totalPaid: b.totalPaid,
        totalReturns: b.totalReturns,
        outstanding: b.outstanding,
        paymentStatus: inv.isHold && !cancelled ? 'On Hold' : b.paymentStatus,
        isCancelled: cancelled,
        isHold: Boolean(inv.isHold),
        claims: claims.filter((c) => c.invoiceNumber === inv.invoiceNumber).map((c) => c.claimNumber),
      };
    });
    Object.keys(summary).forEach((k) => (summary[k] = round2(summary[k])));
    summary.reconciles = Math.abs(summary.savedBalance - summary.remainingBalance) <= 0.01;

    return res.json({ success: true, data: { customer: customerBrief(customer), summary, invoices: list } });
  } catch (err) {
    next(err);
  }
};

/** List with filters + summary (used by Credit Balance, History and the Report). */
/** Claim filter shared by the claim list and the customer balance list. */
const buildClaimQuery = (query) => {
  const { customer, customerCode, invoice, company, companyExact, claimNumber, status, from, to, search } = query;
  const q = {};
  if (customer && customer.trim()) {
    const rx = new RegExp(escapeRegex(customer.trim()), 'i');
    q.$or = [{ customerName: rx }, { customerCode: rx }];
  }
  if (invoice && invoice.trim()) q.invoiceNumber = new RegExp(escapeRegex(invoice.trim()), 'i');
  if (company && company.trim()) {
    // companyExact=true: one company picked from the list (not a partial text search)
    const body = escapeRegex(company.trim());
    q.warrantyCompany = new RegExp(String(companyExact) === 'true' ? `^${body}$` : body, 'i');
  }
  if (claimNumber && claimNumber.trim()) q.claimNumber = new RegExp(escapeRegex(claimNumber.trim()), 'i');
  if (status && status !== 'All') {
    const list = String(status).split(',').map((s) => s.trim()).filter((s) => WARRANTY_CLAIM_STATUSES.includes(s));
    if (list.length) q.status = { $in: list };
  }
  const fromD = parseDate(from);
  const toD = parseDate(to);
  if (fromD || toD) {
    q.date = {};
    if (fromD) q.date.$gte = new Date(fromD.setHours(0, 0, 0, 0));
    if (toD) q.date.$lte = new Date(toD.setHours(23, 59, 59, 999));
  }
  if (search && search.trim()) {
    const rx = new RegExp(escapeRegex(search.trim()), 'i');
    const or = [
      { claimNumber: rx },
      { invoiceNumber: rx },
      { customerName: rx },
      { customerCode: rx },
      { warrantyCompany: rx },
      { vehicleNumber: rx },
    ];
    if (q.$or) q.$and = [{ $or: q.$or }, { $or: or }];
    else q.$or = or;
    if (q.$and) delete q.$or;
  }
  if (customerCode && String(customerCode).trim()) {
    // one customer picked from a list (exact code, not a partial search)
    q.customerCode = new RegExp(`^${escapeRegex(String(customerCode).trim())}$`, 'i');
  }
  return q;
};

export const getWarrantyClaims = async (req, res, next) => {
  try {
    const { outstandingOnly } = req.query;
    const q = buildClaimQuery(req.query);

    let claims = (await WarrantyClaim.find(q, { auditLog: 0 }).sort({ date: -1, no: -1 }).lean()).map(withComputed);
    if (String(outstandingOnly) === 'true') claims = claims.filter((c) => c.outstandingBalance > EPS);

    const approved = claims.filter((c) => APPROVED_STATUSES.includes(c.status));
    const summary = {
      totalClaims: claims.length,
      totalClaimAmount: round2(claims.reduce((s, c) => s + (c.totalClaimAmount || 0), 0)),
      approvedClaims: approved.length,
      totalApprovedAmount: round2(approved.reduce((s, c) => s + (c.approvedAmount || 0), 0)),
      totalReceived: round2(claims.reduce((s, c) => s + (c.amountReceived || 0), 0)),
      totalRealized: round2(claims.reduce((s, c) => s + (c.amountRealized || 0), 0)),
      totalOutstanding: round2(claims.reduce((s, c) => s + c.outstandingBalance, 0)),
      pendingClaims: claims.filter((c) => OPEN_STATUSES.includes(c.status)).length,
      pendingClaimAmount: round2(
        claims.filter((c) => OPEN_STATUSES.includes(c.status)).reduce((s, c) => s + (c.totalClaimAmount || 0), 0)
      ),
      partiallyPaidClaims: claims.filter((c) => c.status === 'Partially Paid').length,
      fullyPaidClaims: claims.filter((c) => c.status === 'Fully Paid').length,
      rejectedClaims: claims.filter((c) => c.status === 'Rejected').length,
    };
    summary.pendingRealization = Math.max(0, round2(summary.totalReceived - summary.totalRealized));
    // Received (incl. cheques not yet cleared) vs realized (cleared) — approved claims only.
    summary.approvedReceived = round2(approved.reduce((s, c) => s + (c.amountReceived || 0), 0));
    summary.approvedRealized = round2(approved.reduce((s, c) => s + (c.amountRealized || 0), 0));
    // What the companies still owe if only cleared cheques are counted
    summary.unrealizedBalance = Math.max(0, round2(summary.totalApprovedAmount - summary.approvedRealized));
    summary.outstandingClaims = approved.filter((c) => c.outstandingBalance > EPS).length;

    // Per warranty company (all claims in the filter; money columns from approved claims only)
    const companies = new Map();
    for (const c of claims) {
      const name = c.warrantyCompany || '(none)';
      const key = name.toLowerCase();
      if (!companies.has(key)) {
        companies.set(key, { company: name, totalClaims: 0, approvedClaims: 0, pendingClaims: 0, rejectedClaims: 0,
          totalApprovedAmount: 0, totalReceived: 0, totalRealized: 0, totalOutstanding: 0 });
      }
      const g = companies.get(key);
      g.totalClaims += 1;
      if (OPEN_STATUSES.includes(c.status)) g.pendingClaims += 1;
      if (c.status === 'Rejected') g.rejectedClaims += 1;
      if (APPROVED_STATUSES.includes(c.status)) {
        g.approvedClaims += 1;
        g.totalApprovedAmount = round2(g.totalApprovedAmount + (c.approvedAmount || 0));
        g.totalReceived = round2(g.totalReceived + (c.amountReceived || 0));
        g.totalRealized = round2(g.totalRealized + (c.amountRealized || 0));
        g.totalOutstanding = round2(g.totalOutstanding + c.outstandingBalance);
      }
    }
    summary.byCompany = [...companies.values()]
      .map((g) => ({ ...g, pendingRealization: Math.max(0, round2(g.totalReceived - g.totalRealized)) }))
      .sort((x, y) => y.totalOutstanding - x.totalOutstanding || x.company.localeCompare(y.company));

    return res.json({ success: true, data: claims, summary });
  } catch (err) {
    next(err);
  }
};

/**
 * Warranty remaining balance per customer (read only).
 * Filters as the claim list (company, customer, date range) plus
 * scope = all | outstanding | paid  (default outstanding).
 * Money columns come from approved claims only (Approved / Partially Paid / Fully Paid):
 *   remaining = approved − received (received = cheques not returned, cleared or not),
 * the same rule as each claim's outstanding balance. Pending and rejected claims are only counted.
 * Customers are unique by customer code (or name when a claim has no code).
 */
export const getWarrantyCustomerBalances = async (req, res, next) => {
  try {
    const scope = ['all', 'outstanding', 'paid'].includes(req.query.scope) ? req.query.scope : 'outstanding';
    const q = buildClaimQuery({ ...req.query, status: undefined, search: undefined });
    const claims = (
      await WarrantyClaim.find(q, {
        auditLog: 0, lineItems: 0,
      }).sort({ date: -1, no: -1 }).lean()
    ).map(withComputed);

    const groups = new Map();
    for (const c of claims) {
      const key = (c.customerCode || `name:${c.customerName || ''}`).trim().toLowerCase();
      if (!groups.has(key)) {
        groups.set(key, {
          customerCode: c.customerCode || '',
          customerName: displayCustomerName(c.customerName || ''),
          telephone: c.customerTelephone || '',
          companies: [],
          totalClaims: 0, approvedClaims: 0, pendingClaims: 0, rejectedClaims: 0, outstandingClaims: 0,
          totalApprovedAmount: 0, totalReceived: 0, totalRealized: 0, remainingBalance: 0,
          lastClaimDate: c.date || null,
        });
      }
      const g = groups.get(key);
      g.totalClaims += 1;
      if (!g.telephone && c.customerTelephone) g.telephone = c.customerTelephone;
      if (c.warrantyCompany && !g.companies.some((n) => n.toLowerCase() === c.warrantyCompany.toLowerCase())) {
        g.companies.push(c.warrantyCompany);
      }
      if (c.date && (!g.lastClaimDate || new Date(c.date) > new Date(g.lastClaimDate))) g.lastClaimDate = c.date;
      if (OPEN_STATUSES.includes(c.status)) g.pendingClaims += 1;
      if (c.status === 'Rejected') g.rejectedClaims += 1;
      if (APPROVED_STATUSES.includes(c.status)) {
        g.approvedClaims += 1;
        g.totalApprovedAmount += c.approvedAmount || 0;
        g.totalReceived += c.amountReceived || 0;
        g.totalRealized += c.amountRealized || 0;
        g.remainingBalance += c.outstandingBalance;
        if (c.outstandingBalance > EPS) g.outstandingClaims += 1;
      }
    }

    // Telephone from Customer Master when the claims did not keep one
    const missing = [...groups.values()].filter((g) => !g.telephone && g.customerCode).map((g) => g.customerCode);
    if (missing.length) {
      const custs = await Customer.find(
        { $or: [{ code: { $in: missing.map(codeRx) } }, { customerCode: { $in: missing.map(codeRx) } }] },
        { code: 1, customerCode: 1, telephone: 1, telephone1: 1, telephone2: 1 }
      ).lean();
      for (const g of groups.values()) {
        if (g.telephone || !g.customerCode) continue;
        const m = custs.find((x) => sameCode(customerCodeOf(x), g.customerCode));
        if (m) g.telephone = telephoneOf(m) || '';
      }
    }

    const all = [...groups.values()].map(({ companies, ...g }) => ({
      ...g,
      warrantyCompany: companies.join(', '),
      totalApprovedAmount: round2(g.totalApprovedAmount),
      totalReceived: round2(g.totalReceived),
      totalRealized: round2(g.totalRealized),
      remainingBalance: round2(g.remainingBalance),
      pendingRealization: Math.max(0, round2(g.totalReceived - g.totalRealized)),
      paymentStatus:
        g.approvedClaims === 0 ? 'Not approved' : g.remainingBalance > EPS ? (g.totalReceived > EPS ? 'Partially Paid' : 'Unpaid') : 'Fully Paid',
    }));

    const isOutstanding = (r) => r.remainingBalance > EPS;
    const isPaid = (r) => r.approvedClaims > 0 && !isOutstanding(r);
    const rows = all
      .filter((r) => (scope === 'outstanding' ? isOutstanding(r) : scope === 'paid' ? isPaid(r) : true))
      .sort((a, b) => b.remainingBalance - a.remainingBalance || String(a.customerName).localeCompare(String(b.customerName)));

    // Cards: over every customer in the filter (not only the rows of the chosen scope)
    const sum = (list, f) => round2(list.reduce((t, r) => t + r[f], 0));
    const summary = {
      totalCustomers: all.length,
      customersWithOutstanding: all.filter(isOutstanding).length,
      fullyPaidCustomers: all.filter(isPaid).length,
      outstandingClaims: all.reduce((t, r) => t + r.outstandingClaims, 0),
      approvedClaims: all.reduce((t, r) => t + r.approvedClaims, 0),
      pendingClaims: all.reduce((t, r) => t + r.pendingClaims, 0),
      rejectedClaims: all.reduce((t, r) => t + r.rejectedClaims, 0),
      totalApprovedAmount: sum(all, 'totalApprovedAmount'),
      totalReceived: sum(all, 'totalReceived'),
      totalRealized: sum(all, 'totalRealized'),
      totalRemaining: sum(all, 'remainingBalance'),
    };
    summary.pendingRealization = Math.max(0, round2(summary.totalReceived - summary.totalRealized));

    return res.json({ success: true, data: rows, summary, scope });
  } catch (err) {
    next(err);
  }
};

export const getWarrantyClaim = async (req, res, next) => {
  try {
    const claim = await findClaim(req.params.id);
    if (!claim) return res.status(404).json({ success: false, message: `Warranty claim '${req.params.id}' not found` });
    const payments = await WarrantyPayment.find({ claimId: claim._id }).sort({ paymentDate: 1, createdAt: 1 }).lean();
    return res.json({ success: true, data: withComputed(claim.toObject()), payments });
  } catch (err) {
    next(err);
  }
};

export const createWarrantyClaim = async (req, res, next) => {
  try {
    const by = userOf(req);
    const built = await buildClaimData(req.body, null, { requireCustomer: true });
    if (built.error) return res.status(built.error[0]).json({ success: false, message: built.error[1] });

    const initialStatus = ['Draft', 'Submitted', 'Pending'].includes(req.body.status) ? req.body.status : 'Draft';
    const requested = String(req.body.claimNumber || '').trim();

    for (let attempt = 0; attempt < 5; attempt++) {
      const { no: claimNo, number: claimNumber } = await nextNumber(WarrantyClaim, 'claimNumber', 'WC');
      try {
        const claim = await WarrantyClaim.create({
          ...built.data,
          claimNumber,
          no: claimNo,
          status: initialStatus,
          createdBy: by,
          updatedBy: by,
          auditLog: [
            {
              action: 'Created',
              status: initialStatus,
              details: `Claim ${claimNumber} for invoice ${built.data.invoiceNumber}, ${built.data.lineItems.length} item(s), Rs. ${built.data.totalClaimAmount.toFixed(2)}`,
              by,
            },
          ],
        });
        return res.status(201).json({
          success: true,
          message: `Warranty claim ${claimNumber} saved`,
          renumbered: requested && requested.toUpperCase() !== claimNumber ? { from: requested, to: claimNumber } : null,
          data: withComputed(claim.toObject()),
        });
      } catch (e) {
        if (e && e.code === 11000 && /claimNumber/.test(JSON.stringify(e.keyPattern || e.message))) continue;
        throw e;
      }
    }
    return res.status(409).json({ success: false, message: 'Could not allocate a warranty claim number, please try again' });
  } catch (err) {
    next(err);
  }
};

export const updateWarrantyClaim = async (req, res, next) => {
  try {
    const by = userOf(req);
    const claim = await findClaim(req.params.id);
    if (!claim) return res.status(404).json({ success: false, message: `Warranty claim '${req.params.id}' not found` });
    if (!EDITABLE_STATUSES.includes(claim.status)) {
      return res.status(400).json({
        success: false,
        message: `Claim ${claim.claimNumber} is ${claim.status} — only Draft, Submitted or Pending claims can be edited`,
      });
    }
    if (req.body.invoiceNumber && String(req.body.invoiceNumber).trim() !== claim.invoiceNumber) {
      return res.status(400).json({ success: false, message: 'The original invoice of a saved claim cannot be changed' });
    }
    const built = await buildClaimData({ ...req.body, invoiceNumber: claim.invoiceNumber }, claim._id);
    if (built.error) return res.status(built.error[0]).json({ success: false, message: built.error[1] });

    const before = claim.totalClaimAmount;
    Object.assign(claim, built.data, { updatedBy: by });
    claim.auditLog.push({
      action: 'Edited',
      status: claim.status,
      details: `Claim amount Rs. ${Number(before).toFixed(2)} → Rs. ${built.data.totalClaimAmount.toFixed(2)}, ${built.data.lineItems.length} item(s)`,
      by,
    });
    await claim.save();
    return res.json({ success: true, message: `Warranty claim ${claim.claimNumber} updated`, data: withComputed(claim.toObject()) });
  } catch (err) {
    next(err);
  }
};

/**
 * Manual status workflow: Draft → Submitted → Pending → Approved | Rejected.
 * Partially Paid / Fully Paid are set by payments only.
 * Approving sets the approved (receivable) amount; it may be re-set later
 * but never below what has already been received.
 */
export const changeClaimStatus = async (req, res, next) => {
  try {
    const by = userOf(req);
    const target = String(req.body.status || '').trim();
    const note = String(req.body.note || '').trim();
    const claim = await findClaim(req.params.id);
    if (!claim) return res.status(404).json({ success: false, message: `Warranty claim '${req.params.id}' not found` });

    if (['Partially Paid', 'Fully Paid'].includes(target)) {
      return res.status(400).json({ success: false, message: `'${target}' is set automatically from the cheque payments` });
    }
    if (!WARRANTY_CLAIM_STATUSES.includes(target)) {
      return res.status(400).json({ success: false, message: `Invalid status '${target}'` });
    }

    const from = claim.status;
    const received = round2(claim.amountReceived);

    if (target === 'Approved') {
      const amt = round2(req.body.approvedAmount !== undefined ? req.body.approvedAmount : claim.totalClaimAmount);
      if (!(amt > 0)) return res.status(400).json({ success: false, message: 'Approved amount must be greater than zero' });
      if (amt > claim.totalClaimAmount + EPS) {
        return res.status(400).json({
          success: false,
          message: `Approved amount Rs. ${amt.toFixed(2)} cannot be more than the claim amount Rs. ${claim.totalClaimAmount.toFixed(2)}`,
        });
      }
      if (from === 'Rejected') {
        return res.status(400).json({ success: false, message: 'A rejected claim must be re-opened (set to Pending) before approval' });
      }
      if (amt < received - EPS) {
        return res.status(400).json({
          success: false,
          message: `Approved amount cannot be less than the amount already received (Rs. ${received.toFixed(2)})`,
        });
      }
      const newStatus = paymentStatusOf(amt, received);
      // Conditional update so a payment arriving at the same moment is not lost
      const updated = await WarrantyClaim.findOneAndUpdate(
        { _id: claim._id, amountReceived: claim.amountReceived, status: from },
        {
          $set: { approvedAmount: amt, status: newStatus, rejectedReason: '', updatedBy: by },
          $push: {
            auditLog: {
              action: APPROVED_STATUSES.includes(from) ? 'Approved amount changed' : 'Approved',
              status: newStatus,
              details: `Approved amount Rs. ${amt.toFixed(2)} (was Rs. ${Number(claim.approvedAmount || 0).toFixed(2)})${note ? ` — ${note}` : ''}`,
              by,
              at: new Date(),
            },
          },
        },
        { new: true }
      ).lean();
      if (!updated) return res.status(409).json({ success: false, message: 'The claim changed while saving — reload and try again' });
      return res.json({ success: true, message: `Claim ${claim.claimNumber} approved for Rs. ${amt.toFixed(2)}`, data: withComputed(updated) });
    }

    // Draft / Submitted / Pending / Rejected
    if (received > EPS) {
      return res.status(400).json({
        success: false,
        message: `Claim ${claim.claimNumber} already has cheque payments (Rs. ${received.toFixed(2)}) — its status cannot be changed to ${target}`,
      });
    }
    if (target === 'Rejected' && !note) {
      return res.status(400).json({ success: false, message: 'Enter a reason for rejecting the claim' });
    }

    const set = { status: target, updatedBy: by };
    if (target === 'Rejected') {
      set.rejectedReason = note;
      set.approvedAmount = 0;
    } else {
      set.rejectedReason = '';
      if (!APPROVED_STATUSES.includes(target)) set.approvedAmount = 0;
    }

    // Re-opening a rejected claim must not over-claim the invoice
    if (from === 'Rejected') {
      const check = await buildClaimData(
        { ...claim.toObject(), invoiceNumber: claim.invoiceNumber, lineItems: claim.lineItems.map((l) => l.toObject ? l.toObject() : l) },
        claim._id
      );
      if (check.error) return res.status(check.error[0]).json({ success: false, message: `Cannot re-open: ${check.error[1]}` });
    }

    const updated = await WarrantyClaim.findOneAndUpdate(
      { _id: claim._id, amountReceived: claim.amountReceived, status: from },
      {
        $set: set,
        $push: { auditLog: { action: `Status ${from} → ${target}`, status: target, details: note, by, at: new Date() } },
      },
      { new: true }
    ).lean();
    if (!updated) return res.status(409).json({ success: false, message: 'The claim changed while saving — reload and try again' });
    return res.json({ success: true, message: `Claim ${claim.claimNumber} is now ${target}`, data: withComputed(updated) });
  } catch (err) {
    next(err);
  }
};

export const getClaimPayments = async (req, res, next) => {
  try {
    const claim = await findClaim(req.params.id);
    if (!claim) return res.status(404).json({ success: false, message: `Warranty claim '${req.params.id}' not found` });
    const payments = await WarrantyPayment.find({ claimId: claim._id }).sort({ paymentDate: 1, createdAt: 1 }).lean();
    return res.json({ success: true, data: payments, claim: withComputed(claim.toObject()) });
  } catch (err) {
    next(err);
  }
};

/** All cheque payments (for the payments register / report). */
export const getAllPayments = async (req, res, next) => {
  try {
    const { company, from, to, realizationStatus } = req.query;
    const q = {};
    if (company && company.trim()) q.warrantyCompany = new RegExp(escapeRegex(company.trim()), 'i');
    if (realizationStatus && CHEQUE_REALIZATION_STATUSES.includes(realizationStatus)) q.realizationStatus = realizationStatus;
    const fromD = parseDate(from);
    const toD = parseDate(to);
    if (fromD || toD) {
      q.paymentDate = {};
      if (fromD) q.paymentDate.$gte = new Date(fromD.setHours(0, 0, 0, 0));
      if (toD) q.paymentDate.$lte = new Date(toD.setHours(23, 59, 59, 999));
    }
    const payments = await WarrantyPayment.find(q).sort({ paymentDate: -1, createdAt: -1 }).lean();
    return res.json({ success: true, data: payments });
  } catch (err) {
    next(err);
  }
};

/**
 * Record a bank cheque from the warranty company.
 * 1. validate fields;  2. reject a duplicate cheque on this claim;
 * 3. atomically reserve the amount on the claim only if it fits in the outstanding balance;
 * 4. insert the payment (unique chequeKey) — on failure the reservation is rolled back;
 * 5. derive Approved / Partially Paid / Fully Paid.
 */
export const createClaimPayment = async (req, res, next) => {
  try {
    const by = userOf(req);
    const claim = await findClaim(req.params.id);
    if (!claim) return res.status(404).json({ success: false, message: `Warranty claim '${req.params.id}' not found` });

    const chequeNo = String(req.body.chequeNo || '').trim().toUpperCase();
    const bankName = String(req.body.bankName || '').trim();
    const chequeDate = parseDate(req.body.chequeDate);
    const paymentDate = parseDate(req.body.paymentDate) || new Date();
    const amount = round2(req.body.amount);
    const remarks = String(req.body.remarks || '').trim();
    // the warranty company's own payment / invoice reference printed with the cheque
    const chequeReference = String(req.body.chequeReference || '').trim();

    if (!chequeNo) return res.status(400).json({ success: false, message: 'Cheque number is required' });
    if (!chequeDate) return res.status(400).json({ success: false, message: 'Cheque date is required' });
    if (!bankName) return res.status(400).json({ success: false, message: 'Bank name is required' });
    if (!chequeReference) return res.status(400).json({ success: false, message: 'Cheque invoice / reference number is required' });
    if (!(amount > 0)) return res.status(400).json({ success: false, message: 'Cheque amount must be greater than zero' });

    if (!['Approved', 'Partially Paid'].includes(claim.status)) {
      const why =
        claim.status === 'Fully Paid'
          ? 'is already Fully Paid'
          : `is ${claim.status} — only Approved claims can receive payments`;
      return res.status(400).json({ success: false, message: `Claim ${claim.claimNumber} ${why}` });
    }

    const chequeKey = `${claim._id}|${bankName.toUpperCase()}|${chequeNo}`;
    const dup = await WarrantyPayment.findOne({ chequeKey }).lean();
    if (dup) {
      return res.status(409).json({
        success: false,
        message: `Cheque ${chequeNo} (${bankName}) is already recorded on claim ${claim.claimNumber} as ${dup.paymentNumber} for Rs. ${Number(dup.amount).toFixed(2)}`,
      });
    }

    // Atomic overpayment guard
    const reserved = await WarrantyClaim.findOneAndUpdate(
      {
        _id: claim._id,
        status: { $in: ['Approved', 'Partially Paid'] },
        $expr: { $lte: [{ $add: ['$amountReceived', amount] }, { $add: ['$approvedAmount', EPS] }] },
      },
      { $inc: { amountReceived: amount } },
      { new: true }
    ).lean();
    if (!reserved) {
      const fresh = await WarrantyClaim.findById(claim._id).lean();
      const out = outstandingOf(fresh);
      return res.status(400).json({
        success: false,
        message: `Cheque amount Rs. ${amount.toFixed(2)} is more than the outstanding balance Rs. ${out.toFixed(2)} of claim ${claim.claimNumber}`,
      });
    }

    let payment = null;
    try {
      for (let attempt = 0; attempt < 5 && !payment; attempt++) {
        const { no, number } = await nextNumber(WarrantyPayment, 'paymentNumber', 'WCP');
        try {
          payment = await WarrantyPayment.create({
            paymentNumber: number,
            no,
            claimId: claim._id,
            claimNumber: claim.claimNumber,
            invoiceNumber: claim.invoiceNumber,
            customerCode: claim.customerCode,
            customerName: claim.customerName,
            warrantyCompany: claim.warrantyCompany,
            paymentDate,
            chequeNo,
            chequeDate,
            amount,
            bankName,
            chequeReference,
            remarks,
            realizationStatus: 'Pending',
            chequeKey,
            createdBy: by,
            history: [
              {
                action: 'Received',
                details: `Cheque ${chequeNo} ${bankName} Rs. ${amount.toFixed(2)}${chequeReference ? ` ref ${chequeReference}` : ''}`,
                by,
              },
            ],
          });
        } catch (e) {
          if (e && e.code === 11000 && /paymentNumber/.test(JSON.stringify(e.keyPattern || e.message))) continue;
          throw e;
        }
      }
      if (!payment) throw new Error('Could not allocate a payment number');
    } catch (e) {
      // roll back the reservation
      await WarrantyClaim.updateOne({ _id: claim._id }, { $inc: { amountReceived: -amount } });
      if (e && e.code === 11000) {
        return res.status(409).json({ success: false, message: `Cheque ${chequeNo} (${bankName}) is already recorded on claim ${claim.claimNumber}` });
      }
      throw e;
    }

    const updated = await settlePaymentStatus(
      claim._id,
      by,
      'Cheque received',
      `${payment.paymentNumber}: cheque ${chequeNo} ${bankName} Rs. ${amount.toFixed(2)}${chequeReference ? ` (ref ${chequeReference})` : ''}`
    );
    return res.status(201).json({
      success: true,
      message: `Cheque payment ${payment.paymentNumber} saved for claim ${claim.claimNumber}`,
      data: payment,
      claim: withComputed(updated),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Cheque realization: Pending → Realized (cleared) or Returned (bounced).
 * A Returned cheque no longer counts as received (the claim balance goes back up).
 * Payments are never deleted.
 */
export const updatePaymentRealization = async (req, res, next) => {
  try {
    const by = userOf(req);
    const target = String(req.body.realizationStatus || '').trim();
    if (!CHEQUE_REALIZATION_STATUSES.includes(target)) {
      return res.status(400).json({ success: false, message: `Invalid cheque status '${target}'` });
    }
    const payment = await WarrantyPayment.findById(req.params.paymentId);
    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found' });
    const from = payment.realizationStatus;
    if (from === target) return res.json({ success: true, message: 'No change', data: payment });

    const realizedDate = target === 'Realized' ? parseDate(req.body.realizedDate) || new Date() : undefined;
    const amt = payment.amount;

    // Effect on the claim totals
    let incReceived = 0;
    let incRealized = 0;
    if (from === 'Returned') incReceived += amt; // counts again
    if (target === 'Returned') incReceived -= amt; // no longer counts
    if (from === 'Realized') incRealized -= amt;
    if (target === 'Realized') incRealized += amt;

    const claimFilter = { _id: payment.claimId };
    if (incReceived > 0) {
      // un-returning a cheque must still fit inside the approved amount
      claimFilter.$expr = { $lte: [{ $add: ['$amountReceived', incReceived] }, { $add: ['$approvedAmount', EPS] }] };
    }
    const claimRes = await WarrantyClaim.findOneAndUpdate(
      claimFilter,
      { $inc: { amountReceived: incReceived, amountRealized: incRealized } },
      { new: true }
    ).lean();
    if (!claimRes) {
      return res.status(400).json({
        success: false,
        message: 'This cheque cannot be counted again: it would make the payments more than the approved amount',
      });
    }

    // Only move the payment if it is still in the status we read (no double toggles)
    const set = { realizationStatus: target };
    if (target === 'Realized') set.realizedDate = realizedDate;
    const unset = target === 'Realized' ? {} : { realizedDate: 1 };
    const updatedPayment = await WarrantyPayment.findOneAndUpdate(
      { _id: payment._id, realizationStatus: from },
      {
        $set: set,
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
        $push: {
          history: {
            action: `${from} → ${target}`,
            details: String(req.body.note || '').trim(),
            by,
            at: new Date(),
          },
        },
      },
      { new: true }
    ).lean();
    if (!updatedPayment) {
      await WarrantyClaim.updateOne({ _id: payment.claimId }, { $inc: { amountReceived: -incReceived, amountRealized: -incRealized } });
      return res.status(409).json({ success: false, message: 'The cheque changed while saving — reload and try again' });
    }

    const claim = await settlePaymentStatus(
      payment.claimId,
      by,
      `Cheque ${target.toLowerCase()}`,
      `${payment.paymentNumber}: cheque ${payment.chequeNo} Rs. ${amt.toFixed(2)} ${from} → ${target}`
    );
    return res.json({
      success: true,
      message: `Cheque ${payment.chequeNo} marked ${target}`,
      data: updatedPayment,
      claim: withComputed(claim),
    });
  } catch (err) {
    next(err);
  }
};
