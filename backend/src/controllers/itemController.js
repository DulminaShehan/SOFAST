import mongoose from 'mongoose';
import Item from '../models/Item.js';
import { getItemLocationStocks } from '../utils/locationStock.js';

const isDbConnected = () => mongoose.connection.readyState === 1;

/** Highest sequence number used by auto barcodes (format 200 + 9 digits). */
const getMaxAutoBarcodeSeq = async () => {
  const rows = await Item.find(
    { $or: [{ barcode: { $regex: /^200\d{9}$/ } }, { barCode: { $regex: /^200\d{9}$/ } }] },
    { barcode: 1, barCode: 1 }
  ).lean();
  let max = 0;
  for (const r of rows) {
    for (const bc of [r.barcode, r.barCode]) {
      const m = String(bc || '').match(/^200(\d{9})$/);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
  }
  return max;
};
const formatAutoBarcode = (seq) => `200${String(seq).padStart(9, '0')}`;

/**
 * Upward Ceiling Round-Off Calculation (Formula: Math.ceil(NetAmount / 10.0) * 10)
 * Always rounds UP (ceiling) to the next highest multiple of 10 if not an exact multiple.
 * E.g., 657 -> 660, 651 -> 660, 650 -> 650.
 */
export const calculateCeilingRoundOff = (netAmount) => {
  const num = Math.max(0, parseFloat(netAmount) || 0);
  return Math.ceil(num / 10.0) * 10;
};

/**
 * Calculate decimal-safe item pricing with discount and round-off (multiples of Rs. 10)
 */
export const computeItemPricing = (
  spVal,
  discPctVal,
  roundOption = 'No Round Off',
  stepVal = 10,
  isRoundOff = false
) => {
  const sellingPrice = Math.max(0, parseFloat(spVal) || 0);
  const discountPercentage = Math.min(100, Math.max(0, parseFloat(discPctVal) || 0));
  const discountAmount = Math.round(((sellingPrice * discountPercentage) / 100) * 100) / 100;
  const discountedPrice = Math.max(0, Math.round((sellingPrice - discountAmount) * 100) / 100);
  const step = Math.max(1, parseFloat(stepVal) || 10);

  const opt = (roundOption || 'No Round Off').trim();
  const shouldCeil = Boolean(isRoundOff || opt === 'Round Up' || opt === 'Up');

  let finalPrice = discountedPrice;
  if (shouldCeil) {
    finalPrice = calculateCeilingRoundOff(discountedPrice);
  } else if (opt === 'Round Down' || opt === 'Down') {
    finalPrice = Math.floor(discountedPrice / step) * step;
  } else {
    finalPrice = discountedPrice;
  }

  return {
    sellingPrice,
    discountPercentage,
    discountAmount,
    discountedPrice,
    is_round_off: shouldCeil,
    roundOffOption: shouldCeil ? 'Round Up' : opt,
    roundOffStep: step,
    finalSellingPrice: Math.round(finalPrice * 100) / 100,
  };
};

/**
 * Format and normalize item document
 */
const normalizeItem = (item) => {
  if (!item) return null;
  const stock = item.quantity !== undefined ? item.quantity : (item.stockInHand !== undefined ? item.stockInHand : 0);
  const isRoundOff = Boolean(
    item.is_round_off ||
    item.roundOffOption === 'Round Up' ||
    item.roundOffOption === 'Up' ||
    item.roundOff === true ||
    item.roundOff === 1
  );
  const pricing = computeItemPricing(
    item.sellingPrice,
    item.discountPercentage,
    item.roundOffOption,
    item.roundOffStep || 10,
    isRoundOff
  );

  const finalSellingPrice = item.finalSellingPrice !== undefined && Number(item.finalSellingPrice) > 0
    ? Number(item.finalSellingPrice)
    : pricing.finalSellingPrice;

  return {
    _id: item._id,
    code: item.code || '',
    suppCode: item.suppCode || item.supplierCode || '',
    type: item.type || 'Item',
    description: item.description || '',
    category: item.category || '',
    subCategory: item.subCategory || '',
    location: item.location || 'Main Store',
    masterPack: item.masterPack || '',
    reorderLevel: item.reorderLevel !== undefined ? Number(item.reorderLevel) : 0,
    reorderQty: item.reorderQty !== undefined ? Number(item.reorderQty) : 0,
    maxStockLevel: item.maxStockLevel !== undefined ? Number(item.maxStockLevel) : 0,
    isBulkItem: Boolean(item.isBulkItem),
    quantity: stock,
    stockInHand: stock,
    damagedStock: item.damagedStock !== undefined ? Number(item.damagedStock) : 0,
    is_round_off: isRoundOff,
    roundOff: isRoundOff,
    roundOffOption: pricing.roundOffOption,
    roundOffStep: pricing.roundOffStep,
    discountPercentage: pricing.discountPercentage,
    discountAmount: pricing.discountAmount,
    discountedPrice: pricing.discountedPrice,
    image: item.image || '',
    barcode: item.barcode || item.barCode || '',
    barCode: item.barcode || item.barCode || '',
    supplierId: item.supplierId || null,
    supplier: item.supplier || '',
    supplierCode: item.supplierCode || item.suppCode || '',
    lastGrnPrice: item.lastGrnPrice !== undefined ? Number(item.lastGrnPrice) : 0,
    lastGrn: item.lastGrn || '',
    lastGrnDate: item.lastGrnDate || item.lastGrn || '',
    remark: item.remark || '',
    color: item.color || '',
    status: item.status || 'A',
    averageCost: item.averageCost !== undefined ? Number(item.averageCost) : 0,
    sellingPrice: pricing.sellingPrice,
    finalSellingPrice,
    value: item.value !== undefined ? Number(item.value) : (stock * (Number(item.averageCost || item.lastGrnPrice) || 0)),
    rackBin: item.rackBin || item.bin || '',
    locationStocks: getItemLocationStocks(item).locations,
    costPrice: item.costPrice !== undefined ? Number(item.costPrice) : (item.averageCost !== undefined ? Number(item.averageCost) : 0),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
};

/**
 * @route   GET /api/items
 * @desc    Get items with optional search and pagination
 */
export const getItems = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(200).json({
        success: true,
        count: 0,
        total: 0,
        data: [],
        message: 'Database offline',
      });
    }

    const { search = '', category = '', code = '', limit = 1000, page = 1 } = req.query;
    const query = {};

    if (code && code.trim()) {
      const cleanCode = code.trim();
      const escaped = cleanCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.code = { $regex: new RegExp(`^${escaped}$`, 'i') };
    } else if (search && search.trim()) {
      const term = search.trim();
      query.$or = [
        { code: { $regex: term, $options: 'i' } },
        { description: { $regex: term, $options: 'i' } },
        { category: { $regex: term, $options: 'i' } },
        { barcode: { $regex: term, $options: 'i' } },
        { supplierCode: { $regex: term, $options: 'i' } },
        { suppCode: { $regex: term, $options: 'i' } },
      ];
    }

    if (category && category.trim()) {
      query.category = category.trim();
    }

    const total = await Item.countDocuments(query);
    const isUnlimited = limit === 'all' || limit === '0' || Number(limit) === 0;
    const limitNum = isUnlimited ? 0 : Math.max(Number(limit) || 100, 1);
    const pageNum = Math.max(Number(page) || 1, 1);
    const skip = limitNum > 0 ? (pageNum - 1) * limitNum : 0;

    let queryBuilder = Item.find(query).sort({ code: 1 });
    if (limitNum > 0) {
      queryBuilder = queryBuilder.skip(skip).limit(limitNum);
    }
    const items = await queryBuilder.lean();

    const normalized = items.map(normalizeItem);

    return res.status(200).json({
      success: true,
      count: normalized.length,
      total,
      page: pageNum,
      totalPages: limitNum > 0 ? Math.ceil(total / limitNum) : 1,
      limit: limitNum > 0 ? limitNum : total,
      data: normalized,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/items/next-code
 * @desc    Generate the next sequential item code
 */
export const getNextItemCode = async (req, res, next) => {
  try {
    let nextCode = 'ITM-001';
    if (isDbConnected()) {
      const items = await Item.find({}, { code: 1 }).lean();
      let maxNum = 0;
      for (const itm of items) {
        if (!itm.code) continue;
        const match = String(itm.code).trim().match(/^ITM[-_]?(\d+)$/i);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > maxNum) maxNum = num;
        }
      }
      const nextNum = maxNum + 1;
      nextCode = `ITM-${String(nextNum).padStart(3, '0')}`;
    }
    return res.status(200).json({
      success: true,
      nextCode,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/items/next-barcode
 * @desc    Generate the next sequential unique barcode (Code 128 compliant)
 */
export const getNextBarcode = async (req, res, next) => {
  try {
    let nextBarcode = '200000000001';
    if (isDbConnected()) {
      const items = await Item.find(
        {
          $or: [
            { barcode: { $regex: /^200\d{9}$/ } },
            { barCode: { $regex: /^200\d{9}$/ } },
          ],
        },
        { barcode: 1, barCode: 1 }
      ).lean();

      let maxNum = 0;
      for (const itm of items) {
        const bc = String(itm.barcode || itm.barCode || '').trim();
        const match = bc.match(/^200(\d{9})$/);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > maxNum) maxNum = num;
        }
      }

      let candidateSeq = maxNum + 1;
      let isUnique = false;
      while (!isUnique) {
        const candidate = `200${String(candidateSeq).padStart(9, '0')}`;
        const exists = await Item.findOne({
          $or: [{ barcode: candidate }, { barCode: candidate }],
        });
        if (!exists) {
          nextBarcode = candidate;
          isUnique = true;
        } else {
          candidateSeq++;
        }
      }
    }
    return res.status(200).json({
      success: true,
      nextBarcode,
      barcode: nextBarcode,
    });
  } catch (error) {
    next(error);
  }
};

const LOOKUP_COLLECTIONS = {
  category: 'categories',
  subCategory: 'subcategories',
  location: 'locations',
  rackBin: 'bins',
};

/**
 * @route   POST /api/items/lookup-options
 * @desc    Create a new Category / Sub Category / Location / Bin location
 * @body    { type: 'category'|'subCategory'|'location'|'rackBin', value: string, parentCategory?: string }
 */
export const createLookupOption = async (req, res, next) => {
  try {
    const { type, parentCategory } = req.body || {};
    const value = String(req.body?.value || '').trim().replace(/\s+/g, ' ');
    const collName = LOOKUP_COLLECTIONS[type];
    if (!collName) {
      return res.status(400).json({ success: false, message: 'Invalid type. Use category, subCategory, location or rackBin.' });
    }
    if (!value) {
      return res.status(400).json({ success: false, message: 'Please enter a name.' });
    }
    if (value.length > 100) {
      return res.status(400).json({ success: false, message: 'Name is too long (max 100 characters).' });
    }
    if (!isDbConnected()) {
      return res.status(503).json({ success: false, message: 'Database is not connected.' });
    }

    const coll = mongoose.connection.db.collection(collName);
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const exact = new RegExp(`^${escaped}$`, 'i');
    const parent = type === 'subCategory' ? String(parentCategory || '').trim() : '';

    // Same name already used? (built-in defaults, values already on items, or saved list)
    const BUILT_IN = {
      category: [],
      subCategory: ['2W', 'Engine Oils', 'Spark Plugs', 'Brake Systems', 'Body Parts'],
      location: ['Main Store', 'Store 2', 'Shop Floor', 'Main Warehouse'],
      rackBin: [],
    };
    const builtIn = BUILT_IN[type].find((v) => v.toLowerCase() === value.toLowerCase());
    const itemFilter = { [type]: exact };
    if (type === 'subCategory' && parent) itemFilter.category = parent;
    const usedOnItem = builtIn ? null : await Item.findOne(itemFilter, { [type]: 1 }).lean();
    if (builtIn || usedOnItem) {
      const name = builtIn || usedOnItem[type];
      return res.status(200).json({
        success: true,
        created: false,
        message: `'${name}' already exists.`,
        data: { type, value: name, parentCategory: parent },
      });
    }

    const filter = { $or: [{ description: exact }, { code: exact }] };
    if (type === 'subCategory' && parent) filter.parentCategory = parent;
    const existing = await coll.findOne(filter);
    if (existing) {
      return res.status(200).json({
        success: true,
        created: false,
        message: `'${existing.description || existing.code}' already exists.`,
        data: { type, value: existing.description || existing.code, parentCategory: parent },
      });
    }

    const now = new Date();
    const doc = { code: value, description: value, status: 'A', createdAt: now, updatedAt: now };
    if (type === 'subCategory' && parent) doc.parentCategory = parent;
    await coll.insertOne(doc);

    return res.status(201).json({
      success: true,
      created: true,
      message: `'${value}' created successfully.`,
      data: { type, value, parentCategory: parent },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/items/lookup-options
 * @desc    Get categories, subcategories, locations, types, and categorySubCategoryMap for dropdowns
 */
export const getLookupOptions = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(200).json({
        success: true,
        data: {
          categories: ['2W', 'Lubricants', 'Ignition & Electrical', 'CAT_T04828', 'CAT_T63174', 'General Spare Parts'],
          subCategories: ['2W', 'Engine Oils', 'Spark Plugs', 'Brake Systems', 'Body Parts'],
          locations: ['Main Store', 'Store 2', 'Shop Floor', 'Main Warehouse'],
          categorySubCategoryMap: {
            '2W': ['2W', 'Body Parts', 'Engine Oils'],
            'Lubricants': ['Engine Oils', 'Brake Systems'],
            'Ignition & Electrical': ['Spark Plugs'],
            'CAT_T63174': ['Fake Synthetic Oils T63174'],
          },
        },
      });
    }

    const db = mongoose.connection.db;

    // Fetch distinct categories, subcategories, locations, and item pairs
    const [itemCategories, directCategories, directSubcategories, directLocations, itemPairs, itemLocations, itemBins, directBins] = await Promise.all([
      Item.distinct('category'),
      db.collection('categories').find({}).toArray().catch(() => []),
      db.collection('subcategories').find({}).toArray().catch(() => []),
      db.collection('locations').find({}).toArray().catch(() => []),
      Item.find({ category: { $ne: '' } }, { category: 1, subCategory: 1 }).lean().catch(() => []),
      Item.distinct('location').catch(() => []),
      Item.distinct('rackBin').catch(() => []),
      db.collection('bins').find({}).toArray().catch(() => []),
    ]);

    const categoriesSet = new Set(itemCategories.filter(Boolean));
    directCategories.forEach((c) => {
      if (c.code) categoriesSet.add(c.code);
      if (c.description) categoriesSet.add(c.description);
    });

    const subCategoriesSet = new Set();
    const categorySubCategoryMap = {};

    directSubcategories.forEach((s) => {
      const subName = s.description || s.code;
      if (subName) subCategoriesSet.add(subName);
      const parent = s.parentCategory || s.category;
      if (parent) {
        if (!categorySubCategoryMap[parent]) categorySubCategoryMap[parent] = [];
        if (!categorySubCategoryMap[parent].includes(subName)) {
          categorySubCategoryMap[parent].push(subName);
        }
      }
    });

    itemPairs.forEach((item) => {
      const cat = item.category ? item.category.trim() : '';
      const sub = item.subCategory ? item.subCategory.trim() : '';
      if (cat && sub) {
        subCategoriesSet.add(sub);
        if (!categorySubCategoryMap[cat]) categorySubCategoryMap[cat] = [];
        if (!categorySubCategoryMap[cat].includes(sub)) {
          categorySubCategoryMap[cat].push(sub);
        }
      }
    });

    ['2W', 'Engine Oils', 'Spark Plugs', 'Brake Systems', 'Body Parts'].forEach((sc) => subCategoriesSet.add(sc));

    const locationsSet = new Set();
    directLocations.forEach((l) => {
      if (l.description) locationsSet.add(l.description);
      else if (l.code) locationsSet.add(l.code);
    });
    ['Main Store', 'Store 2', 'Shop Floor', 'Main Warehouse'].forEach((loc) => locationsSet.add(loc));
    // include locations already used on items (e.g. imported R3-Q-1) so they show in the form
    itemLocations.forEach((loc) => { if (loc && String(loc).trim()) locationsSet.add(String(loc).trim()); });

    const binsSet = new Set();
    itemBins.forEach((b) => { if (b && String(b).trim()) binsSet.add(String(b).trim()); });
    directBins.forEach((b) => { const v = b.description || b.code; if (v) binsSet.add(v); });

    return res.status(200).json({
      success: true,
      data: {
        categories: Array.from(categoriesSet).filter(Boolean).sort(),
        subCategories: Array.from(subCategoriesSet).filter(Boolean).sort(),
        locations: Array.from(locationsSet).filter(Boolean).sort(),
        bins: Array.from(binsSet).filter(Boolean).sort(),
        categorySubCategoryMap,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/items/check/:code
 * @desc    Check if an item code or barcode exists (returns 200 with exists: boolean, avoids 404 errors in console)
 */
export const checkItemExists = async (req, res, next) => {
  try {
    const rawCode = req.params.code || req.params.query || req.query.code || req.query.query || '';
    if (!rawCode || !rawCode.trim()) {
      return res.status(200).json({ success: true, exists: false, found: false, data: null, message: 'No code provided' });
    }

    if (!isDbConnected()) {
      return res.status(200).json({ success: false, exists: false, found: false, data: null, message: 'Database offline' });
    }

    const decodedCode = decodeURIComponent(rawCode).trim();
    let item = null;
    if (mongoose.Types.ObjectId.isValid(decodedCode)) {
      item = await Item.findById(decodedCode).lean();
    }
    if (!item) {
      item = await Item.findOne({ code: decodedCode }).lean();
    }
    if (!item) {
      const escaped = decodedCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      item = await Item.findOne({
        $or: [
          { code: new RegExp(`^${escaped}$`, 'i') },
          { barcode: decodedCode },
          { barCode: decodedCode },
          { barcode: new RegExp(`^${escaped}$`, 'i') },
          { barCode: new RegExp(`^${escaped}$`, 'i') },
          { description: new RegExp(`^${escaped}$`, 'i') },
        ],
      }).lean();
    }

    if (!item) {
      return res.status(200).json({
        success: true,
        exists: false,
        found: false,
        data: null,
        message: 'Item not found',
      });
    }

    return res.status(200).json({
      success: true,
      exists: true,
      found: true,
      data: normalizeItem(item),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   GET /api/items/:id
 * @desc    Get single item by ID or Code (supports ?silent=true to avoid 404 console errors)
 */
export const getItemById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const isSilent = req.query.silent === 'true' || req.query.silent === '1' || req.query.checkOnly === 'true';

    if (!isDbConnected()) {
      return res.status(isSilent ? 200 : 404).json({ success: false, message: 'Database offline', data: null });
    }

    const decodedId = decodeURIComponent(id || '').trim();
    let item = null;
    if (mongoose.Types.ObjectId.isValid(decodedId)) {
      item = await Item.findById(decodedId).lean();
    }
    if (!item) {
      item = await Item.findOne({ code: decodedId }).lean();
    }
    if (!item) {
      const escaped = decodedId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      item = await Item.findOne({
        $or: [
          { code: new RegExp(`^${escaped}$`, 'i') },
          { barcode: decodedId },
          { barCode: decodedId },
          { description: new RegExp(`^${escaped}$`, 'i') },
        ],
      }).lean();
    }

    if (!item) {
      // Business outcome: item not found in Item Master, return 200 with success: false to avoid 404 error logs
      return res.status(200).json({
        success: false,
        exists: false,
        found: false,
        data: null,
        message: `Item '${decodedId}' not found in Item Master`,
      });
    }

    return res.status(200).json({
      success: true,
      exists: true,
      found: true,
      data: normalizeItem(item),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/items
 * @desc    Create a new item
 */
export const createItem = async (req, res, next) => {
  try {
    const {
      code,
      image = '',
      description,
      category = '',
      subCategory = '',
      location = 'Main Store',
      reorderLevel = 0,
      reorderQty = 0,
      maxStockLevel = 0,
      isBulkItem = false,
      sellingPrice = 0,
      barcode = '',
      barCode = '',
      lastGrnPrice = 0,
      lastGrnDate = '',
      lastGrn = '',
      supplier = '',
      supplierCode = '',
      suppCode = '',
      remark = '',
      color = '',
      roundOffOption = 'No Round Off',
      discountPercentage = 0,
      discountAmount = 0,
      discountedPrice = 0,
      finalSellingPrice = 0,
      status = 'A',
      type = 'Item',
      masterPack = '',
      stockInHand = 0,
      quantity = 0,
      roundOff = 0,
      roundOffStep = 5,
      costChange = false,
      averageCost = 0,
      value = 0,
    } = req.body;

    if (!code || !code.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Item code is required',
      });
    }

    if (!description || !description.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Item description is required',
      });
    }

    if (!isDbConnected()) {
      return res.status(500).json({ success: false, message: 'Database offline' });
    }

    const cleanCode = code.trim();
    const escapedCode = cleanCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existing = await Item.findOne({ code: { $regex: new RegExp(`^${escapedCode}$`, 'i') } });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: `An Item with code '${cleanCode}' already exists in Item Master`,
        conflict: true,
      });
    }

    const stockQty = Number(stockInHand) || Number(quantity) || 0;
    const isRoundOff = Boolean(
      req.body.is_round_off ||
      roundOffOption === 'Round Up' ||
      roundOffOption === 'Up' ||
      roundOff === true ||
      roundOff === 1
    );
    const pricing = computeItemPricing(
      sellingPrice,
      discountPercentage,
      roundOffOption,
      roundOffStep || 10,
      isRoundOff
    );

    let cleanBarcode = (barcode || barCode || '').trim();
    if (cleanBarcode) {
      const dupBarcode = await Item.findOne({
        $or: [{ barcode: cleanBarcode }, { barCode: cleanBarcode }],
      });
      // A stale auto-generated preview (200xxxxxxxxx) that is already taken is
      // replaced with a fresh unique barcode instead of being duplicated/rejected.
      if (dupBarcode && /^200\d{9}$/.test(cleanBarcode)) {
        cleanBarcode = '';
      }
    }
    if (cleanBarcode) {
      const dupBarcode = await Item.findOne({
        $or: [{ barcode: cleanBarcode }, { barCode: cleanBarcode }],
      });
      if (dupBarcode) {
        return res.status(400).json({
          success: false,
          message: `Item with barcode '${cleanBarcode}' already exists (${dupBarcode.code} - ${dupBarcode.description})`,
        });
      }
    } else {
      // Auto-generate unique Code 128 compliant barcode if not provided
      const items = await Item.find(
        {
          $or: [
            { barcode: { $regex: /^200\d{9}$/ } },
            { barCode: { $regex: /^200\d{9}$/ } },
          ],
        },
        { barcode: 1, barCode: 1 }
      ).lean();

      let maxNum = 0;
      for (const itm of items) {
        const bc = String(itm.barcode || itm.barCode || '').trim();
        const match = bc.match(/^200(\d{9})$/);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > maxNum) maxNum = num;
        }
      }

      let candidateSeq = maxNum + 1;
      let isUnique = false;
      while (!isUnique) {
        const candidate = `200${String(candidateSeq).padStart(9, '0')}`;
        const exists = await Item.findOne({
          $or: [{ barcode: candidate }, { barCode: candidate }],
        });
        if (!exists) {
          cleanBarcode = candidate;
          isUnique = true;
        } else {
          candidateSeq++;
        }
      }
    }

    const cleanSuppCode = (supplierCode || suppCode || '').trim();
    const cleanSupplier = (supplier || '').trim();
    const cleanGrnDate = (lastGrnDate || lastGrn || '').trim();

    const newItem = await Item.create({
      code: cleanCode,
      image: image || '',
      description: description.trim(),
      category: (category || '').trim(),
      subCategory: (subCategory || '').trim(),
      location: (location || 'Main Store').trim(),
      rackBin: (req.body.rackBin || '').trim(),
      reorderLevel: Math.max(0, Number(reorderLevel) || 0),
      reorderQty: Math.max(0, Number(reorderQty) || 0),
      maxStockLevel: Math.max(0, Number(maxStockLevel) || 0),
      isBulkItem: Boolean(isBulkItem),
      sellingPrice: pricing.sellingPrice,
      barcode: cleanBarcode,
      barCode: cleanBarcode,
      lastGrnPrice: Number(lastGrnPrice) || 0,
      lastGrnDate: cleanGrnDate,
      lastGrn: cleanGrnDate,
      supplierId: req.body.supplierId || null,
      supplier: cleanSupplier,
      supplierCode: cleanSuppCode,
      suppCode: cleanSuppCode,
      remark: (remark || '').trim(),
      color: (color || '').trim(),
      roundOffOption: pricing.roundOffOption,
      roundOffStep: 10,
      is_round_off: isRoundOff,
      roundOff: isRoundOff,
      discountPercentage: pricing.discountPercentage,
      discountAmount: pricing.discountAmount,
      discountedPrice: pricing.discountedPrice,
      finalSellingPrice: pricing.finalSellingPrice,
      type: (type || 'Item').trim(),
      masterPack: (masterPack || '').trim(),
      quantity: stockQty,
      stockInHand: stockQty,
      roundOff: Number(roundOff) || 0,
      costChange: Boolean(costChange),
      status: (status || 'A').trim(),
      averageCost: Number(averageCost) || 0,
      costPrice: Number(req.body.costPrice) || Number(averageCost) || 0,
      value: Number(value) || 0,
    });

    return res.status(201).json({
      success: true,
      message: 'Item created successfully',
      data: normalizeItem(newItem.toObject()),
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'Duplicate key conflict: An item with this code or barcode already exists in Item Master',
        conflict: true,
      });
    }
    next(error);
  }
};

/**
 * @route   PUT /api/items/:id
 * @desc    Update an existing item
 */
export const updateItem = async (req, res, next) => {
  try {
    const { id } = req.params;
    const updateData = { ...req.body };

    if (!isDbConnected()) {
      return res.status(500).json({ success: false, message: 'Database offline' });
    }

    let item = null;
    if (mongoose.Types.ObjectId.isValid(id)) {
      item = await Item.findById(id);
    }
    if (!item) {
      item = await Item.findOne({ code: String(id).trim() });
    }
    if (!item && updateData.code) {
      item = await Item.findOne({ code: updateData.code.trim() });
    }

    if (!item) {
      return res.status(404).json({ success: false, message: 'Item not found' });
    }

    if (updateData.code && updateData.code.trim().toLowerCase() !== item.code.toLowerCase()) {
      const cleanNewCode = updateData.code.trim();
      const escapedNewCode = cleanNewCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const dup = await Item.findOne({
        _id: { $ne: item._id },
        code: { $regex: new RegExp(`^${escapedNewCode}$`, 'i') },
      });
      if (dup) {
        return res.status(400).json({
          success: false,
          message: 'Already Exists',
        });
      }
      item.code = cleanNewCode;
    }

    if (updateData.description !== undefined) item.description = updateData.description.trim();
    if (updateData.image !== undefined) item.image = updateData.image;
    if (updateData.category !== undefined) item.category = updateData.category.trim();
    if (updateData.subCategory !== undefined) item.subCategory = updateData.subCategory.trim();
    if (updateData.location !== undefined) item.location = updateData.location.trim();
    if (updateData.rackBin !== undefined) item.rackBin = (updateData.rackBin || '').trim();
    if (updateData.costPrice !== undefined) item.costPrice = Number(updateData.costPrice) || 0;
    if (updateData.value !== undefined) item.value = Number(updateData.value) || 0;
    if (updateData.reorderLevel !== undefined) item.reorderLevel = Math.max(0, Number(updateData.reorderLevel) || 0);
    if (updateData.reorderQty !== undefined) item.reorderQty = Math.max(0, Number(updateData.reorderQty) || 0);
    if (updateData.maxStockLevel !== undefined) item.maxStockLevel = Math.max(0, Number(updateData.maxStockLevel) || 0);
    if (updateData.isBulkItem !== undefined) item.isBulkItem = Boolean(updateData.isBulkItem);

    if (updateData.barcode !== undefined || updateData.barCode !== undefined) {
      const newBc = (updateData.barcode || updateData.barCode || '').trim();
      const existingBc = (item.barcode || item.barCode || '').trim();
      if (newBc && newBc.toLowerCase() !== existingBc.toLowerCase()) {
        const dupBarcode = await Item.findOne({
          _id: { $ne: item._id },
          $or: [{ barcode: newBc }, { barCode: newBc }],
        });
        if (dupBarcode) {
          return res.status(400).json({
            success: false,
            message: `Item with barcode '${newBc}' already exists (${dupBarcode.code} - ${dupBarcode.description})`,
          });
        }
      }
      item.barcode = newBc;
      item.barCode = newBc;
    }

    if (updateData.lastGrnPrice !== undefined) item.lastGrnPrice = Number(updateData.lastGrnPrice) || 0;
    if (updateData.lastGrnDate !== undefined || updateData.lastGrn !== undefined) {
      const gd = (updateData.lastGrnDate || updateData.lastGrn || '').trim();
      item.lastGrnDate = gd;
      item.lastGrn = gd;
    }

    if (updateData.supplierId !== undefined) item.supplierId = updateData.supplierId || null;
    if (updateData.supplier !== undefined) item.supplier = (updateData.supplier || '').trim();
    if (updateData.supplierCode !== undefined || updateData.suppCode !== undefined) {
      const sc = (updateData.supplierCode || updateData.suppCode || '').trim();
      item.supplierCode = sc;
      item.suppCode = sc;
    }

    if (updateData.remark !== undefined) item.remark = (updateData.remark || '').trim();
    if (updateData.color !== undefined) item.color = (updateData.color || '').trim();
    if (updateData.status !== undefined) item.status = updateData.status.trim();

    // Synchronize stock in hand and quantity
    if (updateData.quantity !== undefined || updateData.stockInHand !== undefined) {
      const stockVal = updateData.stockInHand !== undefined
        ? Number(updateData.stockInHand)
        : Number(updateData.quantity);
      if (!isNaN(stockVal)) {
        item.quantity = stockVal;
        item.stockInHand = stockVal;
      }
    }
    if (updateData.damagedStock !== undefined) {
      const dStock = Number(updateData.damagedStock);
      if (!isNaN(dStock)) item.damagedStock = dStock;
    }

    // Discount & decimal-safe pricing calculation with ceiling multiples of Rs. 10 round-off
    const curSp = updateData.sellingPrice !== undefined ? Number(updateData.sellingPrice) || 0 : (item.sellingPrice || 0);
    const curDiscPct = updateData.discountPercentage !== undefined ? Number(updateData.discountPercentage) || 0 : (item.discountPercentage || 0);
    const curIsRoundOff = updateData.is_round_off !== undefined
      ? Boolean(updateData.is_round_off)
      : (updateData.roundOff !== undefined
          ? Boolean(updateData.roundOff)
          : Boolean(item.is_round_off || item.roundOffOption === 'Round Up' || item.roundOffOption === 'Up'));
    const curRoundOpt = updateData.roundOffOption !== undefined
      ? updateData.roundOffOption
      : (curIsRoundOff ? 'Round Up' : (item.roundOffOption || 'No Round Off'));
    const pricing = computeItemPricing(curSp, curDiscPct, curRoundOpt, 10, curIsRoundOff);

    item.is_round_off = pricing.is_round_off;
    item.roundOff = pricing.is_round_off;
    item.sellingPrice = pricing.sellingPrice;
    item.discountPercentage = pricing.discountPercentage;
    item.discountAmount = pricing.discountAmount;
    item.discountedPrice = pricing.discountedPrice;
    item.roundOffOption = pricing.roundOffOption;
    item.roundOffStep = 10;
    item.finalSellingPrice = pricing.finalSellingPrice;

    await item.save();

    return res.status(200).json({
      success: true,
      message: 'Item updated successfully',
      data: normalizeItem(item.toObject()),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   DELETE /api/items/:id
 * @desc    Safely delete or deactivate an item, protecting transactions
 */
export const deleteItem = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!isDbConnected()) {
      return res.status(500).json({ success: false, message: 'Database offline' });
    }

    let item = null;
    if (mongoose.Types.ObjectId.isValid(id)) {
      item = await Item.findById(id);
    }
    if (!item) {
      item = await Item.findOne({ code: String(id).trim() });
    }

    if (!item) {
      return res.status(404).json({ success: false, message: 'Item not found' });
    }

    const cleanCode = item.code.trim();
    const db = mongoose.connection.db;

    // Check references in transactions
    const [invRef, grnRef, retRef, claimRef, stockRef] = await Promise.all([
      db.collection('invoices').findOne({ $or: [{ 'items.code': cleanCode }, { 'items.itemCode': cleanCode }] }).catch(() => null),
      db.collection('grns').findOne({ $or: [{ 'lineItems.code': cleanCode }, { 'lineItems.itemCode': cleanCode }] }).catch(() => null),
      db.collection('customerdamagereturns').findOne({ $or: [{ 'items.code': cleanCode }, { 'items.itemCode': cleanCode }] }).catch(() => null),
      db.collection('supplierdamageclaims').findOne({ $or: [{ 'items.code': cleanCode }, { 'items.itemCode': cleanCode }] }).catch(() => null),
      db.collection('damagestockmovements').findOne({ $or: [{ code: cleanCode }, { itemCode: cleanCode }] }).catch(() => null),
    ]);

    let refReason = '';
    if (invRef) refReason = 'Customer Invoices';
    else if (grnRef) refReason = 'GRN Purchases';
    else if (retRef) refReason = 'Customer Damage Returns';
    else if (claimRef) refReason = 'Supplier Damage Claims';
    else if (stockRef) refReason = 'Damage Stock Movements';

    if (refReason) {
      item.status = 'I';
      await item.save();
      return res.status(200).json({
        success: true,
        isDeactivated: true,
        message: `Item '${item.description}' (${item.code}) is referenced in ${refReason} and was safely deactivated instead of deleted to protect historical records.`,
        data: { id: item._id, code: item.code, status: 'I' },
      });
    }

    await Item.findByIdAndDelete(item._id);

    return res.status(200).json({
      success: true,
      isDeactivated: false,
      message: `Item '${item.description}' (${item.code}) deleted successfully.`,
      data: { id: item._id, code: item.code },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/items/bulk-import-preview
 * @desc    Validate uploaded item rows, detect duplicates, and preview database matches before importing
 */
export const previewBulkImport = async (req, res, next) => {
  try {
    const { items = [] } = req.body;

    if (!Array.isArray(items)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid payload: items must be an array of objects containing code and description',
      });
    }

    if (!isDbConnected()) {
      return res.status(500).json({ success: false, message: 'Database offline' });
    }

    const totalRows = items.length;
    const seenInFile = new Set();
    const candidateCodes = new Set();
    const evaluatedRows = [];

    let duplicateInFileCount = 0;
    let invalidCount = 0;

    // 1. Initial validation of fields and in-file duplicate detection
    items.forEach((item, index) => {
      const rowNum = item.row !== undefined && item.row !== null ? Number(item.row) : index + 1;
      const rawCode = item.code !== undefined && item.code !== null ? String(item.code).trim() : '';
      const rawDesc = item.description !== undefined && item.description !== null ? String(item.description).trim() : '';
      const rawBin = item.bin !== undefined && item.bin !== null ? String(item.bin).trim() : '';
      const rawQty = item.quantity !== undefined && item.quantity !== null && item.quantity !== '' ? Math.max(0, Number(item.quantity) || 0) : 0;
      const rawCost = item.cost !== undefined && item.cost !== null && item.cost !== '' ? Math.max(0, Number(item.cost) || 0) : 0;
      const rawPrice = item.sellingPrice !== undefined && item.sellingPrice !== null && item.sellingPrice !== ''
        ? Math.max(0, Number(item.sellingPrice) || 0)
        : (item.selPrice !== undefined && item.selPrice !== null && item.selPrice !== '' ? Math.max(0, Number(item.selPrice) || 0) : 0);
      const rawVal = item.value !== undefined && item.value !== null && item.value !== ''
        ? Math.max(0, Number(item.value) || 0)
        : (rawQty * rawCost);
      const rawCat = item.category !== undefined && item.category !== null ? String(item.category).trim() : '';

      if (!rawCode || !rawDesc) {
        invalidCount++;
        evaluatedRows.push({
          row: rowNum,
          code: rawCode || '(Empty)',
          description: rawDesc || '(Empty)',
          bin: rawBin,
          quantity: rawQty,
          sellingPrice: rawPrice,
          cost: rawCost,
          value: rawVal,
          category: rawCat,
          status: 'invalid',
          reason: !rawCode && !rawDesc ? 'Both Item Code and Description are missing' : (!rawCode ? 'Item Code is missing' : 'Description is missing'),
        });
        return;
      }

      const lowerCode = rawCode.toLowerCase();
      if (seenInFile.has(lowerCode)) {
        duplicateInFileCount++;
        evaluatedRows.push({
          row: rowNum,
          code: rawCode,
          description: rawDesc,
          bin: rawBin,
          quantity: rawQty,
          sellingPrice: rawPrice,
          cost: rawCost,
          value: rawVal,
          category: rawCat,
          status: 'duplicate',
          reason: `Duplicate Item Code '${rawCode}' appears multiple times in uploaded file`,
        });
        return;
      }

      seenInFile.add(lowerCode);
      candidateCodes.add(rawCode);
      evaluatedRows.push({
        row: rowNum,
        code: rawCode,
        description: rawDesc,
        bin: rawBin,
        quantity: rawQty,
        sellingPrice: rawPrice,
        cost: rawCost,
        value: rawVal,
        category: rawCat,
        status: 'pending_db_check',
        reason: '',
      });
    });

    // 2. Query MongoDB Item collection for existing item codes in safe batches of 500
    const candidateArray = Array.from(candidateCodes);
    const existingMap = new Map();
    const QUERY_CHUNK_SIZE = 500;

    for (let i = 0; i < candidateArray.length; i += QUERY_CHUNK_SIZE) {
      const chunk = candidateArray.slice(i, i + QUERY_CHUNK_SIZE);
      const chunkExisting = await Item.find({
        code: { $in: chunk },
      }).select('code description location rackBin quantity stockInHand sellingPrice averageCost lastGrnPrice costPrice value category').lean();

      chunkExisting.forEach((ei) => {
        existingMap.set(String(ei.code).trim().toLowerCase(), ei);
      });
    }

    let newCount = 0;
    let existingCount = 0;

    // 3. Mark existing vs new with full column and variance preview
    const finalizedRows = evaluatedRows.map((r) => {
      if (r.status !== 'pending_db_check') return r;
      const lower = r.code.toLowerCase();
      if (existingMap.has(lower)) {
        existingCount++;
        const dbItem = existingMap.get(lower);
        const currentQty = Number(dbItem.quantity !== undefined ? dbItem.quantity : dbItem.stockInHand || 0);
        const qtyDiff = r.quantity - currentQty;
        return {
          ...r,
          status: 'existing',
          existingDescription: dbItem.description,
          currentStock: currentQty,
          currentPrice: dbItem.sellingPrice || 0,
          currentCost: dbItem.averageCost || dbItem.costPrice || dbItem.lastGrnPrice || 0,
          currentLocation: dbItem.location || dbItem.rackBin || 'Main Store',
          qtyDiff,
          reason: `Item exists in DB (Current Stock: ${currentQty}, Closing Qty: ${r.quantity}${qtyDiff !== 0 ? `, Diff: ${qtyDiff > 0 ? '+' : ''}${qtyDiff}` : ''})`,
        };
      } else {
        newCount++;
        return {
          ...r,
          status: 'new',
          reason: `New Item (Closing Qty: ${r.quantity}, Price: ${r.sellingPrice}, Cost: ${r.cost}, Bin: ${r.bin || 'Main Store'})`,
        };
      }
    });

    return res.status(200).json({
      success: true,
      summary: {
        totalRows,
        validNewCount: newCount,
        existingCount,
        duplicateInFileCount,
        invalidCount,
      },
      previewRows: finalizedRows.slice(0, 300),
      allRowsSummary: finalizedRows.map((r) => ({
        row: r.row,
        code: r.code,
        description: r.description,
        bin: r.bin,
        quantity: r.quantity,
        sellingPrice: r.sellingPrice,
        cost: r.cost,
        value: r.value,
        category: r.category,
        status: r.status,
        reason: r.reason,
        currentStock: r.currentStock,
        qtyDiff: r.qtyDiff,
      })),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/items/bulk-import
 * @desc    Execute safe bulk import of ALL closing stock report data fields into Item Master
 */
export const bulkImportItems = async (req, res, next) => {
  try {
    const { items = [], overwriteExisting = false, batchId: customBatchId } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No items provided for import',
      });
    }

    if (!isDbConnected()) {
      return res.status(500).json({ success: false, message: 'Database offline' });
    }

    const totalRows = items.length;
    const batchId = customBatchId || `MIG_${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14)}`;
    const importDate = new Date();

    const seenInFile = new Set();
    const candidateCodes = new Set();
    const validCandidates = [];
    const duplicates = [];
    const invalid = [];

    // 1. In-file validation & deduplication with all 7 columns
    items.forEach((item, index) => {
      const rowNum = item.row !== undefined && item.row !== null ? Number(item.row) : index + 1;
      const rawCode = item.code !== undefined && item.code !== null ? String(item.code).trim() : '';
      const rawDesc = item.description !== undefined && item.description !== null ? String(item.description).trim() : '';
      const rawBin = item.bin !== undefined && item.bin !== null ? String(item.bin).trim() : '';
      const rawQty = item.quantity !== undefined && item.quantity !== null && item.quantity !== '' ? Math.max(0, Number(item.quantity) || 0) : 0;
      const rawCost = item.cost !== undefined && item.cost !== null && item.cost !== '' ? Math.max(0, Number(item.cost) || 0) : 0;
      const rawPrice = item.sellingPrice !== undefined && item.sellingPrice !== null && item.sellingPrice !== ''
        ? Math.max(0, Number(item.sellingPrice) || 0)
        : (item.selPrice !== undefined && item.selPrice !== null && item.selPrice !== '' ? Math.max(0, Number(item.selPrice) || 0) : 0);
      const rawVal = item.value !== undefined && item.value !== null && item.value !== ''
        ? Math.max(0, Number(item.value) || 0)
        : (rawQty * rawCost);
      const rawCat = item.category !== undefined && item.category !== null ? String(item.category).trim() : '';

      if (!rawCode || !rawDesc) {
        invalid.push({
          row: rowNum,
          code: rawCode || '(Empty)',
          description: rawDesc || '(Empty)',
          reason: !rawCode ? 'Empty Item Code' : 'Empty Item Description',
        });
        return;
      }

      const lowerCode = rawCode.toLowerCase();
      if (seenInFile.has(lowerCode)) {
        duplicates.push({
          row: rowNum,
          code: rawCode,
          description: rawDesc,
          reason: 'Duplicate code within uploaded file',
        });
        return;
      }

      seenInFile.add(lowerCode);
      candidateCodes.add(rawCode);
      validCandidates.push({
        row: rowNum,
        code: rawCode,
        description: rawDesc,
        bin: rawBin,
        quantity: rawQty,
        sellingPrice: rawPrice,
        cost: rawCost,
        value: rawVal,
        category: rawCat,
      });
    });

    // 2. Fetch existing records from MongoDB in safe chunks of 500
    const candidateArray = Array.from(candidateCodes);
    const existingMap = new Map();
    const QUERY_CHUNK_SIZE = 500;

    for (let i = 0; i < candidateArray.length; i += QUERY_CHUNK_SIZE) {
      const chunk = candidateArray.slice(i, i + QUERY_CHUNK_SIZE);
      const chunkExisting = await Item.find({
        code: { $in: chunk },
      }).select('code description location rackBin quantity stockInHand sellingPrice averageCost lastGrnPrice costPrice value category').lean();

      chunkExisting.forEach((ei) => {
        existingMap.set(String(ei.code).trim().toLowerCase(), ei);
      });
    }

    const toInsert = [];
    const toUpdate = [];
    const skipped = [];
    const errors = [];
    const stockDifferences = [];

    // 3. Separate into new items vs existing items
    for (const item of validCandidates) {
      const lower = item.code.toLowerCase();
      if (existingMap.has(lower)) {
        const dbItem = existingMap.get(lower);
        const currentQty = Number(dbItem.quantity !== undefined ? dbItem.quantity : dbItem.stockInHand || 0);
        const qtyDiff = item.quantity - currentQty;

        if (qtyDiff !== 0) {
          stockDifferences.push({
            row: item.row,
            code: item.code,
            description: item.description,
            currentSystemQty: currentQty,
            closingStockQty: item.quantity,
            variance: qtyDiff,
          });
        }

        if (overwriteExisting) {
          toUpdate.push({
            row: item.row,
            code: item.code,
            description: item.description,
            bin: item.bin,
            quantity: item.quantity,
            sellingPrice: item.sellingPrice,
            cost: item.cost,
            value: item.value,
            category: item.category,
            currentSystemQty: currentQty,
          });
        } else {
          skipped.push({
            row: item.row,
            code: item.code,
            description: item.description,
            currentStock: currentQty,
            closingQty: item.quantity,
            sellingPrice: dbItem.sellingPrice || 0,
            reason: `Item code already exists in Item Master (Skipped by default). Current Stock: ${currentQty}`,
          });
        }
      } else {
        toInsert.push({
          _sourceRow: item.row,
          code: item.code,
          description: item.description,
          category: item.category || '',
          subCategory: '',
          location: item.bin || 'Main Store',
          rackBin: item.bin || '',
          type: 'Item',
          status: 'A',
          quantity: item.quantity,
          stockInHand: item.quantity,
          damagedStock: 0,
          sellingPrice: item.sellingPrice,
          finalSellingPrice: item.sellingPrice,
          discountedPrice: item.sellingPrice,
          averageCost: item.cost,
          lastGrnPrice: item.cost,
          costPrice: item.cost,
          value: item.value,
          reorderLevel: 0,
          reorderQty: 0,
          maxStockLevel: 0,
          barcode: '', // assigned below: unique auto barcode, different from item code
          barCode: '',
          isBulkItem: false,
          remark: item.category ? `Imported (${item.category})` : '',
          color: '',
          importBatch: batchId,
          migrationDate: importDate,
        });
      }
    }

    let insertedCount = 0;
    let updatedCount = 0;

    // 4. Perform insertions in safe batches of 250 records
    const INSERT_BATCH_SIZE = 250;
    if (toInsert.length > 0) {
      let seq = await getMaxAutoBarcodeSeq();
      for (const doc of toInsert) {
        seq += 1;
        doc.barcode = formatAutoBarcode(seq);
        doc.barCode = doc.barcode;
      }
    }

    for (let i = 0; i < toInsert.length; i += INSERT_BATCH_SIZE) {
      const chunk = toInsert.slice(i, i + INSERT_BATCH_SIZE);
      try {
        const insertRes = await Item.insertMany(chunk, { ordered: false });
        insertedCount += insertRes.length;
      } catch (err) {
        if (err.insertedDocs && err.insertedDocs.length) {
          insertedCount += err.insertedDocs.length;
        }
        if (err.writeErrors && err.writeErrors.length) {
          err.writeErrors.forEach((we) => {
            const failedDoc = chunk[we.index];
            errors.push({
              row: failedDoc ? failedDoc._sourceRow : 'Unknown',
              code: failedDoc ? failedDoc.code : 'Unknown',
              description: failedDoc ? failedDoc.description : 'Unknown',
              reason: we.errmsg || 'Database constraint error',
            });
          });
        } else {
          errors.push({
            row: 'N/A',
            code: 'BATCH_FAIL',
            description: `Insert batch starting at record ${i + 1}`,
            reason: err.message || 'Error inserting batch of records',
          });
        }
      }
    }

    // 5. Perform updates in safe batches of 500 records if overwrite was requested
    if (toUpdate.length > 0) {
      const UPDATE_BATCH_SIZE = 500;
      for (let i = 0; i < toUpdate.length; i += UPDATE_BATCH_SIZE) {
        const chunk = toUpdate.slice(i, i + UPDATE_BATCH_SIZE);
        const bulkOps = chunk.map((u) => {
          const updateFields = {
            description: u.description,
            quantity: Math.max(0, Number(u.quantity) || 0),
            stockInHand: Math.max(0, Number(u.quantity) || 0),
            sellingPrice: Math.max(0, Number(u.sellingPrice) || 0),
            finalSellingPrice: Math.max(0, Number(u.sellingPrice) || 0),
            discountedPrice: Math.max(0, Number(u.sellingPrice) || 0),
            averageCost: Math.max(0, Number(u.cost) || 0),
            lastGrnPrice: Math.max(0, Number(u.cost) || 0),
            costPrice: Math.max(0, Number(u.cost) || 0),
            value: Math.max(0, Number(u.value) || 0),
            lastImportBatch: batchId,
            lastImportDate: importDate,
          };
          if (u.bin && String(u.bin).trim()) {
            updateFields.location = String(u.bin).trim();
            updateFields.rackBin = String(u.bin).trim();
          }
          if (u.category && String(u.category).trim() && String(u.category).trim() !== 'General') {
            updateFields.category = String(u.category).trim();
          }
          return {
            updateOne: {
              filter: { code: u.code },
              update: { $set: updateFields },
            },
          };
        });

        try {
          const updateRes = await Item.bulkWrite(bulkOps, { ordered: false });
          updatedCount += updateRes.modifiedCount || 0;
        } catch (err) {
          errors.push({
            row: 'N/A',
            code: 'UPDATE_BATCH_FAIL',
            description: `Update batch starting at record ${i + 1}`,
            reason: err.message || 'Error updating existing item descriptions',
          });
        }
      }
    }

    return res.status(200).json({
      success: true,
      message: `Import completed: ${insertedCount} items created, ${updatedCount} updated, ${skipped.length} existing skipped, ${duplicates.length} duplicates in file, ${invalid.length} invalid.`,
      batchId,
      migrationDate: importDate,
      summary: {
        totalRows,
        importedCount: insertedCount,
        updatedCount,
        skippedCount: skipped.length,
        duplicateCount: duplicates.length,
        invalidCount: invalid.length,
        errorCount: errors.length,
        stockVarianceCount: stockDifferences.length,
      },
      skipped,
      duplicates,
      invalid,
      errors,
      stockDifferences: stockDifferences.slice(0, 500),
    });
  } catch (error) {
    next(error);
  }
};

