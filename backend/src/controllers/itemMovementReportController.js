import mongoose from 'mongoose';
import Item from '../models/Item.js';
import Invoice from '../models/Invoice.js';
import InvoiceReturn from '../models/InvoiceReturn.js';
import { displayCustomerName } from '../utils/dailySales.js';

/**
 * BIN CARD (item wise stock card with running balance)
 * GET /api/reports/item-movement  (also /api/reports/bin-card, /api/reports/item-in-out)
 *
 * Every stock movement of each item, with the bill number it came from:
 *   INV  = Invoice sale lines (OUT; not hold, not cancelled, not manual invoices: those never move stock)
 *   GRN  = Posted GRN lines (IN; an unposted GRN is a draft and never adds stock)
 *   RET  = Customer returns and Damage Claim exchange returns, CDR-xxxx (IN; damaged returns go to
 *          damaged stock, so they do not change the balance; a replacement given out is OUT)
 *   GREN = Supplier returns / Good Return Notes (OUT)
 *   ADJ  = Stock adjustments (IN or OUT)
 *
 * Opening Balance = current stock − every movement from the From Date up to today,
 * then each row's Balance = previous balance + that row's quantity.
 *
 * Query: startDate, endDate (YYYY-MM-DD), search (item code or description only),
 *        itemCode (exact code), type ('All' | 'IN' | 'OUT')
 */

const COMPANY_HEADER = {
  name: 'SOFAST (PVT) LTD',
  address: '7E, MADDEGODA ROAD, MATHUGAMA',
  phones: '034-2210680, 074-0295088',
};

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (v) => Math.round(num(v) * 100) / 100;

// Local calendar day YYYY-MM-DD of a stored date (bills are dated in local time)
const dayKey = (raw) => {
  if (!raw) return '';
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) return raw.trim();
  const d = new Date(raw);
  if (isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const timeOf = (...raws) => {
  for (const raw of raws) {
    if (!raw) continue;
    const t = new Date(raw).getTime();
    if (!isNaN(t)) return t;
  }
  return 0;
};
const displayDate = (key) => (key ? key.split('-').reverse().join('/') : '');

const parseDay = (s) => {
  const v = String(s || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
};

// Within one day (same time): stock coming in is listed before stock going out
const TYPE_ORDER = { GRN: 0, ADJ_IN: 1, RETURN: 2, INVOICE: 3, SUPPLIER_RETURN: 4, ADJ_OUT: 5 };
const DOC_LABEL = { GRN: 'GRN', RETURN: 'RET', INVOICE: 'INV', SUPPLIER_RETURN: 'GREN', ADJUSTMENT: 'ADJ' };

export const getItemMovementReport = async (req, res, next) => {
  try {
    const { startDate = '', endDate = '', search = '', itemCode = '', type = 'All' } = req.query;

    const from = parseDay(startDate);
    const to = parseDay(endDate);
    if (from && to && from > to) {
      return res.status(400).json({
        success: false,
        message: 'From Date cannot be later than To Date. Please correct the selected date range.',
      });
    }

    const dirFilter = String(type || 'All').toUpperCase();
    const exactCode = String(itemCode || '').trim().toUpperCase();
    const q = String(search || '').trim().toLowerCase();

    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({ success: false, message: 'Database is not connected' });
    }

    // Every movement from the From Date onwards (also after the To Date) is collected,
    // because the opening balance is worked back from today's stock.
    const movements = [];
    const addMovement = (m) => {
      const code = String(m.code || '').trim();
      if (!code || !m.date) return;
      if (from && m.date < from) return;
      if (exactCode && code.toUpperCase() !== exactCode) return;
      movements.push({ ...m, code });
    };

    // ---- OUT: invoice sales -------------------------------------------------
    const invoices = await Invoice.find(
      {
        isHold: { $ne: true },
        status: { $nin: ['hold', 'cancelled'] },
        isManualInvoice: { $ne: true },
        invoiceType: { $ne: 'Manual' },
      },
      { invoiceNumber: 1, no: 1, date: 1, createdAt: 1, customerName: 1, lineItems: 1 }
    ).lean();

    invoices.forEach((inv) => {
      const billNo = String(inv.invoiceNumber || inv.no || '').trim();
      if (billNo.toUpperCase().startsWith('MAN-')) return;
      const key = dayKey(inv.date || inv.createdAt);
      const ts = timeOf(inv.createdAt, inv.date);
      (inv.lineItems || []).forEach((li) => {
        // Labour / delivery charges are services, not stock
        if (li.isService || li.jobType === 'Labour' || li.type === 'Labour') return;
        const qty = num(li.quantity ?? li.qty);
        if (qty <= 0) return;
        const listPrice = num(li.unitPrice ?? li.price ?? li.rate);
        const discount = num(li.discountPercentage);
        const value = num(li.value) || num(li.total) || listPrice * qty * (1 - discount / 100);
        addMovement({
          date: key,
          ts,
          type: 'INVOICE',
          direction: 'OUT',
          billNo,
          reference: '',
          party: displayCustomerName(inv.customerName),
          code: li.code || li.itemCode,
          description: li.description || '',
          qty: -qty,
          stockQty: -qty,
          discount,
          // Selling rate after discount (value of one unit), as on the bill
          rate: round2(value / qty),
          value: round2(value),
          note: '',
        });
      });
    });

    // ---- IN: GRN -----------------------------------------------------------
    const grns = await mongoose.connection.db
      .collection('grns')
      .find(
        { isPosted: { $ne: false }, status: { $nin: ['cancelled', 'deleted', 'void'] } },
        {
          projection: {
            grnNumber: 1, no: 1, date: 1, createdAt: 1, supplierName: 1, supplier: 1,
            supplierCode: 1, supplierInvoiceNo: 1, invoice: 1, lineItems: 1,
          },
        }
      )
      .toArray();

    grns.forEach((g) => {
      const key = dayKey(g.date || g.createdAt);
      const ts = timeOf(g.createdAt, g.date);
      const billNo = String(
        g.grnNumber !== undefined && g.grnNumber !== null && String(g.grnNumber).trim() !== '' ? g.grnNumber : g.no ?? ''
      ).trim();
      const supInv = String(g.supplierInvoiceNo || g.invoice || '').trim();
      (g.lineItems || []).forEach((li) => {
        const qty = num(li.quantity ?? li.qty);
        if (qty <= 0) return;
        const rate = num(li.unitPrice ?? li.rate);
        const discount = num(li.discount);
        const value = num(li.totalValue ?? li.value) || rate * qty * (1 - discount / 100);
        addMovement({
          date: key,
          ts,
          type: 'GRN',
          direction: 'IN',
          billNo: billNo || '-',
          reference: supInv ? `Sup. Inv ${supInv}` : '',
          party: String(g.supplierName || g.supplier || g.supplierCode || '').trim(),
          code: li.code || li.itemCode,
          description: li.description || '',
          qty,
          stockQty: qty,
          discount,
          // GRN: cost price before discount, value after discount
          rate: round2(rate),
          value: round2(value),
          note: '',
        });
      });
    });

    // ---- IN: customer returns ----------------------------------------------
    const returns = await InvoiceReturn.find(
      { status: { $ne: 'CANCELLED' } },
      {
        returnNumber: 1, returnId: 1, date: 1, createdAt: 1, originalInvoiceNumber: 1,
        customerName: 1, items: 1,
      }
    ).lean();

    returns.forEach((r) => {
      const key = dayKey(r.date || r.createdAt);
      const ts = timeOf(r.createdAt, r.date);
      const billNo = String(r.returnNumber || r.returnId || '').trim();
      (r.items || []).forEach((it) => {
        const qty = num(it.returnQuantity ?? it.returnedQuantity);
        if (qty <= 0) return;
        const rate = num(it.effectiveUnitPrice ?? it.unitPrice);
        const value = num(it.refundAmount ?? it.lineTotal) || rate * qty;
        const damaged = String(it.itemCondition || '').toUpperCase() === 'DAMAGED';
        addMovement({
          date: key,
          ts,
          type: 'RETURN',
          direction: 'IN',
          billNo: billNo || '-',
          reference: r.originalInvoiceNumber ? `Inv ${r.originalInvoiceNumber}` : '',
          party: displayCustomerName(r.customerName),
          code: it.itemCode || it.sku,
          description: it.description || it.itemName || '',
          qty,
          // Damaged returns go to damaged stock, not to the sellable stock balance
          stockQty: damaged ? 0 : qty,
          discount: num(it.discountPercentage),
          rate: round2(rate),
          // A return gives money back: shown as a minus value, like a reversed bill
          value: -round2(value),
          note: damaged ? 'Damaged' : '',
        });
      });
    });

    // ---- IN: Damage Claim / exchange returns (CDR-xxxx) ----------------------
    // An Invoice Return also writes a copy here ("RET-0022-<code>"): those are
    // already shown above, so only the Damage Claim's own records are added.
    const invoiceReturnNos = new Set(
      returns.map((r) => String(r.returnNumber || r.returnId || '').trim().toUpperCase()).filter(Boolean)
    );
    const damageReturns = await mongoose.connection.db
      .collection('customerdamagereturns')
      .find(
        { status: { $nin: ['CANCELLED', 'REJECTED', 'cancelled', 'rejected'] }, stockUpdated: { $ne: false } },
        {
          projection: {
            returnNumber: 1, claimNumber: 1, claimDate: 1, date: 1, createdAt: 1, invoiceNumber: 1,
            customerName: 1, returnedItem: 1, itemCondition: 1, workflowType: 1, inspection: 1,
            replacement: 1, refundAmount: 1,
          },
        }
      )
      .toArray();

    damageReturns.forEach((d) => {
      const billNo = String(d.returnNumber || d.claimNumber || '').trim();
      const upper = billNo.toUpperCase();
      if ([...invoiceReturnNos].some((n) => upper === n || upper.startsWith(`${n}-`))) return;
      const ri = d.returnedItem || {};
      const qty = num(ri.returnedQuantity ?? ri.returnQuantity ?? ri.quantity);
      if (qty <= 0 || !ri.itemCode) return;
      const key = dayKey(d.claimDate || d.date || d.createdAt);
      const ts = timeOf(d.createdAt, d.claimDate || d.date);
      const rate = num(ri.unitPrice);
      // Same rule as the Damage Claim save: exchange or sellable = back to stock
      const good =
        String(d.workflowType || '').toUpperCase() === 'EXCHANGE' ||
        d.inspection?.conditionResult === 'SELLABLE_STOCK' ||
        (String(d.itemCondition || ri.itemCondition || '').toUpperCase() === 'GOOD');
      addMovement({
        date: key,
        ts,
        type: 'RETURN',
        direction: 'IN',
        billNo: billNo || '-',
        reference: d.invoiceNumber ? `Inv ${d.invoiceNumber}` : '',
        party: displayCustomerName(d.customerName),
        code: ri.itemCode,
        description: ri.description || '',
        qty,
        stockQty: good ? qty : 0,
        discount: 0,
        rate: round2(rate),
        value: -round2(num(d.refundAmount) || rate * qty),
        note: good ? 'Damage Claim' : 'Damaged',
      });
      // A replacement item given out leaves sellable stock
      const rp = d.replacement || {};
      const rq = num(rp.quantity);
      if (rp.issued && rp.itemCode && rq > 0) {
        const rr = num(rp.unitPrice);
        addMovement({
          date: key,
          ts,
          type: 'INVOICE',
          direction: 'OUT',
          billNo: billNo || '-',
          reference: d.invoiceNumber ? `Inv ${d.invoiceNumber}` : '',
          party: displayCustomerName(d.customerName),
          code: rp.itemCode,
          description: rp.description || '',
          qty: -rq,
          stockQty: -rq,
          discount: 0,
          rate: round2(rr),
          value: round2(rr * rq),
          note: 'Replacement',
        });
      }
    });

    // ---- OUT: supplier returns (Good Return Note) ---------------------------
    const supplierReturns = await mongoose.connection.db
      .collection('supplierreturns')
      .find(
        { isPosted: { $ne: false }, status: { $nin: ['deleted', 'cancelled'] } },
        {
          projection: {
            returnNumber: 1, grenNumber: 1, grnReference: 1, grnNumber: 1, date: 1, createdAt: 1,
            supplierName: 1, supplierCode: 1, lineItems: 1,
          },
        }
      )
      .toArray();

    supplierReturns.forEach((sr) => {
      const key = dayKey(sr.date || sr.createdAt);
      const ts = timeOf(sr.createdAt, sr.date);
      const billNo = String(sr.grenNumber || sr.returnNumber || '').trim();
      const grnRef = String(sr.grnReference || sr.grnNumber || '').trim();
      (sr.lineItems || []).forEach((li) => {
        const qty = num(li.qtyReturn ?? li.returnQuantity);
        if (qty <= 0) return;
        const rate = num(li.unitPrice ?? li.rate);
        const discount = num(li.discount);
        const value = num(li.returnValue) || num(li.value) || rate * qty * (1 - discount / 100);
        addMovement({
          date: key,
          ts,
          type: 'SUPPLIER_RETURN',
          direction: 'OUT',
          billNo: billNo || '-',
          reference: grnRef ? `GRN ${grnRef}` : '',
          party: String(sr.supplierName || sr.supplierCode || '').trim(),
          code: li.itemCode || li.code,
          description: li.description || '',
          qty: -qty,
          stockQty: -qty,
          discount,
          rate: round2(rate),
          value: -round2(value),
          note: '',
        });
      });
    });

    // ---- IN / OUT: stock adjustments ---------------------------------------
    const adjustments = await mongoose.connection.db
      .collection('stock_adjustments')
      .find(
        { status: { $ne: 'deleted' } },
        { projection: { adjustmentNumber: 1, no: 1, date: 1, createdAt: 1, adjustType: 1, adjustDirection: 1, remark: 1, lineItems: 1 } }
      )
      .toArray();

    adjustments.forEach((a) => {
      const key = dayKey(a.date || a.createdAt);
      const ts = timeOf(a.createdAt, a.date);
      const sign = a.adjustDirection === 'deduct' ? -1 : 1;
      const billNo = String(a.adjustmentNumber || a.no || '').trim();
      (a.lineItems || []).forEach((li) => {
        const qty = num(li.quantity);
        if (qty <= 0) return;
        const rate = num(li.cost);
        addMovement({
          date: key,
          ts,
          type: 'ADJUSTMENT',
          direction: sign > 0 ? 'IN' : 'OUT',
          billNo: billNo || '-',
          reference: String(a.adjustType || '').trim(),
          party: '',
          code: li.code,
          description: li.description || '',
          qty: sign * qty,
          stockQty: sign * qty,
          discount: num(li.discount),
          rate: round2(rate),
          value: round2(num(li.value) || rate * qty),
          note: String(a.remark || '').trim(),
        });
      });
    });

    // ---- Item master: description + current stock --------------------------
    const codes = [...new Set(movements.map((m) => m.code))];
    const masters = codes.length
      ? await Item.find({ code: { $in: codes } }, { code: 1, description: 1, stockInHand: 1, quantity: 1 }).lean()
      : [];
    const masterByCode = new Map(masters.map((mi) => [String(mi.code).trim().toUpperCase(), mi]));
    // Same stock field the invoice / GRN / adjustment code reads
    const stockOf = (mi) => num(mi.quantity !== undefined && mi.quantity !== null ? mi.quantity : mi.stockInHand);

    const sortKey = (m) => (m.type === 'ADJUSTMENT' ? (m.direction === 'IN' ? 'ADJ_IN' : 'ADJ_OUT') : m.type);
    const byDate = (a, b) =>
      a.date.localeCompare(b.date) ||
      a.ts - b.ts ||
      (TYPE_ORDER[sortKey(a)] ?? 9) - (TYPE_ORDER[sortKey(b)] ?? 9) ||
      String(a.billNo).localeCompare(String(b.billNo), undefined, { numeric: true });

    // ---- Group by item, opening balance and running balance -----------------
    const all = new Map();
    movements.forEach((m) => {
      const k = m.code.toUpperCase();
      if (!all.has(k)) all.set(k, []);
      all.get(k).push(m);
    });

    const items = [];
    all.forEach((list, k) => {
      const mi = masterByCode.get(k);
      const currentStock = mi ? stockOf(mi) : null;
      const movedSinceFrom = list.reduce((s, m) => s + num(m.stockQty), 0);
      const openingBalance = round2((currentStock ?? 0) - movedSinceFrom);

      list.sort(byDate);
      let balance = openingBalance;
      const inRange = [];
      list.forEach((m) => {
        if (to && m.date > to) return;
        balance = round2(balance + num(m.stockQty));
        inRange.push({ ...m, balance, docType: DOC_LABEL[m.type] || m.type, dateDisplay: displayDate(m.date) });
      });
      if (inRange.length === 0) return;
      const closingBalance = balance;

      const code = mi?.code || inRange[0].code;
      const description = mi?.description || inRange[0].description || '';

      // Item search only (code or description): a matching item shows its whole card
      if (q && !code.toLowerCase().includes(q) && !String(description).toLowerCase().includes(q)) return;
      let rows = inRange;
      if (dirFilter === 'IN') rows = rows.filter((m) => m.direction === 'IN');
      if (dirFilter === 'OUT') rows = rows.filter((m) => m.direction === 'OUT');
      if (rows.length === 0) return;

      const g = {
        code,
        description,
        currentStock,
        openingBalance,
        closingBalance,
        totalIn: 0,
        totalOut: 0,
        grnQty: 0,
        returnQty: 0,
        invoiceQty: 0,
        supplierReturnQty: 0,
        adjustInQty: 0,
        adjustOutQty: 0,
        inValue: 0,
        outValue: 0,
        // eslint-disable-next-line no-unused-vars
        movements: rows.map(({ ts, stockQty, ...rest }) => ({
          ...rest,
          inQty: rest.qty > 0 ? rest.qty : 0,
          outQty: rest.qty < 0 ? -rest.qty : 0,
        })),
      };
      g.movements.forEach((m) => {
        g.totalIn += m.inQty;
        g.totalOut += m.outQty;
        if (m.type === 'GRN') g.grnQty += m.inQty;
        if (m.type === 'RETURN') g.returnQty += m.inQty;
        if (m.type === 'INVOICE') g.invoiceQty += m.outQty;
        if (m.type === 'SUPPLIER_RETURN') g.supplierReturnQty += m.outQty;
        if (m.type === 'ADJUSTMENT') {
          g.adjustInQty += m.inQty;
          g.adjustOutQty += m.outQty;
        }
        if (m.direction === 'IN') g.inValue += Math.abs(m.value);
        else g.outValue += Math.abs(m.value);
      });
      g.net = round2(g.totalIn - g.totalOut);
      g.totalIn = round2(g.totalIn);
      g.totalOut = round2(g.totalOut);
      g.inValue = round2(g.inValue);
      g.outValue = round2(g.outValue);
      items.push(g);
    });

    items.sort((a, b) => String(a.code).localeCompare(String(b.code), undefined, { numeric: true }));

    // Typed the full item code: show only that item's bin card
    if (q) {
      const exact = items.filter((g) => String(g.code).trim().toLowerCase() === q);
      if (exact.length) items.splice(0, items.length, ...exact);
    }

    const shown = items.flatMap((g) => g.movements);
    const sum = (f) => round2(items.reduce((s, g) => s + num(g[f]), 0));
    const countBills = (t) => new Set(shown.filter((m) => m.type === t).map((m) => m.billNo)).size;
    const summary = {
      itemCount: items.length,
      movementCount: shown.length,
      totalIn: sum('totalIn'),
      totalOut: sum('totalOut'),
      grnQty: sum('grnQty'),
      returnQty: sum('returnQty'),
      invoiceQty: sum('invoiceQty'),
      supplierReturnQty: sum('supplierReturnQty'),
      adjustInQty: sum('adjustInQty'),
      adjustOutQty: sum('adjustOutQty'),
      net: round2(sum('totalIn') - sum('totalOut')),
      inValue: sum('inValue'),
      outValue: sum('outValue'),
      grnCount: countBills('GRN'),
      returnCount: countBills('RETURN'),
      invoiceCount: countBills('INVOICE'),
      supplierReturnCount: countBills('SUPPLIER_RETURN'),
      adjustmentCount: countBills('ADJUSTMENT'),
    };

    return res.status(200).json({
      success: true,
      reportType: 'bin_card',
      reportTitle: 'BINCARD REPORT',
      company: COMPANY_HEADER,
      filters: { startDate: from, endDate: to, search: q, itemCode: exactCode, type: dirFilter },
      summary,
      items,
    });
  } catch (error) {
    next(error);
  }
};
