import mongoose from 'mongoose';
import Gtn from '../models/Gtn.js';
import Item from '../models/Item.js';
import { getItemLocationStocks, transferItemLocationStock } from '../utils/locationStock.js';

const isDbConnected = () => mongoose.connection.readyState === 1;
const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactCodeRegex = (code) => new RegExp(`^${escapeRegex(String(code).trim())}$`, 'i');
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

const computeNextGtnNo = async () => {
  const db = mongoose.connection.db;
  const docNum = await db.collection('docnumbers').findOne({ docType: 'GTN' }).catch(() => null);
  const latest = await Gtn.findOne({ no: { $exists: true, $ne: null } })
    .sort({ no: -1, createdAt: -1 })
    .lean();

  const docCurrent = docNum && Number(docNum.currentNumber) ? Number(docNum.currentNumber) : 0;
  const latestCurrent = latest && Number(latest.no) ? Number(latest.no) : 0;

  const all = await Gtn.find({}, { gtnNumber: 1 }).lean();
  let maxSuffix = 0;
  all.forEach((rec) => {
    const m = String(rec.gtnNumber || '').match(/^GTN-(\d+)$/i);
    if (m && m[1]) {
      const val = parseInt(m[1], 10);
      if (val < 1000000 && val > maxSuffix) maxSuffix = val;
    }
  });

  return Math.max(docCurrent, latestCurrent, maxSuffix) + 1;
};

/**
 * @route   GET /api/gtn/next-number
 */
export const getNextGtnNumber = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(200).json({
        success: true,
        data: { no: 1, gtnNumber: 'GTN-0001' },
      });
    }
    const nextNo = await computeNextGtnNo();
    const gtnNumber = `GTN-${String(nextNo).padStart(4, '0')}`;
    return res.status(200).json({
      success: true,
      data: { no: nextNo, gtnNumber },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/gtn/item-locations/:code
 * @desc    Retrieve item details, total stock, and all location-wise available quantities
 */
export const getItemLocations = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(503).json({ success: false, message: 'Database is not connected' });
    }
    const cleanCode = decodeURIComponent(String(req.params.code || '')).trim();
    if (!cleanCode) {
      return res.status(400).json({ success: false, message: 'Item code is required' });
    }

    const rx = exactCodeRegex(cleanCode);
    const item = await Item.findOne({
      $or: [{ code: rx }, { barcode: rx }, { barCode: rx }],
    }).lean();

    if (!item) {
      return res.status(404).json({
        success: false,
        message: `Item '${cleanCode}' not found in Item Master`,
      });
    }

    const { locations, totalStock } = getItemLocationStocks(item);

    // Also collect all known locations across the system for destination selection
    const db = mongoose.connection.db;
    const [locDocs, binDocs, itemLocs] = await Promise.all([
      db.collection('locations').find({}).toArray().catch(() => []),
      db.collection('bins').find({}).toArray().catch(() => []),
      Item.distinct('location').catch(() => []),
    ]);

    const allLocSet = new Set(['Main Store', 'Store 2', 'Shop Floor', 'Main Warehouse']);
    locations.forEach((l) => allLocSet.add(l.location));
    locDocs.forEach((l) => {
      const v = l.description || l.code;
      if (v && String(v).trim()) allLocSet.add(String(v).trim());
    });
    binDocs.forEach((b) => {
      const v = b.description || b.code;
      if (v && String(v).trim()) allLocSet.add(String(v).trim());
    });
    itemLocs.forEach((l) => {
      if (l && String(l).trim()) allLocSet.add(String(l).trim());
    });

    return res.status(200).json({
      success: true,
      data: {
        itemId: item._id,
        code: item.code,
        description: item.description,
        barcode: item.barcode || item.barCode || '',
        primaryLocation: item.location || item.rackBin || 'Main Store',
        totalStock,
        locationStocks: locations,
        allLocations: Array.from(allLocSet).filter(Boolean).sort(),
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/gtn
 * @desc    List saved Good Transfer Notes
 */
export const getGtns = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(200).json({ success: true, data: [] });
    }
    const { search = '', includeDeleted = 'false' } = req.query;
    const query = includeDeleted === 'true' ? {} : { status: { $ne: 'Deleted' } };

    if (search && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), 'i');
      query.$or = [
        { gtnNumber: rx },
        { referenceNumber: rx },
        { remarks: rx },
        { 'lineItems.code': rx },
        { 'lineItems.description': rx },
        { 'lineItems.fromLocation': rx },
        { 'lineItems.toLocation': rx },
      ];
    }

    const list = await Gtn.find(query).sort({ createdAt: -1 }).limit(200).lean();
    return res.status(200).json({ success: true, data: list });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/gtn/:id
 * @desc    Get single GTN by ID or GTN Number
 */
export const getGtnById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const query = mongoose.Types.ObjectId.isValid(id)
      ? { _id: id }
      : { gtnNumber: exactCodeRegex(id) };
    const doc = await Gtn.findOne(query).lean();
    if (!doc) {
      return res.status(404).json({ success: false, message: 'GTN record not found' });
    }
    return res.status(200).json({ success: true, data: doc });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/gtn
 * @desc    Create and post a Good Transfer Note atomically via MongoDB Transaction
 */
export const createGtn = async (req, res, next) => {
  if (!isDbConnected()) {
    return res.status(503).json({ success: false, message: 'Database is not connected' });
  }

  const { gtnNumber, date, referenceNumber = '', remarks = '', lineItems = [] } = req.body;

  if (!date) {
    return res.status(400).json({ success: false, message: 'Date is required' });
  }
  if (!Array.isArray(lineItems) || lineItems.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Please add at least one item to transfer before saving',
    });
  }

  // Pre-validate line inputs before starting transaction
  for (let i = 0; i < lineItems.length; i++) {
    const li = lineItems[i];
    const code = String(li.code || '').trim();
    const fromLoc = String(li.fromLocation || '').trim();
    const toLoc = String(li.toLocation || '').trim();
    const qty = Number(li.transferQuantity || 0);

    if (!code) {
      return res.status(400).json({ success: false, message: `Row ${i + 1}: Item Code is required` });
    }
    if (!fromLoc || !toLoc) {
      return res.status(400).json({
        success: false,
        message: `Row ${i + 1} (${code}): Both From Location and To Location are required`,
      });
    }
    if (fromLoc.toUpperCase() === toLoc.toUpperCase()) {
      return res.status(400).json({
        success: false,
        message: `Row ${i + 1} (${code}): From Location and To Location cannot be the same (${fromLoc})`,
      });
    }
    if (!qty || qty <= 0) {
      return res.status(400).json({
        success: false,
        message: `Row ${i + 1} (${code}): Transfer Quantity must be greater than zero`,
      });
    }
  }

  const session = await mongoose.startSession();
  let createdGtn = null;

  try {
    await session.withTransaction(async () => {
      const nextNo = await computeNextGtnNo();
      const finalGtnNo = String(gtnNumber || '').trim() || `GTN-${String(nextNo).padStart(4, '0')}`;

      const dup = await Gtn.findOne({ gtnNumber: exactCodeRegex(finalGtnNo) }).session(session);
      if (dup) {
        const err = new Error(`GTN Number '${finalGtnNo}' already exists`);
        err.statusCode = 409;
        throw err;
      }

      const numMatch = finalGtnNo.match(/^GTN-(\d+)$/i);
      const noVal = numMatch ? parseInt(numMatch[1], 10) : nextNo;

      // Cache Item documents by uppercase code within this transaction
      // so multiple transfer lines for the same item accumulate properly
      const itemCache = new Map();
      const processedLines = [];
      let totalTransferQuantity = 0;

      for (const rawLine of lineItems) {
        const code = String(rawLine.code || '').trim();
        const cacheKey = code.toUpperCase();

        let itemDoc = itemCache.get(cacheKey);
        if (!itemDoc) {
          const rx = exactCodeRegex(code);
          itemDoc = await Item.findOne({
            $or: [{ code: rx }, { barcode: rx }, { barCode: rx }],
          }).session(session);

          if (!itemDoc) {
            const err = new Error(`Item '${code}' not found in Item Master`);
            err.statusCode = 404;
            throw err;
          }
          itemCache.set(cacheKey, itemDoc);
        }

        const transferQty = round2(Number(rawLine.transferQuantity));
        const fromLocation = String(rawLine.fromLocation).trim();
        const toLocation = String(rawLine.toLocation).trim();

        let result;
        try {
          result = transferItemLocationStock(itemDoc, fromLocation, toLocation, transferQty);
        } catch (transferErr) {
          transferErr.statusCode = 400;
          throw transferErr;
        }

        processedLines.push({
          itemId: itemDoc._id,
          code: itemDoc.code,
          description: itemDoc.description || String(rawLine.description || '').trim(),
          fromLocation,
          availableSourceBefore: result.availableSourceBefore,
          sourceAfter: result.sourceAfter,
          toLocation,
          availableDestBefore: result.availableDestBefore,
          destAfter: result.destAfter,
          transferQuantity: transferQty,
          totalStockSnapshot: result.totalStock,
        });

        totalTransferQuantity = round2(totalTransferQuantity + transferQty);
      }

      // Persist all modified Item documents inside the transaction
      for (const itemDoc of itemCache.values()) {
        await itemDoc.save({ session });
      }

      const [savedDoc] = await Gtn.create(
        [
          {
            no: noVal,
            gtnNumber: finalGtnNo,
            date: String(date).trim(),
            referenceNumber: String(referenceNumber || '').trim(),
            remarks: String(remarks || '').trim(),
            lineItems: processedLines,
            totalItems: processedLines.length,
            totalTransferQuantity,
            status: 'Posted',
            createdBy: req.headers['x-username'] || 'admin',
          },
        ],
        { session }
      );

      createdGtn = savedDoc;

      await mongoose.connection.db
        .collection('docnumbers')
        .updateOne(
          { docType: 'GTN' },
          { $max: { currentNumber: noVal } },
          { upsert: true, session }
        );
    });

    return res.status(201).json({
      success: true,
      message: `Good Transfer Note ${createdGtn.gtnNumber} posted successfully`,
      data: createdGtn,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'Duplicate GTN submission prevented. Please refresh GTN Number.',
      });
    }
    next(error);
  } finally {
    await session.endSession();
  }
};

/**
 * @route   DELETE /api/gtn/:id
 * @desc    Reverse and mark a GTN as Deleted atomically
 */
export const deleteGtn = async (req, res, next) => {
  if (!isDbConnected()) {
    return res.status(503).json({ success: false, message: 'Database is not connected' });
  }

  const { id } = req.params;
  const session = await mongoose.startSession();
  let deletedGtn = null;

  try {
    await session.withTransaction(async () => {
      const gtnDoc = await Gtn.findById(id).session(session);
      if (!gtnDoc || gtnDoc.status === 'Deleted') {
        const err = new Error('GTN record not found or already deleted');
        err.statusCode = 404;
        throw err;
      }

      // Reverse lines in reverse order
      const itemCache = new Map();
      for (let i = gtnDoc.lineItems.length - 1; i >= 0; i--) {
        const li = gtnDoc.lineItems[i];
        const key = String(li.code || '').toUpperCase();
        let itemDoc = itemCache.get(key);
        if (!itemDoc) {
          itemDoc = await Item.findOne({ code: exactCodeRegex(li.code) }).session(session);
          if (itemDoc) itemCache.set(key, itemDoc);
        }
        if (itemDoc) {
          try {
            transferItemLocationStock(itemDoc, li.toLocation, li.fromLocation, li.transferQuantity);
          } catch (revErr) {
            revErr.statusCode = 400;
            throw revErr;
          }
        }
      }

      for (const itemDoc of itemCache.values()) {
        await itemDoc.save({ session });
      }

      gtnDoc.status = 'Deleted';
      await gtnDoc.save({ session });
      deletedGtn = gtnDoc;
    });

    return res.status(200).json({
      success: true,
      message: `GTN ${deletedGtn.gtnNumber} deleted and stock locations restored`,
      data: deletedGtn,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    next(error);
  } finally {
    await session.endSession();
  }
};
