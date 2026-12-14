import mongoose from 'mongoose';
import StockAdjustment from '../models/StockAdjustment.js';
import AdjustmentType from '../models/AdjustmentType.js';
import Item from '../models/Item.js';

const isDbConnected = () => mongoose.connection.readyState === 1;
const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactCodeRegex = (code) => new RegExp(`^${escapeRegex(String(code).trim())}$`, 'i');
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

const DEFAULT_ADJUSTMENT_TYPES = [
  { name: 'Manual Stock Add', direction: 'add', description: 'Manual stock addition without GRN' },
  { name: 'Opening Stock', direction: 'add', description: 'Initial opening stock balance entry' },
  { name: 'Stock Count Gain', direction: 'add', description: 'Physical stock count surplus adjustment' },
  { name: 'Stock Count Short', direction: 'deduct', description: 'Physical stock count shortage adjustment' },
  { name: 'Sample / Promo Issue', direction: 'deduct', description: 'Stock issued as sample or promotion' },
];

const ensureDefaultTypes = async () => {
  if (!isDbConnected()) return;
  const count = await AdjustmentType.countDocuments();
  if (count === 0) {
    await AdjustmentType.insertMany(DEFAULT_ADJUSTMENT_TYPES, { ordered: false }).catch(() => {});
  }
};

const computeNextAdjustmentNo = async () => {
  const db = mongoose.connection.db;
  const docNum = await db.collection('docnumbers').findOne({ docType: 'ADJ' }).catch(() => null);
  const latest = await StockAdjustment.findOne({ no: { $exists: true, $ne: null } })
    .sort({ no: -1, createdAt: -1 })
    .lean();

  let docCurrent = docNum && Number(docNum.currentNumber) ? Number(docNum.currentNumber) : 0;
  let latestCurrent = latest && Number(latest.no) ? Number(latest.no) : 0;

  const all = await StockAdjustment.find({}, { adjustmentNumber: 1 }).lean();
  let maxSuffix = 0;
  all.forEach((rec) => {
    const m = String(rec.adjustmentNumber || '').match(/^ADJ-(\d+)$/i);
    if (m && m[1]) {
      const val = parseInt(m[1], 10);
      if (val < 1000000 && val > maxSuffix) maxSuffix = val;
    }
  });

  return Math.max(docCurrent, latestCurrent, maxSuffix) + 1;
};

const findItemForLine = async (line) => {
  if (line.itemId && mongoose.Types.ObjectId.isValid(String(line.itemId))) {
    const byId = await Item.findById(line.itemId);
    if (byId) return byId;
  }
  const code = String(line.code || '').trim();
  const barcode = String(line.barcode || '').trim();
  const orConditions = [];
  if (code) {
    orConditions.push({ code: exactCodeRegex(code) });
    orConditions.push({ barcode: exactCodeRegex(code) });
  }
  if (barcode) {
    orConditions.push({ barcode: exactCodeRegex(barcode) });
  }
  if (orConditions.length === 0) return null;
  return Item.findOne({ $or: orConditions });
};

/**
 * @route   GET /api/stock-adjustments/next-number
 */
export const getNextAdjustmentNumber = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(200).json({
        success: true,
        data: { no: 1, adjustmentNumber: 'ADJ-0001' },
      });
    }
    const nextNo = await computeNextAdjustmentNo();
    const adjustmentNumber = `ADJ-${String(nextNo).padStart(4, '0')}`;
    return res.status(200).json({
      success: true,
      data: { no: nextNo, adjustmentNumber },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/stock-adjustments/types
 */
export const getAdjustmentTypes = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(200).json({ success: true, data: DEFAULT_ADJUSTMENT_TYPES });
    }
    await ensureDefaultTypes();
    const types = await AdjustmentType.find({ isActive: { $ne: false } })
      .sort({ name: 1 })
      .lean();
    return res.status(200).json({ success: true, data: types });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/stock-adjustments/types
 */
export const createAdjustmentType = async (req, res, next) => {
  try {
    const { name, direction = 'add', description = '' } = req.body;
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      return res.status(400).json({ success: false, message: 'Adjust type name is required' });
    }

    if (!isDbConnected()) {
      return res.status(503).json({ success: false, message: 'Database is not connected' });
    }

    const existing = await AdjustmentType.findOne({ name: exactCodeRegex(cleanName) });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: `Adjust type '${cleanName}' already exists`,
      });
    }

    const created = await AdjustmentType.create({
      name: cleanName,
      direction: direction === 'deduct' ? 'deduct' : 'add',
      description: String(description || '').trim(),
      isActive: true,
    });

    return res.status(201).json({
      success: true,
      message: `Adjust type '${created.name}' added`,
      data: created,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/stock-adjustments
 */
export const getStockAdjustments = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(200).json({ success: true, data: [] });
    }
    const { search = '' } = req.query;
    const query = { status: { $ne: 'deleted' } };
    if (search && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), 'i');
      query.$or = [
        { adjustmentNumber: rx },
        { adjustType: rx },
        { 'lineItems.code': rx },
        { 'lineItems.description': rx },
      ];
    }
    const list = await StockAdjustment.find(query)
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    return res.status(200).json({ success: true, data: list });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/stock-adjustments/:id
 */
export const getStockAdjustmentById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const query = mongoose.Types.ObjectId.isValid(id)
      ? { _id: id }
      : { adjustmentNumber: exactCodeRegex(id) };
    const doc = await StockAdjustment.findOne(query).lean();
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Stock adjustment not found' });
    }
    return res.status(200).json({ success: true, data: doc });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/stock-adjustments
 */
export const createStockAdjustment = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(503).json({ success: false, message: 'Database is not connected' });
    }

    const { adjustmentNumber, date, adjustType, adjustDirection, remark = '', lineItems = [] } = req.body;

    if (!date || !adjustType) {
      return res.status(400).json({
        success: false,
        message: 'Date and Adjust Type are required',
      });
    }

    if (!Array.isArray(lineItems) || lineItems.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please add at least one item before saving',
      });
    }

    // Determine direction from AdjustmentType if not explicitly sent
    let direction = adjustDirection;
    if (!direction) {
      const typeDoc = await AdjustmentType.findOne({ name: exactCodeRegex(adjustType) }).lean();
      direction = typeDoc?.direction === 'deduct' ? 'deduct' : 'add';
    }
    const sign = direction === 'deduct' ? -1 : 1;

    // Resolve adjustment number
    const nextNo = await computeNextAdjustmentNo();
    const finalAdjNo = String(adjustmentNumber || '').trim() || `ADJ-${String(nextNo).padStart(4, '0')}`;
    const existingAdj = await StockAdjustment.findOne({ adjustmentNumber: exactCodeRegex(finalAdjNo) });
    if (existingAdj) {
      return res.status(400).json({
        success: false,
        message: `Adjustment No '${finalAdjNo}' already exists`,
      });
    }

    const numMatch = finalAdjNo.match(/^ADJ-(\d+)$/i);
    const noVal = numMatch ? parseInt(numMatch[1], 10) : nextNo;

    // Validate & resolve all items first before mutating stock
    const resolvedUpdates = [];
    for (const rawLine of lineItems) {
      const qty = Number(rawLine.quantity || 0);
      if (qty <= 0) {
        return res.status(400).json({
          success: false,
          message: `Quantity must be greater than 0 for item ${rawLine.code || ''}`,
        });
      }
      const itemDoc = await findItemForLine(rawLine);
      if (!itemDoc) {
        return res.status(404).json({
          success: false,
          message: `Item '${rawLine.code || rawLine.description}' not found in Item Master`,
        });
      }
      const currentQty = Number(itemDoc.quantity !== undefined ? itemDoc.quantity : itemDoc.stockInHand || 0);
      const newQty = round2(currentQty + sign * qty);
      if (direction === 'deduct' && newQty < 0) {
        return res.status(400).json({
          success: false,
          message: `Insufficient stock for ${itemDoc.code}. Available: ${currentQty}, Requested deduct: ${qty}`,
        });
      }
      resolvedUpdates.push({ rawLine, itemDoc, qty, currentQty, newQty });
    }

    // Apply stock & item field updates
    const processedLines = [];
    let totalQuantity = 0;
    let totalValue = 0;

    for (const { rawLine, itemDoc, qty, currentQty, newQty } of resolvedUpdates) {
      const cost = Number(itemDoc.costPrice || 0);
      const rackBin = String(rawLine.rackBin ?? itemDoc.rackBin ?? '').trim();
      const category = String(rawLine.category ?? itemDoc.category ?? '').trim();
      const barcode = String(rawLine.barcode ?? itemDoc.barcode ?? '').trim();
      const lineValue = round2(qty * cost);

      itemDoc.quantity = newQty;
      itemDoc.stockInHand = newQty;
      if (rackBin) {
        itemDoc.rackBin = rackBin;
        itemDoc.location = rackBin;
      }
      if (category) itemDoc.category = category;
      if (barcode) itemDoc.barcode = barcode;
      itemDoc.value = round2(newQty * cost);

      await itemDoc.save();

      processedLines.push({
        itemId: itemDoc._id,
        code: itemDoc.code,
        description: String(rawLine.description || itemDoc.description || '').trim(),
        barcode,
        category,
        rackBin,
        quantity: qty,
        cost,
        sellingPrice: Number(itemDoc.sellingPrice || 0),
        discount: Number(itemDoc.discountPercentage || 0),
        value: lineValue,
        previousStock: currentQty,
        newStock: newQty,
      });

      totalQuantity = round2(totalQuantity + qty);
      totalValue = round2(totalValue + lineValue);
    }

    const created = await StockAdjustment.create({
      no: noVal,
      adjustmentNumber: finalAdjNo,
      date: String(date).trim(),
      adjustType: String(adjustType).trim(),
      adjustDirection: direction,
      remark: String(remark || '').trim(),
      lineItems: processedLines,
      totalQuantity,
      totalValue,
      status: 'saved',
      createdBy: req.headers['x-username'] || 'admin',
    });

    await mongoose.connection.db
      .collection('docnumbers')
      .updateOne(
        { docType: 'ADJ' },
        { $max: { currentNumber: noVal } },
        { upsert: true }
      )
      .catch(() => {});

    return res.status(201).json({
      success: true,
      message: `Stock Adjustment ${created.adjustmentNumber} saved and inventory updated`,
      data: created,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   PUT /api/stock-adjustments/:id
 */
export const updateStockAdjustment = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(503).json({ success: false, message: 'Database is not connected' });
    }

    const { id } = req.params;
    const existing = await StockAdjustment.findById(id);
    if (!existing || existing.status === 'deleted') {
      return res.status(404).json({ success: false, message: 'Stock adjustment not found' });
    }

    const { date, adjustType, adjustDirection, remark = '', lineItems = [] } = req.body;
    if (!Array.isArray(lineItems) || lineItems.length === 0) {
      return res.status(400).json({ success: false, message: 'At least one item is required' });
    }

    // Reverse old stock impact
    const oldSign = existing.adjustDirection === 'deduct' ? -1 : 1;
    for (const oldLine of existing.lineItems) {
      const itemDoc = await findItemForLine(oldLine);
      if (itemDoc) {
        const curQty = Number(itemDoc.quantity !== undefined ? itemDoc.quantity : itemDoc.stockInHand || 0);
        const revertedQty = Math.max(0, round2(curQty - oldSign * Number(oldLine.quantity || 0)));
        itemDoc.quantity = revertedQty;
        itemDoc.stockInHand = revertedQty;
        itemDoc.value = round2(revertedQty * (itemDoc.costPrice || 0));
        await itemDoc.save();
      }
    }

    let direction = adjustDirection;
    if (!direction && adjustType) {
      const typeDoc = await AdjustmentType.findOne({ name: exactCodeRegex(adjustType) }).lean();
      direction = typeDoc?.direction === 'deduct' ? 'deduct' : 'add';
    }
    direction = direction || existing.adjustDirection || 'add';
    const newSign = direction === 'deduct' ? -1 : 1;

    const processedLines = [];
    let totalQuantity = 0;
    let totalValue = 0;

    for (const rawLine of lineItems) {
      const qty = Number(rawLine.quantity || 0);
      if (qty <= 0) continue;
      const itemDoc = await findItemForLine(rawLine);
      if (!itemDoc) {
        return res.status(404).json({
          success: false,
          message: `Item '${rawLine.code}' not found in Item Master`,
        });
      }
      const currentQty = Number(itemDoc.quantity !== undefined ? itemDoc.quantity : itemDoc.stockInHand || 0);
      const newQty = Math.max(0, round2(currentQty + newSign * qty));
      const cost = Number(itemDoc.costPrice || 0);
      const rackBin = String(rawLine.rackBin ?? itemDoc.rackBin ?? '').trim();
      const category = String(rawLine.category ?? itemDoc.category ?? '').trim();
      const barcode = String(rawLine.barcode ?? itemDoc.barcode ?? '').trim();
      const lineValue = round2(qty * cost);

      itemDoc.quantity = newQty;
      itemDoc.stockInHand = newQty;
      if (rackBin) {
        itemDoc.rackBin = rackBin;
        itemDoc.location = rackBin;
      }
      if (category) itemDoc.category = category;
      if (barcode) itemDoc.barcode = barcode;
      itemDoc.value = round2(newQty * cost);
      await itemDoc.save();

      processedLines.push({
        itemId: itemDoc._id,
        code: itemDoc.code,
        description: String(rawLine.description || itemDoc.description || '').trim(),
        barcode,
        category,
        rackBin,
        quantity: qty,
        cost,
        sellingPrice: Number(itemDoc.sellingPrice || 0),
        discount: Number(itemDoc.discountPercentage || 0),
        value: lineValue,
        previousStock: currentQty,
        newStock: newQty,
      });

      totalQuantity = round2(totalQuantity + qty);
      totalValue = round2(totalValue + lineValue);
    }

    existing.date = date || existing.date;
    existing.adjustType = adjustType || existing.adjustType;
    existing.adjustDirection = direction;
    existing.remark = String(remark || '').trim();
    existing.lineItems = processedLines;
    existing.totalQuantity = totalQuantity;
    existing.totalValue = totalValue;
    await existing.save();

    return res.status(200).json({
      success: true,
      message: `Stock Adjustment ${existing.adjustmentNumber} updated`,
      data: existing,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   DELETE /api/stock-adjustments/:id
 */
export const deleteStockAdjustment = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(503).json({ success: false, message: 'Database is not connected' });
    }
    const { id } = req.params;
    const existing = await StockAdjustment.findById(id);
    if (!existing || existing.status === 'deleted') {
      return res.status(404).json({ success: false, message: 'Stock adjustment not found' });
    }

    const sign = existing.adjustDirection === 'deduct' ? -1 : 1;
    for (const line of existing.lineItems) {
      const itemDoc = await findItemForLine(line);
      if (itemDoc) {
        const curQty = Number(itemDoc.quantity !== undefined ? itemDoc.quantity : itemDoc.stockInHand || 0);
        const revertedQty = Math.max(0, round2(curQty - sign * Number(line.quantity || 0)));
        itemDoc.quantity = revertedQty;
        itemDoc.stockInHand = revertedQty;
        itemDoc.value = round2(revertedQty * (itemDoc.costPrice || 0));
        await itemDoc.save();
      }
    }

    existing.status = 'deleted';
    await existing.save();

    return res.status(200).json({
      success: true,
      message: `Stock Adjustment ${existing.adjustmentNumber} deleted and stock reverted`,
    });
  } catch (error) {
    next(error);
  }
};
