import mongoose from 'mongoose';
import Grn from '../models/Grn.js';
import GrnApproval from '../models/GrnApproval.js';
import Supplier from '../models/Supplier.js';
import {
  aggregateGrnItemsByCode,
  findItemOrManualRecord,
  applyGrnStockMovement,
} from './grnController.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const ALLOWED_EXTENSIONS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'xls', 'xlsx']);
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream',
]);
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5MB per file
const MAX_ATTACHMENTS = 10;

const getActor = (req) => ({
  username:
    String(req.user?.username || req.headers['x-username'] || '').trim() || 'User',
  userId: String(req.user?.userId || req.headers['x-user-id'] || '').trim(),
  isAdmin:
    Boolean(req.user?.isAdmin) ||
    String(req.headers['x-user-role'] || '').toLowerCase() === 'admin',
});

const computeNextAGrnNumber = async (db, session = null) => {
  const existing = await GrnApproval.find({}, { no: 1, approvalNumber: 1 })
    .session(session)
    .lean();

  let maxNo = 0;
  const used = new Set();
  for (const doc of existing) {
    if (doc.approvalNumber) used.add(String(doc.approvalNumber).trim());
    const n = Number(doc.no);
    if (!isNaN(n) && n > maxNo) maxNo = n;
    const m = /^A-GRN-(\d+)$/i.exec(String(doc.approvalNumber || '').trim());
    if (m) {
      const parsed = parseInt(m[1], 10);
      if (!isNaN(parsed) && parsed > maxNo) maxNo = parsed;
    }
  }

  const seqDoc = await db.collection('docnumbers').findOne({ docType: 'A-GRN' }, { session });
  const seqNo = Number(seqDoc?.currentNumber || 0);
  if (!isNaN(seqNo) && seqNo > maxNo) maxNo = seqNo;

  let nextNo = maxNo + 1;
  let candidate = `A-GRN-${String(nextNo).padStart(4, '0')}`;
  while (used.has(candidate)) {
    nextNo++;
    candidate = `A-GRN-${String(nextNo).padStart(4, '0')}`;
  }

  return { no: nextNo, approvalNumber: candidate };
};

const computeNextOfficialGrnNumber = async (db, session = null) => {
  const existingGrns = await Grn.find({}, { no: 1, grnNumber: 1 })
    .session(session)
    .lean();

  const usedGrnNumbers = new Set();
  let maxNumeric = 0;
  for (const g of existingGrns) {
    if (g.grnNumber !== undefined && g.grnNumber !== null) {
      const str = String(g.grnNumber).trim();
      usedGrnNumbers.add(str);
      if (/^\d+$/.test(str)) {
        const parsed = parseInt(str, 10);
        if (!isNaN(parsed) && parsed > maxNumeric) maxNumeric = parsed;
      }
    }
  }

  let candidate = maxNumeric > 0 ? maxNumeric + 1 : 1;
  while (usedGrnNumbers.has(String(candidate))) {
    candidate++;
  }

  return { no: candidate, grnNumber: String(candidate) };
};

const validateAttachments = (rawAttachments, actorUsername) => {
  if (!Array.isArray(rawAttachments)) return [];
  if (rawAttachments.length > MAX_ATTACHMENTS) {
    const err = new Error(`Maximum ${MAX_ATTACHMENTS} supporting documents allowed per A-GRN.`);
    err.statusCode = 400;
    throw err;
  }

  return rawAttachments.map((att, idx) => {
    const fileName = String(att.fileName || att.name || `document_${idx + 1}`).trim();
    const ext = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      const err = new Error(
        `Unsupported file format '${fileName}'. Allowed formats: PDF, JPG, JPEG, PNG, XLS, XLSX.`
      );
      err.statusCode = 400;
      throw err;
    }

    const mimeType = String(att.mimeType || att.type || 'application/octet-stream').toLowerCase();
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      const err = new Error(`Unsupported MIME type '${mimeType}' for '${fileName}'.`);
      err.statusCode = 400;
      throw err;
    }

    const dataBase64 = String(att.dataBase64 || '').trim();
    if (!dataBase64) {
      const err = new Error(`Attachment '${fileName}' has empty file content.`);
      err.statusCode = 400;
      throw err;
    }

    // Estimate decoded byte size from base64 payload
    const rawB64 = dataBase64.includes(',') ? dataBase64.split(',')[1] : dataBase64;
    const approxBytes = Math.ceil((rawB64.length * 3) / 4);
    if (approxBytes > MAX_FILE_BYTES) {
      const err = new Error(`Attachment '${fileName}' exceeds the 5 MB file size limit.`);
      err.statusCode = 400;
      throw err;
    }

    return {
      _id: att._id && mongoose.Types.ObjectId.isValid(att._id) ? att._id : undefined,
      fileName,
      mimeType,
      fileExt: ext,
      size: Number(att.size || approxBytes),
      dataBase64,
      uploadedBy: att.uploadedBy || actorUsername,
      uploadedAt: att.uploadedAt ? new Date(att.uploadedAt) : new Date(),
    };
  });
};

const validateAndProcessLineItems = async (lineItems) => {
  if (!Array.isArray(lineItems) || lineItems.length === 0) {
    const err = new Error('At least one item is required in the GRN Approval.');
    err.statusCode = 400;
    throw err;
  }

  const processed = [];
  let totalQuantity = 0;
  let grnTotalAmount = 0;

  for (let i = 0; i < lineItems.length; i++) {
    const line = lineItems[i];
    const itemCode = String(line.code || line.itemCode || '').trim();
    if (!itemCode) {
      const err = new Error(`Line item #${i + 1} is missing an Item Code.`);
      err.statusCode = 400;
      throw err;
    }

    const itemRecord = await findItemOrManualRecord(itemCode, line.manualItemId);
    if (itemRecord.type === 'none') {
      const err = new Error(`Item code '${itemCode}' does not exist in Item Master.`);
      err.statusCode = 400;
      throw err;
    }

    const qty = Number(line.quantity !== undefined ? line.quantity : line.qty);
    if (isNaN(qty) || qty <= 0) {
      const err = new Error(`Item '${itemCode}' quantity must be greater than 0.`);
      err.statusCode = 400;
      throw err;
    }

    const unitPrice = Number(line.unitPrice !== undefined ? line.unitPrice : line.price || 0);
    if (isNaN(unitPrice) || unitPrice < 0) {
      const err = new Error(`Item '${itemCode}' purchase price cannot be negative.`);
      err.statusCode = 400;
      throw err;
    }

    const discountPct = Math.max(0, Math.min(100, Number(line.discount ?? line.discountPercentage ?? 0) || 0));
    const lineValue = round2(qty * unitPrice * (1 - discountPct / 100));

    const masterItem = itemRecord.itemDoc;
    const manualItem = itemRecord.manualDoc;
    const desc = String(
      line.description || masterItem?.description || manualItem?.description || ''
    ).trim();
    const sellingPrice = Number(
      line.sellingPrice !== undefined && line.sellingPrice !== ''
        ? line.sellingPrice
        : masterItem?.sellingPrice ?? masterItem?.finalSellingPrice ?? 0
    );
    const closingStock = Number(
      line.closingStock !== undefined && line.closingStock !== ''
        ? line.closingStock
        : masterItem?.quantity ?? masterItem?.stockInHand ?? 0
    );
    const locationCode = String(
      line.locationCode || line.location || masterItem?.location || 'Main Store'
    ).trim();

    totalQuantity = round2(totalQuantity + qty);
    grnTotalAmount = round2(grnTotalAmount + lineValue);

    processed.push({
      code: masterItem?.code || manualItem?.manualCode || itemCode,
      itemCode: masterItem?.code || manualItem?.manualCode || itemCode,
      description: desc,
      unitPrice,
      sellingPrice,
      quantity: qty,
      discount: discountPct,
      discountPercentage: discountPct,
      totalValue: lineValue,
      value: lineValue,
      closingStock,
      locationCode,
      lastGrn: String(line.lastGrn || ''),
      lastGrnDate: String(line.lastGrnDate || ''),
      isManualItem: Boolean(manualItem),
      manualItemId: manualItem?._id || null,
    });
  }

  return {
    processedLineItems: processed,
    totalItems: processed.length,
    totalQuantity,
    grnTotalAmount,
  };
};

/**
 * GET /api/grn-approvals/next-number
 */
export const getNextAGrnNumber = async (req, res, next) => {
  try {
    const db = mongoose.connection.db;
    const data = await computeNextAGrnNumber(db);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/grn-approvals/pending-count
 */
export const getPendingApprovalCount = async (req, res, next) => {
  try {
    const actor = getActor(req);
    const filter = actor.isAdmin
      ? { status: 'Pending' }
      : {
          submittedBy: actor.username,
          status: { $in: ['Rejected', 'Returned for Correction'] },
        };
    const count = await GrnApproval.countDocuments(filter);
    return res.status(200).json({ success: true, count });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/grn-approvals
 * Admin sees all submissions; normal user sees only own submissions.
 */
export const getGrnApprovals = async (req, res, next) => {
  try {
    const actor = getActor(req);
    const {
      status = 'all',
      supplier = '',
      approvalNumber = '',
      dateFrom = '',
      dateTo = '',
    } = req.query;

    const query = {};
    if (!actor.isAdmin) {
      query.submittedBy = actor.username;
    }

    if (status && status !== 'all') {
      query.status = status;
    } else if (actor.isAdmin) {
      query.status = { $ne: 'Cancelled' };
    }

    if (supplier.trim()) {
      const rx = { $regex: supplier.trim(), $options: 'i' };
      query.$or = [{ supplierName: rx }, { supplierCode: rx }];
    }
    if (approvalNumber.trim()) {
      query.approvalNumber = { $regex: approvalNumber.trim(), $options: 'i' };
    }
    if (dateFrom || dateTo) {
      query.date = {};
      if (dateFrom) query.date.$gte = new Date(`${dateFrom}T00:00:00.000Z`);
      if (dateTo) query.date.$lte = new Date(`${dateTo}T23:59:59.999Z`);
    }

    // Exclude heavy base64 data from list payload; return attachment metadata
    const list = await GrnApproval.find(query, { 'attachments.dataBase64': 0 })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    return res.status(200).json({ success: true, data: list });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/grn-approvals/:id
 */
export const getGrnApprovalById = async (req, res, next) => {
  try {
    const actor = getActor(req);
    const { id } = req.params;
    const doc = mongoose.Types.ObjectId.isValid(id)
      ? await GrnApproval.findById(id).lean()
      : await GrnApproval.findOne({ approvalNumber: String(id).trim() }).lean();

    if (!doc) {
      return res.status(404).json({ success: false, message: 'GRN Approval record not found' });
    }

    if (!actor.isAdmin && doc.submittedBy !== actor.username) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: you can only view your own GRN Approval submissions.',
      });
    }

    const supplierDoc = await Supplier.findOne({ code: doc.supplierCode }).lean();
    return res.status(200).json({
      success: true,
      data: {
        ...doc,
        supplierDetails: supplierDoc || null,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/grn-approvals/:id/attachments/:attId
 */
export const downloadApprovalAttachment = async (req, res, next) => {
  try {
    const actor = getActor(req);
    const { id, attId } = req.params;
    const doc = mongoose.Types.ObjectId.isValid(id)
      ? await GrnApproval.findById(id).lean()
      : await GrnApproval.findOne({ approvalNumber: String(id).trim() }).lean();

    if (!doc) {
      return res.status(404).json({ success: false, message: 'GRN Approval record not found' });
    }
    if (!actor.isAdmin && doc.submittedBy !== actor.username) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const att = (doc.attachments || []).find((a) => String(a._id) === String(attId));
    if (!att) {
      return res.status(404).json({ success: false, message: 'Attachment not found' });
    }

    const rawB64 = att.dataBase64.includes(',') ? att.dataBase64.split(',')[1] : att.dataBase64;
    const buf = Buffer.from(rawB64, 'base64');
    res.setHeader('Content-Type', att.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(att.fileName)}"`);
    return res.send(buf);
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/grn-approvals
 * Save Draft or Submit for Approval. NEVER updates stock or creates official GRN!
 */
export const createGrnApproval = async (req, res, next) => {
  try {
    const actor = getActor(req);
    const db = mongoose.connection.db;
    const {
      supplierCode,
      supplierInvoiceNo = '',
      paidBy = 'Cash',
      date,
      payDate = null,
      remark = '',
      lineItems = [],
      attachments = [],
      submitForApproval = false,
    } = req.body;

    if (!supplierCode || String(supplierCode).trim() === '') {
      return res.status(400).json({ success: false, message: 'Supplier is required' });
    }

    const existingSupplier = await Supplier.findOne({ code: String(supplierCode).trim() }).lean();
    if (!existingSupplier) {
      return res.status(400).json({
        success: false,
        message: `Supplier '${supplierCode}' does not exist in Supplier Master`,
      });
    }

    const { processedLineItems, totalItems, totalQuantity, grnTotalAmount } =
      await validateAndProcessLineItems(lineItems);
    const validatedAttachments = validateAttachments(attachments, actor.username);

    const parsedPayDate = payDate ? new Date(payDate) : null;
    if (payDate && (!parsedPayDate || isNaN(parsedPayDate.getTime()))) {
      return res.status(400).json({ success: false, message: 'Invalid Supplier Payment Due Date' });
    }

    const { no, approvalNumber } = await computeNextAGrnNumber(db);
    const initialStatus = submitForApproval ? 'Pending' : 'Draft';
    const now = new Date();

    const doc = await GrnApproval.create({
      no,
      approvalNumber,
      date: date ? new Date(date) : now,
      supplierCode: existingSupplier.code,
      supplierName: existingSupplier.name,
      supplierInvoiceNo: String(supplierInvoiceNo || '').trim(),
      paidBy,
      payDate: parsedPayDate,
      remark: String(remark || '').trim(),
      lineItems: processedLineItems,
      totalItems,
      totalQuantity,
      grnTotalAmount,
      attachments: validatedAttachments,
      status: initialStatus,
      submittedBy: actor.username,
      submittedByUserId: actor.userId,
      submittedAt: submitForApproval ? now : null,
      statusHistory: [
        {
          status: initialStatus,
          actionBy: actor.username,
          actionAt: now,
          comments: submitForApproval ? 'Submitted for Main Admin approval' : 'Saved as Draft',
        },
      ],
      revisionHistory: [
        {
          revisionNo: 1,
          editedBy: actor.username,
          editedAt: now,
          summary: submitForApproval ? 'Initial submission' : 'Initial draft',
          totalItems,
          grnTotalAmount,
        },
      ],
    });

    await db.collection('docnumbers').updateOne(
      { docType: 'A-GRN' },
      { $max: { currentNumber: no } },
      { upsert: true }
    );

    return res.status(201).json({
      success: true,
      message: submitForApproval
        ? `${approvalNumber} submitted to Main Admin for approval.`
        : `${approvalNumber} saved as Draft.`,
      data: doc,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    next(error);
  }
};

/**
 * PUT /api/grn-approvals/:id
 * Edit Draft or Returned for Correction, and optionally submit/resubmit for approval.
 */
export const updateGrnApproval = async (req, res, next) => {
  try {
    const actor = getActor(req);
    const { id } = req.params;
    const doc = mongoose.Types.ObjectId.isValid(id)
      ? await GrnApproval.findById(id)
      : await GrnApproval.findOne({ approvalNumber: String(id).trim() });

    if (!doc) {
      return res.status(404).json({ success: false, message: 'GRN Approval record not found' });
    }

    if (!actor.isAdmin && doc.submittedBy !== actor.username) {
      return res.status(403).json({
        success: false,
        message: 'Access denied: you can only edit your own GRN Approval submissions.',
      });
    }

    if (!['Draft', 'Returned for Correction'].includes(doc.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot edit ${doc.approvalNumber} because its status is '${doc.status}'.`,
      });
    }

    const {
      supplierCode,
      supplierInvoiceNo,
      paidBy,
      date,
      payDate,
      remark,
      lineItems,
      attachments,
      submitForApproval = false,
    } = req.body;

    if (supplierCode !== undefined) {
      const existingSupplier = await Supplier.findOne({ code: String(supplierCode).trim() }).lean();
      if (!existingSupplier) {
        return res.status(400).json({
          success: false,
          message: `Supplier '${supplierCode}' does not exist in Supplier Master`,
        });
      }
      doc.supplierCode = existingSupplier.code;
      doc.supplierName = existingSupplier.name;
    }

    if (supplierInvoiceNo !== undefined) doc.supplierInvoiceNo = String(supplierInvoiceNo).trim();
    if (paidBy !== undefined) doc.paidBy = paidBy;
    if (date !== undefined) doc.date = new Date(date);
    if (payDate !== undefined) doc.payDate = payDate ? new Date(payDate) : null;
    if (remark !== undefined) doc.remark = String(remark).trim();

    if (lineItems !== undefined) {
      const { processedLineItems, totalItems, totalQuantity, grnTotalAmount } =
        await validateAndProcessLineItems(lineItems);
      doc.lineItems = processedLineItems;
      doc.totalItems = totalItems;
      doc.totalQuantity = totalQuantity;
      doc.grnTotalAmount = grnTotalAmount;
    }

    if (attachments !== undefined) {
      doc.attachments = validateAttachments(attachments, actor.username);
    }

    const now = new Date();
    const nextStatus = submitForApproval ? 'Pending' : doc.status;
    doc.status = nextStatus;
    if (submitForApproval) {
      doc.submittedAt = now;
    }

    doc.statusHistory.push({
      status: nextStatus,
      actionBy: actor.username,
      actionAt: now,
      comments: submitForApproval ? 'Submitted / Resubmitted for approval' : 'Updated draft',
    });

    doc.revisionHistory.push({
      revisionNo: (doc.revisionHistory?.length || 0) + 1,
      editedBy: actor.username,
      editedAt: now,
      summary: submitForApproval ? 'Edited and submitted' : 'Draft updated',
      totalItems: doc.totalItems,
      grnTotalAmount: doc.grnTotalAmount,
    });

    await doc.save();

    return res.status(200).json({
      success: true,
      message: submitForApproval
        ? `${doc.approvalNumber} submitted to Main Admin for approval.`
        : `${doc.approvalNumber} updated successfully.`,
      data: doc,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    next(error);
  }
};

/**
 * DELETE /api/grn-approvals/:id
 * Cancel a Draft only (never deletes Approved / historical records).
 */
export const cancelGrnApprovalDraft = async (req, res, next) => {
  try {
    const actor = getActor(req);
    const { id } = req.params;
    const doc = await GrnApproval.findById(id);
    if (!doc) {
      return res.status(404).json({ success: false, message: 'GRN Approval record not found' });
    }
    if (!actor.isAdmin && doc.submittedBy !== actor.username) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    if (!['Draft', 'Returned for Correction'].includes(doc.status)) {
      return res.status(400).json({
        success: false,
        message: 'Only Draft or Returned submissions can be cancelled.',
      });
    }

    doc.status = 'Cancelled';
    doc.statusHistory.push({
      status: 'Cancelled',
      actionBy: actor.username,
      actionAt: new Date(),
      comments: 'Cancelled by user',
    });
    await doc.save();

    return res.status(200).json({
      success: true,
      message: `${doc.approvalNumber} cancelled.`,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/grn-approvals/:id/approve (Main Admin ONLY)
 * Atomically validates, creates official GRN, updates stock once, links A-GRN -> Official GRN.
 */
export const approveGrnApproval = async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    const actor = getActor(req);
    const { id } = req.params;
    let updatedApproval = null;
    let createdOfficialGrn = null;

    await session.withTransaction(async () => {
      const db = mongoose.connection.db;
      const approval = mongoose.Types.ObjectId.isValid(id)
        ? await GrnApproval.findById(id).session(session)
        : await GrnApproval.findOne({ approvalNumber: String(id).trim() }).session(session);

      if (!approval) {
        const err = new Error('GRN Approval record not found');
        err.statusCode = 404;
        throw err;
      }

      if (approval.status !== 'Pending' || approval.officialGrnId) {
        const err = new Error(
          `${approval.approvalNumber} cannot be approved (current status: '${approval.status}'${
            approval.officialGrnNumber ? `, official GRN: ${approval.officialGrnNumber}` : ''
          }).`
        );
        err.statusCode = 409;
        throw err;
      }

      const existingSupplier = await Supplier.findOne({ code: approval.supplierCode })
        .session(session)
        .lean();
      if (!existingSupplier) {
        const err = new Error(`Supplier '${approval.supplierCode}' not found in Supplier Master`);
        err.statusCode = 400;
        throw err;
      }

      const { processedLineItems, grnTotalAmount } = await validateAndProcessLineItems(
        approval.lineItems
      );

      const { no: grnNo, grnNumber: officialGrnNumber } = await computeNextOfficialGrnNumber(
        db,
        session
      );

      const now = new Date();
      const [officialGrn] = await Grn.create(
        [
          {
            no: grnNo,
            grnNumber: officialGrnNumber,
            supplierCode: existingSupplier.code,
            supplier: existingSupplier.code,
            supplierName: existingSupplier.name,
            supplierInvoiceNo: approval.supplierInvoiceNo || '',
            invoice: approval.supplierInvoiceNo || '',
            paidBy: approval.paidBy || 'Cash',
            payDate: approval.payDate || null,
            date: approval.date || now,
            remark: approval.remark || '',
            lineItems: processedLineItems,
            grnValue: grnTotalAmount,
            totalValue: grnTotalAmount,
            setValue: 0,
            returnValue: 0,
            amountPaid: 0,
            isPosted: true,
            paymentStatus: 'pending',
            status: 'active',
            grnApprovalId: approval._id,
            approvalNumber: approval.approvalNumber,
            approvedBy: actor.username,
            approvedAt: now,
            attachments: (approval.attachments || []).map((a) => ({
              _id: a._id,
              fileName: a.fileName,
              mimeType: a.mimeType,
              fileExt: a.fileExt,
              size: a.size,
              uploadedBy: a.uploadedBy,
              uploadedAt: a.uploadedAt,
            })),
          },
        ],
        { session }
      );

      await db.collection('docnumbers').updateOne(
        { docType: 'GRN' },
        { $max: { currentNumber: grnNo } },
        { upsert: true, session }
      );

      // Update stock using existing GRN stock logic exactly once
      const itemsMap = aggregateGrnItemsByCode(processedLineItems);
      for (const [code, { quantity: qty, line }] of itemsMap.entries()) {
        await applyGrnStockMovement({
          code,
          quantity: qty,
          line,
          grnNumber: officialGrnNumber,
          grnDate: approval.date || now,
          supplierName: existingSupplier.name,
          supplierCode: existingSupplier.code,
          location: line.locationCode || 'Main Store',
          performedBy: actor.username,
        });
      }

      approval.status = 'Approved';
      approval.officialGrnId = officialGrn._id;
      approval.officialGrnNumber = officialGrnNumber;
      approval.reviewedBy = actor.username;
      approval.reviewedAt = now;
      approval.statusHistory.push({
        status: 'Approved',
        actionBy: actor.username,
        actionAt: now,
        comments: `Approved -> Official GRN #${officialGrnNumber}`,
      });
      await approval.save({ session });

      updatedApproval = approval;
      createdOfficialGrn = officialGrn;
    });

    return res.status(200).json({
      success: true,
      message: `${updatedApproval.approvalNumber} approved! Official GRN #${createdOfficialGrn.grnNumber} created and stock updated.`,
      data: updatedApproval,
      officialGrn: createdOfficialGrn,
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

/**
 * POST /api/grn-approvals/:id/reject (Main Admin ONLY)
 */
export const rejectGrnApproval = async (req, res, next) => {
  try {
    const actor = getActor(req);
    const { id } = req.params;
    const { rejectionReason = '' } = req.body;

    if (!String(rejectionReason).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Rejection reason is required.',
      });
    }

    const doc = mongoose.Types.ObjectId.isValid(id)
      ? await GrnApproval.findById(id)
      : await GrnApproval.findOne({ approvalNumber: String(id).trim() });

    if (!doc) {
      return res.status(404).json({ success: false, message: 'GRN Approval record not found' });
    }
    if (doc.status !== 'Pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot reject ${doc.approvalNumber} (current status: '${doc.status}').`,
      });
    }

    const now = new Date();
    doc.status = 'Rejected';
    doc.rejectionReason = String(rejectionReason).trim();
    doc.reviewedBy = actor.username;
    doc.reviewedAt = now;
    doc.statusHistory.push({
      status: 'Rejected',
      actionBy: actor.username,
      actionAt: now,
      comments: doc.rejectionReason,
    });
    await doc.save();

    return res.status(200).json({
      success: true,
      message: `${doc.approvalNumber} rejected.`,
      data: doc,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/grn-approvals/:id/return-correction (Main Admin ONLY)
 */
export const returnGrnApprovalForCorrection = async (req, res, next) => {
  try {
    const actor = getActor(req);
    const { id } = req.params;
    const { correctionComments = '' } = req.body;

    if (!String(correctionComments).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Correction comments are required.',
      });
    }

    const doc = mongoose.Types.ObjectId.isValid(id)
      ? await GrnApproval.findById(id)
      : await GrnApproval.findOne({ approvalNumber: String(id).trim() });

    if (!doc) {
      return res.status(404).json({ success: false, message: 'GRN Approval record not found' });
    }
    if (doc.status !== 'Pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot return ${doc.approvalNumber} for correction (current status: '${doc.status}').`,
      });
    }

    const now = new Date();
    doc.status = 'Returned for Correction';
    doc.correctionComments = String(correctionComments).trim();
    doc.reviewedBy = actor.username;
    doc.reviewedAt = now;
    doc.statusHistory.push({
      status: 'Returned for Correction',
      actionBy: actor.username,
      actionAt: now,
      comments: doc.correctionComments,
    });
    await doc.save();

    return res.status(200).json({
      success: true,
      message: `${doc.approvalNumber} returned to ${doc.submittedBy} for correction.`,
      data: doc,
    });
  } catch (error) {
    next(error);
  }
};
