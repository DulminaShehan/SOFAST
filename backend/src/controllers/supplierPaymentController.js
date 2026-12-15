import mongoose from 'mongoose';
import Grn from '../models/Grn.js';
import Supplier from '../models/Supplier.js';
import SupplierPayment from '../models/SupplierPayment.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const toIsoDateOnly = (val) => {
  if (!val) return '';
  const d = new Date(val);
  if (isNaN(d.getTime())) return '';
  return d.toISOString().split('T')[0];
};

const subtractCalendarDays = (dateStr, days) => {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return '';
  const dt = new Date(Date.UTC(y, m - 1, d - days));
  return dt.toISOString().split('T')[0];
};

const diffCalendarDays = (targetDateStr, fromDateStr) => {
  if (!targetDateStr || !fromDateStr) return null;
  const [ty, tm, td] = targetDateStr.split('-').map(Number);
  const [fy, fm, fd] = fromDateStr.split('-').map(Number);
  const targetMs = Date.UTC(ty, tm - 1, td);
  const fromMs = Date.UTC(fy, fm - 1, fd);
  return Math.round((targetMs - fromMs) / 86400000);
};

const formatMoneyPlain = (n) =>
  Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const computeGrnPayableStatus = (grn, paidAmount, todayStr) => {
  const grnTotal = round2(Math.max(0, Number(grn.grnValue ?? grn.totalValue ?? 0)));
  const amountPaid = round2(Math.max(0, Number(paidAmount || 0)));
  const remainingAmount = round2(Math.max(0, grnTotal - amountPaid));
  const cleanRemaining = remainingAmount <= 0.005 ? 0 : remainingAmount;

  const payDateStr = toIsoDateOnly(grn.payDate);
  const reminderDateStr = payDateStr ? subtractCalendarDays(payDateStr, 5) : '';
  const daysRemaining = payDateStr ? diffCalendarDays(payDateStr, todayStr) : null;

  let paymentStatus = 'Upcoming';
  if (cleanRemaining <= 0) {
    paymentStatus = 'Fully Paid';
  } else if (payDateStr && daysRemaining !== null) {
    if (daysRemaining < 0) {
      paymentStatus = 'Overdue';
    } else if (daysRemaining === 0) {
      paymentStatus = 'Due Today';
    } else if (daysRemaining >= 1 && daysRemaining <= 5) {
      paymentStatus = 'Reminder Due';
    } else if (amountPaid > 0.005) {
      paymentStatus = 'Partially Paid';
    } else {
      paymentStatus = 'Upcoming';
    }
  } else if (amountPaid > 0.005) {
    paymentStatus = 'Partially Paid';
  }

  const isReminderActive =
    cleanRemaining > 0 &&
    Boolean(reminderDateStr) &&
    todayStr >= reminderDateStr;

  const isDueWithin5Days =
    cleanRemaining > 0 &&
    daysRemaining !== null &&
    daysRemaining >= 0 &&
    daysRemaining <= 5;

  return {
    grnTotal,
    amountPaid,
    remainingAmount: cleanRemaining,
    payDateStr,
    reminderDateStr,
    daysRemaining,
    paymentStatus,
    isOverdue: paymentStatus === 'Overdue',
    isReminderActive,
    isDueWithin5Days,
  };
};

const buildReminderMessage = (supplierName, remainingAmount, daysRemaining) => {
  const amtText = `Rs. ${formatMoneyPlain(remainingAmount)}`;
  const supp = supplierName || 'Supplier';
  if (daysRemaining < 0) {
    const overdueDays = Math.abs(daysRemaining);
    return `Payment of ${amtText} to ${supp} is overdue by ${overdueDays} day${overdueDays === 1 ? '' : 's'}.`;
  }
  if (daysRemaining === 0) {
    return `Payment of ${amtText} to ${supp} is due today.`;
  }
  return `Payment of ${amtText} to ${supp} is due in ${daysRemaining} day${daysRemaining === 1 ? '' : 's'}.`;
};

const loadEnrichedPayables = async () => {
  const todayStr = new Date().toISOString().split('T')[0];

  const [grns, paymentAgg, suppliers] = await Promise.all([
    Grn.find({ status: { $ne: 'cancelled' } })
      .sort({ date: -1, createdAt: -1 })
      .lean(),
    SupplierPayment.aggregate([
      { $match: { status: 'active' } },
      {
        $group: {
          _id: '$grnNumber',
          totalPaid: { $sum: '$amount' },
          paymentCount: { $sum: 1 },
          lastPaymentDate: { $max: '$paymentDate' },
        },
      },
    ]),
    Supplier.find({}).lean(),
  ]);

  const paymentMap = new Map();
  for (const p of paymentAgg) {
    paymentMap.set(String(p._id), p);
  }

  const supplierMap = new Map();
  for (const s of suppliers) {
    if (s.code) supplierMap.set(String(s.code).trim().toLowerCase(), s);
  }

  const summary = {
    totalOutstandingSuppliers: 0,
    totalUnpaidGrns: 0,
    totalSupplierPayables: 0,
    totalAmountPaid: 0,
    totalRemainingAmount: 0,
    paymentsDueWithin5Days: 0,
    paymentsDueWithin5DaysAmount: 0,
    overduePayments: 0,
    overdueAmount: 0,
    fullyPaidGrns: 0,
  };

  const outstandingSupplierSet = new Set();
  const reminders = [];

  const enrichedRows = grns.map((g) => {
    const payInfo = paymentMap.get(String(g.grnNumber)) || {
      totalPaid: 0,
      paymentCount: 0,
      lastPaymentDate: null,
    };

    const suppKey = String(g.supplierCode || g.supplier || '').trim().toLowerCase();
    const supp = supplierMap.get(suppKey);
    const resolvedSuppName = g.supplierName || supp?.name || '';

    const calc = computeGrnPayableStatus(g, payInfo.totalPaid, todayStr);

    summary.totalSupplierPayables = round2(summary.totalSupplierPayables + calc.grnTotal);
    summary.totalAmountPaid = round2(summary.totalAmountPaid + calc.amountPaid);
    summary.totalRemainingAmount = round2(summary.totalRemainingAmount + calc.remainingAmount);

    if (calc.remainingAmount > 0) {
      summary.totalUnpaidGrns += 1;
      if (suppKey) outstandingSupplierSet.add(suppKey);
    } else {
      summary.fullyPaidGrns += 1;
    }

    if (calc.isDueWithin5Days) {
      summary.paymentsDueWithin5Days += 1;
      summary.paymentsDueWithin5DaysAmount = round2(
        summary.paymentsDueWithin5DaysAmount + calc.remainingAmount
      );
    }

    if (calc.paymentStatus === 'Overdue') {
      summary.overduePayments += 1;
      summary.overdueAmount = round2(summary.overdueAmount + calc.remainingAmount);
    }

    if (calc.isReminderActive) {
      reminders.push({
        id: `REM-${g.grnNumber}-${calc.payDateStr}`,
        grnNumber: g.grnNumber,
        supplierCode: g.supplierCode || g.supplier || '',
        supplierName: resolvedSuppName,
        supplierInvoiceNo: g.supplierInvoiceNo || g.invoice || '',
        remainingAmount: calc.remainingAmount,
        supplierPaymentDueDate: calc.payDateStr,
        reminderDate: calc.reminderDateStr,
        daysRemaining: calc.daysRemaining,
        paymentStatus: calc.paymentStatus,
        isOverdue: calc.isOverdue,
        message: buildReminderMessage(resolvedSuppName, calc.remainingAmount, calc.daysRemaining),
      });
    }

    return {
      _id: g._id,
      grnNumber: g.grnNumber,
      grnDate: g.date || g.createdAt,
      payDate: g.payDate || null,
      supplierPaymentDueDate: calc.payDateStr || null,
      reminderDate: calc.reminderDateStr || null,
      daysRemaining: calc.daysRemaining,
      isReminderActive: calc.isReminderActive,
      supplierCode: g.supplierCode || g.supplier || '',
      supplierName: resolvedSuppName,
      supplierTelephone: supp?.telephone || supp?.telephone1 || supp?.telephone2 || '',
      supplierAddress: supp?.address || '',
      supplierInvoiceNo: g.supplierInvoiceNo || g.invoice || '',
      paidBy: g.paidBy || 'Cash',
      grnTotalAmount: calc.grnTotal,
      amountPaid: calc.amountPaid,
      remainingAmount: calc.remainingAmount,
      paymentStatus: calc.paymentStatus,
      isOverdue: calc.isOverdue,
      paymentCount: payInfo.paymentCount || 0,
      lastPaymentDate: payInfo.lastPaymentDate || null,
      grnStatus: g.status || 'active',
      isPosted: Boolean(g.isPosted),
      remark: g.remark || '',
    };
  });

  summary.totalOutstandingSuppliers = outstandingSupplierSet.size;
  reminders.sort((a, b) => (a.daysRemaining ?? 999) - (b.daysRemaining ?? 999));

  return { enrichedRows, summary, reminders, suppliers };
};

/**
 * GET /api/have-to-pay
 * Lists all non-cancelled GRNs with 5-day reminder calculation, status, and summary cards.
 */
export const getHaveToPayList = async (req, res, next) => {
  try {
    const {
      status = 'all',
      supplierCode = '',
      supplierName = '',
      grnNumber = '',
      dateFrom = '',
      dateTo = '',
      search = '',
    } = req.query;

    const { enrichedRows, summary, reminders, suppliers } = await loadEnrichedPayables();

    const statusNorm = String(status || 'all').trim().toLowerCase();
    const suppCodeFilter = String(supplierCode || '').trim().toLowerCase();
    const suppNameFilter = String(supplierName || '').trim().toLowerCase();
    const grnFilter = String(grnNumber || '').trim().toLowerCase();
    const searchNorm = String(search || '').trim().toLowerCase();

    const filteredRows = enrichedRows.filter((row) => {
      if (statusNorm && statusNorm !== 'all') {
        const rowStatusNorm = row.paymentStatus.toLowerCase().replace(/\s+/g, '_');
        if (statusNorm !== rowStatusNorm) {
          return false;
        }
      }

      if (suppCodeFilter && !row.supplierCode.toLowerCase().includes(suppCodeFilter)) {
        return false;
      }
      if (suppNameFilter && !row.supplierName.toLowerCase().includes(suppNameFilter)) {
        return false;
      }
      if (grnFilter && !String(row.grnNumber).toLowerCase().includes(grnFilter)) {
        return false;
      }

      if (dateFrom) {
        const rowDate = toIsoDateOnly(row.grnDate);
        if (!rowDate || rowDate < dateFrom) return false;
      }
      if (dateTo) {
        const rowDate = toIsoDateOnly(row.grnDate);
        if (!rowDate || rowDate > dateTo) return false;
      }

      if (searchNorm) {
        const matches =
          String(row.grnNumber).toLowerCase().includes(searchNorm) ||
          row.supplierCode.toLowerCase().includes(searchNorm) ||
          row.supplierName.toLowerCase().includes(searchNorm) ||
          row.supplierInvoiceNo.toLowerCase().includes(searchNorm);
        if (!matches) return false;
      }

      return true;
    });

    return res.status(200).json({
      success: true,
      data: filteredRows,
      summary,
      reminders,
      suppliers: suppliers.map((s) => ({
        _id: s._id,
        code: s.code,
        name: s.name,
        telephone: s.telephone || s.telephone1 || s.telephone2 || '',
        address: s.address || '',
      })),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/have-to-pay/reminders
 * Returns active 5-day supplier payment reminders (and overdue alerts) for non-paid GRNs.
 */
export const getSupplierPaymentReminders = async (req, res, next) => {
  try {
    const { reminders, summary } = await loadEnrichedPayables();
    return res.status(200).json({
      success: true,
      data: reminders,
      count: reminders.length,
      summary: {
        paymentsDueWithin5Days: summary.paymentsDueWithin5Days,
        overduePayments: summary.overduePayments,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/have-to-pay/grn/:grnNumber
 * Returns supplier details, GRN payable summary, and payment history for one GRN.
 */
export const getGrnPayableDetails = async (req, res, next) => {
  try {
    const { grnNumber } = req.params;
    const grn = await Grn.findOne({
      grnNumber: String(grnNumber).trim(),
      status: { $ne: 'cancelled' },
    }).lean();

    if (!grn) {
      return res.status(404).json({
        success: false,
        message: `GRN '${grnNumber}' not found or cancelled`,
      });
    }

    const [supplier, payments] = await Promise.all([
      Supplier.findOne({ code: grn.supplierCode || grn.supplier }).lean(),
      SupplierPayment.find({
        grnNumber: grn.grnNumber,
        status: 'active',
      })
        .sort({ paymentDate: -1, createdAt: -1 })
        .lean(),
    ]);

    const totalPaid = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
    const todayStr = new Date().toISOString().split('T')[0];
    const calc = computeGrnPayableStatus(grn, totalPaid, todayStr);

    return res.status(200).json({
      success: true,
      data: {
        grn: {
          _id: grn._id,
          grnNumber: grn.grnNumber,
          grnDate: grn.date || grn.createdAt,
          payDate: grn.payDate || null,
          supplierPaymentDueDate: calc.payDateStr || null,
          reminderDate: calc.reminderDateStr || null,
          daysRemaining: calc.daysRemaining,
          supplierInvoiceNo: grn.supplierInvoiceNo || grn.invoice || '',
          paidBy: grn.paidBy || 'Cash',
          grnTotalAmount: calc.grnTotal,
          amountPaid: calc.amountPaid,
          remainingAmount: calc.remainingAmount,
          paymentStatus: calc.paymentStatus,
          isOverdue: calc.isOverdue,
          remark: grn.remark || '',
        },
        supplier: {
          code: supplier?.code || grn.supplierCode || '',
          name: supplier?.name || grn.supplierName || '',
          address: supplier?.address || '',
          telephone: supplier?.telephone || supplier?.telephone1 || supplier?.telephone2 || '',
        },
        payments,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/have-to-pay/history
 * Lists supplier payment history with optional filters.
 */
export const getSupplierPaymentHistory = async (req, res, next) => {
  try {
    const {
      grnNumber = '',
      supplierCode = '',
      supplierName = '',
      paymentMethod = '',
      dateFrom = '',
      dateTo = '',
    } = req.query;

    const query = { status: 'active' };
    if (grnNumber.trim()) {
      query.grnNumber = { $regex: grnNumber.trim(), $options: 'i' };
    }
    if (supplierCode.trim()) {
      query.supplierCode = { $regex: supplierCode.trim(), $options: 'i' };
    }
    if (supplierName.trim()) {
      query.supplierName = { $regex: supplierName.trim(), $options: 'i' };
    }
    if (paymentMethod.trim() && paymentMethod !== 'all') {
      query.paymentMethod = paymentMethod.trim();
    }
    if (dateFrom || dateTo) {
      query.paymentDate = {};
      if (dateFrom) query.paymentDate.$gte = new Date(`${dateFrom}T00:00:00.000Z`);
      if (dateTo) query.paymentDate.$lte = new Date(`${dateTo}T23:59:59.999Z`);
    }

    const payments = await SupplierPayment.find(query)
      .sort({ paymentDate: -1, createdAt: -1 })
      .limit(500)
      .lean();

    return res.status(200).json({
      success: true,
      data: payments,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/have-to-pay/pay
 * Atomically records a supplier payment against an existing non-cancelled GRN.
 * Never modifies stock quantities or GRN line items.
 */
export const recordSupplierPayment = async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    const {
      grnNumber,
      paymentDate,
      amount,
      paymentMethod = 'Cash',
      chequeNumber = '',
      chequeDate = null,
      bankName = '',
      paymentReference = '',
      remarks = '',
      idempotencyKey = '',
    } = req.body;

    if (!grnNumber || String(grnNumber).trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'GRN Number is required',
      });
    }

    const parsedAmount = round2(Number(amount));
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Payment amount must be greater than 0',
      });
    }

    const allowedMethods = ['Cash', 'Card', 'Bank Transfer', 'Cheque'];
    if (!allowedMethods.includes(paymentMethod)) {
      return res.status(400).json({
        success: false,
        message: `Invalid payment method. Allowed: ${allowedMethods.join(', ')}`,
      });
    }

    const cleanIdempotencyKey = idempotencyKey ? String(idempotencyKey).trim() : '';
    if (cleanIdempotencyKey) {
      const existingDup = await SupplierPayment.findOne({ idempotencyKey: cleanIdempotencyKey }).lean();
      if (existingDup) {
        return res.status(409).json({
          success: false,
          message: `Duplicate payment submission prevented (Payment ${existingDup.paymentNumber} already recorded).`,
          data: existingDup,
        });
      }
    }

    let createdPayment = null;
    let updatedBalance = null;

    await session.withTransaction(async () => {
      const grn = await Grn.findOne({
        grnNumber: String(grnNumber).trim(),
        status: { $ne: 'cancelled' },
      }).session(session);

      if (!grn) {
        const err = new Error(`GRN '${grnNumber}' not found or cancelled`);
        err.statusCode = 404;
        throw err;
      }

      const existingPayments = await SupplierPayment.find({
        grnNumber: grn.grnNumber,
        status: 'active',
      })
        .session(session)
        .lean();

      const alreadyPaid = round2(
        existingPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
      );
      const grnTotal = round2(Math.max(0, Number(grn.grnValue ?? grn.totalValue ?? 0)));
      const remaining = round2(Math.max(0, grnTotal - alreadyPaid));

      if (remaining <= 0.005) {
        const err = new Error(`GRN '${grn.grnNumber}' is already Fully Paid.`);
        err.statusCode = 400;
        throw err;
      }

      if (parsedAmount > remaining + 0.005) {
        const err = new Error(
          `Payment amount (Rs. ${parsedAmount.toFixed(2)}) exceeds remaining payable (Rs. ${remaining.toFixed(2)}).`
        );
        err.statusCode = 400;
        throw err;
      }

      const db = mongoose.connection.db;
      const docSeq = await db.collection('docnumbers').findOneAndUpdate(
        { docType: 'SUPPLIER_PAYMENT' },
        { $inc: { currentNumber: 1 } },
        { upsert: true, returnDocument: 'after', session }
      );
      let nextNo = Number(docSeq?.currentNumber || docSeq?.value?.currentNumber || 1);
      if (isNaN(nextNo) || nextNo < 1) nextNo = 1;
      const paymentNumber = `SPAY-${String(nextNo).padStart(4, '0')}`;

      const parsedPayDate = paymentDate ? new Date(paymentDate) : new Date();
      const parsedChequeDate =
        paymentMethod === 'Cheque' && chequeDate ? new Date(chequeDate) : null;

      const recordedBy =
        req.user?.username || req.user?.fullName || req.user?.name || 'Admin';

      const [doc] = await SupplierPayment.create(
        [
          {
            paymentNumber,
            no: nextNo,
            grnId: grn._id,
            grnNumber: grn.grnNumber,
            supplierCode: grn.supplierCode || grn.supplier || '',
            supplierName: grn.supplierName || '',
            supplierInvoiceNo: grn.supplierInvoiceNo || grn.invoice || '',
            paymentDate: isNaN(parsedPayDate.getTime()) ? new Date() : parsedPayDate,
            amount: parsedAmount,
            paymentMethod,
            chequeNumber: paymentMethod === 'Cheque' ? String(chequeNumber).trim() : '',
            chequeDate: parsedChequeDate && !isNaN(parsedChequeDate.getTime()) ? parsedChequeDate : null,
            bankName: bankName ? String(bankName).trim() : '',
            paymentReference: paymentReference ? String(paymentReference).trim() : '',
            remarks: remarks ? String(remarks).trim() : '',
            recordedBy,
            ...(cleanIdempotencyKey ? { idempotencyKey: cleanIdempotencyKey } : {}),
            status: 'active',
          },
        ],
        { session }
      );

      const newAmountPaid = round2(alreadyPaid + parsedAmount);
      const todayStr = new Date().toISOString().split('T')[0];
      const postCalc = computeGrnPayableStatus(grn, newAmountPaid, todayStr);

      grn.amountPaid = newAmountPaid;
      grn.paymentStatus = postCalc.remainingAmount <= 0 ? 'paid' : 'partial';
      await grn.save({ session });

      createdPayment = doc;
      updatedBalance = {
        grnNumber: grn.grnNumber,
        grnTotalAmount: postCalc.grnTotal,
        amountPaid: postCalc.amountPaid,
        remainingAmount: postCalc.remainingAmount,
        paymentStatus: postCalc.paymentStatus,
      };
    });

    return res.status(201).json({
      success: true,
      message: `Payment ${createdPayment.paymentNumber} of Rs. ${parsedAmount.toFixed(2)} recorded for GRN ${createdPayment.grnNumber}`,
      data: createdPayment,
      balance: updatedBalance,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    next(error);
  } finally {
    await session.endSession();
  }
};
