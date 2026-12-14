import mongoose from 'mongoose';
import Item from '../models/Item.js';
import PriceUpdateBatch from '../models/PriceUpdateBatch.js';
import { computeItemPricing } from './itemController.js';

const isDbConnected = () => mongoose.connection.readyState === 1;
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const parseStrictNumber = (val) => {
  if (val === null || val === undefined) return { isBlank: true, valid: false, value: null };
  const s = String(val).trim().replace(/,/g, '');
  if (s === '') return { isBlank: true, valid: false, value: null };
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return { isBlank: false, valid: false, value: null };
  return { isBlank: false, valid: true, value: round2(n) };
};

/**
 * @route   POST /api/price-updates/preview
 * @desc    Match uploaded Excel rows against Item Master and compute price comparison preview
 */
export const previewPriceUpdate = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(503).json({ success: false, message: 'Database is not connected' });
    }

    const {
      rows = [],
      matchByBarcode = true,
      updateFields = { purchasePrice: true, sellingPrice: false, discount: false },
    } = req.body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ success: false, message: 'No Excel rows provided for preview' });
    }

    // Count occurrences of each exact Item Code in uploaded file to detect duplicates
    const codeCounts = new Map();
    const allCodes = [];
    const allBarcodes = [];

    for (const r of rows) {
      const code = String(r.code ?? '').trim();
      const barcode = String(r.barcode ?? '').trim();
      if (code) {
        const key = code.toLowerCase();
        codeCounts.set(key, (codeCounts.get(key) || 0) + 1);
        allCodes.push(code);
      }
      if (barcode) allBarcodes.push(barcode);
    }

    const orConds = [];
    if (allCodes.length > 0) orConds.push({ code: { $in: allCodes } });
    if (matchByBarcode && allBarcodes.length > 0) {
      orConds.push({ barcode: { $in: allBarcodes } });
      orConds.push({ barCode: { $in: allBarcodes } });
    }

    const dbItems =
      orConds.length > 0
        ? await Item.find({ $or: orConds }, {
            _id: 1,
            code: 1,
            description: 1,
            barcode: 1,
            barCode: 1,
            costPrice: 1,
            lastGrnPrice: 1,
            averageCost: 1,
            sellingPrice: 1,
            finalSellingPrice: 1,
            discountPercentage: 1,
          }).lean()
        : [];

    const byCode = new Map();
    const byBarcode = new Map();
    dbItems.forEach((it) => {
      if (it.code) byCode.set(String(it.code).trim().toLowerCase(), it);
      const bc = String(it.barcode || it.barCode || '').trim();
      if (bc) byBarcode.set(bc.toLowerCase(), it);
    });

    const previewRows = [];
    let matchedItems = 0;
    let pricesUpdated = 0;
    let noChange = 0;
    let itemsNotFound = 0;
    let duplicateRecords = 0;
    let invalidRecords = 0;

    for (let idx = 0; idx < rows.length; idx++) {
      const raw = rows[idx];
      const code = String(raw.code ?? '').trim();
      const barcode = String(raw.barcode ?? '').trim();
      const rawDesc = String(raw.description ?? '').trim();

      const pCost = parseStrictNumber(raw.purchasePrice);
      const pSell = parseStrictNumber(raw.sellingPrice);
      const pDisc = parseStrictNumber(raw.discount);

      // Find matching Item Master record
      let matched = code ? byCode.get(code.toLowerCase()) : null;
      if (!matched && matchByBarcode && barcode) {
        matched = byBarcode.get(barcode.toLowerCase());
      }

      const isDup = code && (codeCounts.get(code.toLowerCase()) || 0) > 1;

      if (!matched) {
        itemsNotFound++;
        previewRows.push({
          rowNumber: raw.rowNumber || idx + 1,
          itemId: null,
          code,
          barcode,
          description: rawDesc || '-',
          currentPurchasePrice: 0,
          newPurchasePrice: pCost.valid ? pCost.value : null,
          currentSellingPrice: 0,
          newSellingPrice: pSell.valid ? pSell.value : null,
          currentDiscount: 0,
          newDiscount: pDisc.valid ? pDisc.value : null,
          priceDifference: 0,
          status: 'Item Not Found',
        });
        continue;
      }

      matchedItems++;

      const curPurchase = round2(
        matched.costPrice !== undefined && matched.costPrice !== null
          ? Number(matched.costPrice)
          : Number(matched.lastGrnPrice || matched.averageCost || 0)
      );
      const curSelling = round2(
        matched.sellingPrice !== undefined && matched.sellingPrice !== null
          ? Number(matched.sellingPrice)
          : Number(matched.finalSellingPrice || 0)
      );
      const curDiscount = round2(Number(matched.discountPercentage || 0));

      if (isDup) {
        duplicateRecords++;
        previewRows.push({
          rowNumber: raw.rowNumber || idx + 1,
          itemId: matched._id,
          code: matched.code,
          barcode: matched.barcode || matched.barCode || barcode,
          description: matched.description || rawDesc,
          currentPurchasePrice: curPurchase,
          newPurchasePrice: pCost.valid ? pCost.value : curPurchase,
          currentSellingPrice: curSelling,
          newSellingPrice: pSell.valid ? pSell.value : curSelling,
          currentDiscount: curDiscount,
          newDiscount: pDisc.valid ? pDisc.value : curDiscount,
          priceDifference: 0,
          status: 'Duplicate Item',
        });
        continue;
      }

      // Validate selected fields
      const costInvalid = updateFields.purchasePrice && !pCost.isBlank && !pCost.valid;
      const sellInvalid = updateFields.sellingPrice && !pSell.isBlank && !pSell.valid;
      const discInvalid =
        updateFields.discount &&
        !pDisc.isBlank &&
        (!pDisc.valid || pDisc.value > 100);

      const allSelectedBlank =
        (!updateFields.purchasePrice || pCost.isBlank) &&
        (!updateFields.sellingPrice || pSell.isBlank) &&
        (!updateFields.discount || pDisc.isBlank);

      if (costInvalid || sellInvalid || discInvalid || allSelectedBlank) {
        invalidRecords++;
        previewRows.push({
          rowNumber: raw.rowNumber || idx + 1,
          itemId: matched._id,
          code: matched.code,
          barcode: matched.barcode || matched.barCode || barcode,
          description: matched.description || rawDesc,
          currentPurchasePrice: curPurchase,
          newPurchasePrice: pCost.valid ? pCost.value : null,
          currentSellingPrice: curSelling,
          newSellingPrice: pSell.valid ? pSell.value : null,
          currentDiscount: curDiscount,
          newDiscount: pDisc.valid ? pDisc.value : null,
          priceDifference: 0,
          status: 'Invalid Price',
        });
        continue;
      }

      const nextPurchase =
        updateFields.purchasePrice && pCost.valid ? pCost.value : curPurchase;
      const nextSelling =
        updateFields.sellingPrice && pSell.valid ? pSell.value : curSelling;
      const nextDiscount =
        updateFields.discount && pDisc.valid ? pDisc.value : curDiscount;

      const purchaseChanged =
        updateFields.purchasePrice && pCost.valid && Math.abs(nextPurchase - curPurchase) > 0.001;
      const sellingChanged =
        updateFields.sellingPrice && pSell.valid && Math.abs(nextSelling - curSelling) > 0.001;
      const discountChanged =
        updateFields.discount && pDisc.valid && Math.abs(nextDiscount - curDiscount) > 0.001;

      const hasChanged = purchaseChanged || sellingChanged || discountChanged;
      if (hasChanged) pricesUpdated++;
      else noChange++;

      const priceDifference = sellingChanged
        ? round2(nextSelling - curSelling)
        : purchaseChanged
        ? round2(nextPurchase - curPurchase)
        : 0;

      previewRows.push({
        rowNumber: raw.rowNumber || idx + 1,
        itemId: matched._id,
        code: matched.code,
        barcode: matched.barcode || matched.barCode || barcode,
        description: matched.description || rawDesc,
        currentPurchasePrice: curPurchase,
        newPurchasePrice: nextPurchase,
        currentSellingPrice: curSelling,
        newSellingPrice: nextSelling,
        currentDiscount: curDiscount,
        newDiscount: nextDiscount,
        priceDifference,
        status: hasChanged ? 'Price Changed' : 'No Change',
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        previewRows,
        summary: {
          totalRecords: rows.length,
          matchedItems,
          pricesUpdated,
          noChange,
          itemsNotFound,
          duplicateRecords,
          invalidRecords,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * @route   POST /api/price-updates/confirm
 * @desc    Apply confirmed price updates inside a MongoDB ACID transaction
 */
export const confirmPriceUpdate = async (req, res, next) => {
  if (!isDbConnected()) {
    return res.status(503).json({ success: false, message: 'Database is not connected' });
  }

  const {
    supplierCode = '',
    supplierName = '',
    fileName = '',
    uploadHash = '',
    updateFields = { purchasePrice: true, sellingPrice: false, discount: false },
    previewRows = [],
    summary = {},
  } = req.body;

  if (!Array.isArray(previewRows) || previewRows.length === 0) {
    return res.status(400).json({ success: false, message: 'No preview rows to process' });
  }

  // Duplicate upload protection
  if (uploadHash) {
    const existingBatch = await PriceUpdateBatch.findOne({ uploadHash }).lean();
    if (existingBatch) {
      return res.status(409).json({
        success: false,
        message: `This file upload was already processed in Batch ${existingBatch.batchId} on ${existingBatch.date}.`,
      });
    }
  }

  const rowsToUpdate = previewRows.filter((r) => r.status === 'Price Changed' && r.code);
  if (rowsToUpdate.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'No items with status "Price Changed" to update.',
    });
  }

  const session = await mongoose.startSession();
  let createdBatch = null;

  try {
    await session.withTransaction(async () => {
      const latest = await PriceUpdateBatch.findOne({ no: { $exists: true } })
        .sort({ no: -1 })
        .session(session)
        .lean();
      const nextNo = (latest?.no || 0) + 1;
      const dateStr = new Date().toISOString().split('T')[0];
      const batchId = `PU-${dateStr.replace(/-/g, '')}-${String(nextNo).padStart(4, '0')}`;

      const auditItems = [];

      for (const row of rowsToUpdate) {
        const itemDoc = row.itemId
          ? await Item.findById(row.itemId).session(session)
          : await Item.findOne({ code: row.code }).session(session);

        if (!itemDoc) continue;

        const prevPurchase = round2(
          itemDoc.costPrice !== undefined && itemDoc.costPrice !== null
            ? Number(itemDoc.costPrice)
            : Number(itemDoc.lastGrnPrice || itemDoc.averageCost || 0)
        );
        const prevSelling = round2(
          itemDoc.sellingPrice !== undefined && itemDoc.sellingPrice !== null
            ? Number(itemDoc.sellingPrice)
            : Number(itemDoc.finalSellingPrice || 0)
        );
        const prevDiscount = round2(Number(itemDoc.discountPercentage || 0));

        let nextPurchase = prevPurchase;
        let nextSelling = prevSelling;
        let nextDiscount = prevDiscount;

        if (updateFields.purchasePrice && row.newPurchasePrice !== null && row.newPurchasePrice !== undefined) {
          nextPurchase = round2(Number(row.newPurchasePrice));
          itemDoc.costPrice = nextPurchase;
          itemDoc.averageCost = nextPurchase;
          itemDoc.lastGrnPrice = nextPurchase;
          const stockQty = Number(itemDoc.quantity !== undefined ? itemDoc.quantity : itemDoc.stockInHand || 0);
          itemDoc.value = round2(stockQty * nextPurchase);
        }

        if (updateFields.sellingPrice && row.newSellingPrice !== null && row.newSellingPrice !== undefined) {
          nextSelling = round2(Number(row.newSellingPrice));
        }

        if (updateFields.discount && row.newDiscount !== null && row.newDiscount !== undefined) {
          nextDiscount = round2(Number(row.newDiscount));
        }

        if (updateFields.sellingPrice || updateFields.discount) {
          const pricing = computeItemPricing(
            nextSelling,
            nextDiscount,
            itemDoc.roundOffOption,
            itemDoc.roundOffStep,
            itemDoc.is_round_off
          );
          itemDoc.sellingPrice = pricing.sellingPrice;
          itemDoc.discountPercentage = pricing.discountPercentage;
          itemDoc.discountAmount = pricing.discountAmount;
          itemDoc.discountedPrice = pricing.discountedPrice;
          itemDoc.finalSellingPrice = pricing.finalSellingPrice;
        }

        await itemDoc.save({ session });

        auditItems.push({
          itemId: itemDoc._id,
          code: itemDoc.code,
          description: itemDoc.description,
          prevPurchasePrice: prevPurchase,
          newPurchasePrice: nextPurchase,
          prevSellingPrice: prevSelling,
          newSellingPrice: nextSelling,
          prevDiscount,
          newDiscount: nextDiscount,
          status: 'Updated',
        });
      }

      const [saved] = await PriceUpdateBatch.create(
        [
          {
            no: nextNo,
            batchId,
            uploadHash,
            date: dateStr,
            supplierCode: String(supplierCode || '').trim(),
            supplierName: String(supplierName || '').trim(),
            fileName: String(fileName || '').trim(),
            updatedFields: {
              purchasePrice: Boolean(updateFields.purchasePrice),
              sellingPrice: Boolean(updateFields.sellingPrice),
              discount: Boolean(updateFields.discount),
            },
            summary: {
              totalRecords: Number(summary.totalRecords || previewRows.length),
              matchedItems: Number(summary.matchedItems || 0),
              pricesUpdated: auditItems.length,
              noChange: Number(summary.noChange || 0),
              itemsNotFound: Number(summary.itemsNotFound || 0),
              duplicateRecords: Number(summary.duplicateRecords || 0),
              invalidRecords: Number(summary.invalidRecords || 0),
            },
            items: auditItems,
            updatedBy: req.headers['x-username'] || 'admin',
          },
        ],
        { session }
      );

      createdBatch = saved;
    });

    return res.status(201).json({
      success: true,
      message: `Price Update Batch ${createdBatch.batchId} completed (${createdBatch.items.length} item(s) updated).`,
      data: createdBatch,
    });
  } catch (error) {
    next(error);
  } finally {
    await session.endSession();
  }
};

/**
 * @route   GET /api/price-updates/history
 * @desc    Retrieve Price Update History filtered by supplier, itemCode, or date
 */
export const getPriceUpdateHistory = async (req, res, next) => {
  try {
    if (!isDbConnected()) {
      return res.status(200).json({ success: true, data: { batches: [], rows: [] } });
    }

    const { supplier = '', itemCode = '', startDate = '', endDate = '' } = req.query;
    const query = {};

    if (supplier && supplier.trim() && supplier !== 'All') {
      const rx = new RegExp(escapeRegex(supplier.trim()), 'i');
      query.$or = [{ supplierCode: rx }, { supplierName: rx }];
    }
    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = String(startDate).trim();
      if (endDate) query.date.$lte = String(endDate).trim();
    }

    const batches = await PriceUpdateBatch.find(query)
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const codeQ = String(itemCode || '').trim().toLowerCase();
    const rows = [];

    batches.forEach((b) => {
      (b.items || []).forEach((it) => {
        if (
          codeQ &&
          !String(it.code || '').toLowerCase().includes(codeQ) &&
          !String(it.description || '').toLowerCase().includes(codeQ)
        ) {
          return;
        }
        rows.push({
          batchId: b.batchId,
          date: b.date,
          createdAt: b.createdAt,
          supplierCode: b.supplierCode,
          supplierName: b.supplierName,
          fileName: b.fileName,
          updatedBy: b.updatedBy,
          ...it,
        });
      });
    });

    return res.status(200).json({
      success: true,
      data: { batches, rows },
    });
  } catch (error) {
    next(error);
  }
};
