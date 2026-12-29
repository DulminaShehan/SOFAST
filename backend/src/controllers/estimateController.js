import mongoose from 'mongoose';
import Estimate from '../models/Estimate.js';

const isDbConnected = () => mongoose.connection.readyState === 1;
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactRegex = (val) => new RegExp(`^${escapeRegex(String(val).trim())}$`, 'i');

const computeNextEstimateNo = async () => {
  const db = mongoose.connection.db;
  const docNum = await db.collection('docnumbers').findOne({ docType: 'EST' }).catch(() => null);
  const latest = await Estimate.findOne({ no: { $exists: true, $ne: null } })
    .sort({ no: -1, createdAt: -1 })
    .lean();

  const docCurrent = docNum && Number(docNum.currentNumber) ? Number(docNum.currentNumber) : 0;
  const latestCurrent = latest && Number(latest.no) ? Number(latest.no) : 0;

  const all = await Estimate.find({}, { estimateNumber: 1 }).lean();
  let maxSuffix = 0;
  all.forEach((rec) => {
    const m = String(rec.estimateNumber || '').match(/^EST-(\d+)$/i);
    if (m && m[1]) {
      const val = parseInt(m[1], 10);
      if (val < 1000000 && val > maxSuffix) maxSuffix = val;
    }
  });

  return Math.max(docCurrent, latestCurrent, maxSuffix) + 1;
};

// withDiscount=false keeps each line's discount on record (so it can be switched back on)
// but the estimate totals are the full selling price: no total discount.
const computeLinesAndTotals = (rawLines = [], withDiscount = true) => {
  let subtotal = 0;
  let totalDiscount = 0;
  let grandTotal = 0;

  const processed = rawLines.map((li) => {
    const qty = Math.max(0.0001, Number(li.quantity || 0));
    const sellingPrice = Math.max(0, round2(Number(li.sellingPrice || 0)));
    const discountPercentage = Math.min(100, Math.max(0, round2(Number(li.discountPercentage || 0))));
    const discountAmount = round2((sellingPrice * discountPercentage) / 100);
    const finalUnitPrice = Math.max(0, round2(sellingPrice - discountAmount));
    const totalValue = round2(finalUnitPrice * qty);

    subtotal = round2(subtotal + round2(sellingPrice * qty));
    totalDiscount = round2(totalDiscount + round2(discountAmount * qty));
    grandTotal = round2(grandTotal + totalValue);

    return {
      itemId: li.itemId || null,
      code: String(li.code || '').trim(),
      description: String(li.description || '').trim(),
      quantity: round2(qty),
      sellingPrice,
      useSellingPrice: li.useSellingPrice !== false,
      discountPercentage,
      discountAmount,
      finalUnitPrice,
      totalValue,
    };
  });

  return {
    lineItems: processed,
    totalItems: processed.length,
    subtotal,
    totalDiscount: withDiscount ? totalDiscount : 0,
    grandTotal: withDiscount ? grandTotal : subtotal,
    withDiscount,
  };
};

/**
 * @route   GET /api/estimates/next-number
 */
export const getNextEstimateNumber = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(200).json({ success: true, data: { no: 1, estimateNumber: 'EST-0001' } });
    }
    const nextNo = await computeNextEstimateNo();
    return res.status(200).json({
      success: true,
      data: { no: nextNo, estimateNumber: `EST-${String(nextNo).padStart(4, '0')}` },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/estimates
 */
export const getEstimates = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(200).json({ success: true, data: [] });
    }
    const {
      estimateNumber = '',
      customerName = '',
      vehicleNumber = '',
      insuranceCompany = '',
      startDate = '',
      endDate = '',
      search = '',
    } = req.query;

    const query = { status: { $ne: 'Deleted' } };

    if (estimateNumber.trim()) query.estimateNumber = new RegExp(escapeRegex(estimateNumber.trim()), 'i');
    if (customerName.trim()) query.customerName = new RegExp(escapeRegex(customerName.trim()), 'i');
    if (vehicleNumber.trim()) query.vehicleNumber = new RegExp(escapeRegex(vehicleNumber.trim()), 'i');
    if (insuranceCompany.trim()) query.insuranceCompany = new RegExp(escapeRegex(insuranceCompany.trim()), 'i');

    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = String(startDate).trim();
      if (endDate) query.date.$lte = String(endDate).trim();
    }

    if (search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), 'i');
      query.$or = [
        { estimateNumber: rx },
        { customerName: rx },
        { vehicleNumber: rx },
        { insuranceCompany: rx },
      ];
    }

    const list = await Estimate.find(query).sort({ createdAt: -1 }).limit(200).lean();
    return res.status(200).json({ success: true, data: list });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/estimates/:id
 */
export const getEstimateById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const query = mongoose.Types.ObjectId.isValid(id)
      ? { _id: id }
      : { estimateNumber: exactRegex(id) };
    const doc = await Estimate.findOne(query).lean();
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Estimate not found' });
    }
    return res.status(200).json({ success: true, data: doc });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/estimates
 * @desc    Save a new Estimate (quotation only — does NOT modify stock or invoices)
 */
export const createEstimate = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(503).json({ success: false, message: 'Database is not connected' });
    }

    const {
      estimateNumber,
      date,
      customerId = null,
      customerCode = '',
      customerName = '',
      customerTelephone = '',
      customerAddress = '',
      vehicleNumber = '',
      insuranceCompany = '',
      remarks = '',
      lineItems = [],
      withDiscount = true,
    } = req.body;

    if (!String(customerName).trim()) {
      return res.status(400).json({ success: false, message: 'Customer Name is required' });
    }
    if (!Array.isArray(lineItems) || lineItems.length === 0) {
      return res.status(400).json({ success: false, message: 'Please add at least one item to the Estimate' });
    }

    const nextNo = await computeNextEstimateNo();
    const finalEstNo = String(estimateNumber || '').trim() || `EST-${String(nextNo).padStart(4, '0')}`;

    const dup = await Estimate.findOne({ estimateNumber: exactRegex(finalEstNo) });
    if (dup) {
      return res.status(409).json({ success: false, message: `Estimate '${finalEstNo}' already exists` });
    }

    const m = finalEstNo.match(/^EST-(\d+)$/i);
    const noVal = m ? parseInt(m[1], 10) : nextNo;
    const computed = computeLinesAndTotals(lineItems, withDiscount !== false);

    const created = await Estimate.create({
      no: noVal,
      estimateNumber: finalEstNo,
      date: String(date || new Date().toISOString().split('T')[0]).trim(),
      customerId,
      customerCode: String(customerCode || '').trim(),
      customerName: String(customerName).trim(),
      customerTelephone: String(customerTelephone || '').trim(),
      customerAddress: String(customerAddress || '').trim(),
      vehicleNumber: String(vehicleNumber || '').trim().toUpperCase(),
      insuranceCompany: String(insuranceCompany || '').trim(),
      remarks: String(remarks || '').trim(),
      ...computed,
      status: 'Active',
      createdBy: req.headers['x-username'] || 'admin',
    });

    await mongoose.connection.db
      .collection('docnumbers')
      .updateOne({ docType: 'EST' }, { $max: { currentNumber: noVal } }, { upsert: true })
      .catch(() => {});

    return res.status(201).json({
      success: true,
      message: `Estimate ${created.estimateNumber} saved successfully`,
      data: created,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   PUT /api/estimates/:id
 * @desc    Update an existing Estimate (does NOT modify stock or invoices)
 */
export const updateEstimate = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(503).json({ success: false, message: 'Database is not connected' });
    }

    const { id } = req.params;
    const existing = await Estimate.findById(id);
    if (!existing || existing.status === 'Deleted') {
      return res.status(404).json({ success: false, message: 'Estimate not found' });
    }

    const {
      date,
      customerId,
      customerCode,
      customerName,
      customerTelephone,
      customerAddress,
      vehicleNumber,
      insuranceCompany,
      remarks,
      lineItems,
      withDiscount,
    } = req.body;

    if (!String(customerName || '').trim()) {
      return res.status(400).json({ success: false, message: 'Customer Name is required' });
    }
    if (!Array.isArray(lineItems) || lineItems.length === 0) {
      return res.status(400).json({ success: false, message: 'At least one item is required' });
    }

    const keepDiscount = withDiscount !== undefined ? withDiscount !== false : existing.withDiscount !== false;
    const computed = computeLinesAndTotals(lineItems, keepDiscount);

    existing.date = String(date || existing.date).trim();
    existing.customerId = customerId !== undefined ? customerId : existing.customerId;
    existing.customerCode = customerCode !== undefined ? String(customerCode).trim() : existing.customerCode;
    existing.customerName = String(customerName).trim();
    existing.customerTelephone = customerTelephone !== undefined ? String(customerTelephone).trim() : existing.customerTelephone;
    existing.customerAddress = customerAddress !== undefined ? String(customerAddress).trim() : existing.customerAddress;
    existing.vehicleNumber = vehicleNumber !== undefined ? String(vehicleNumber).trim().toUpperCase() : existing.vehicleNumber;
    existing.insuranceCompany = insuranceCompany !== undefined ? String(insuranceCompany).trim() : existing.insuranceCompany;
    existing.remarks = remarks !== undefined ? String(remarks).trim() : existing.remarks;
    existing.lineItems = computed.lineItems;
    existing.totalItems = computed.totalItems;
    existing.subtotal = computed.subtotal;
    existing.totalDiscount = computed.totalDiscount;
    existing.grandTotal = computed.grandTotal;
    existing.withDiscount = computed.withDiscount;

    await existing.save();

    return res.status(200).json({
      success: true,
      message: `Estimate ${existing.estimateNumber} updated successfully`,
      data: existing,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   DELETE /api/estimates/:id
 * @desc    Delete Estimate (does NOT modify stock)
 */
export const deleteEstimate = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(503).json({ success: false, message: 'Database is not connected' });
    }
    const { id } = req.params;
    const existing = await Estimate.findById(id);
    if (!existing || existing.status === 'Deleted') {
      return res.status(404).json({ success: false, message: 'Estimate not found' });
    }

    existing.status = 'Deleted';
    await existing.save();

    return res.status(200).json({
      success: true,
      message: `Estimate ${existing.estimateNumber} deleted`,
    });
  } catch (error) {
    next(error);
  }
};
