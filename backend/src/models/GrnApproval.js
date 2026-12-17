import mongoose from 'mongoose';

const approvalLineItemSchema = new mongoose.Schema({
  code: { type: String, trim: true, required: true },
  itemCode: { type: String, trim: true },
  description: { type: String, trim: true, default: '' },
  unitPrice: { type: Number, default: 0 },
  sellingPrice: { type: Number, default: 0 },
  quantity: { type: Number, required: true, min: 0.0001 },
  discount: { type: Number, default: 0 },
  discountPercentage: { type: Number, default: 0 },
  totalValue: { type: Number, default: 0 },
  value: { type: Number, default: 0 },
  closingStock: { type: Number, default: 0 },
  locationCode: { type: String, trim: true, default: 'Main Store' },
  lastGrn: { type: String, trim: true, default: '' },
  lastGrnDate: { type: String, trim: true, default: '' },
  isManualItem: { type: Boolean, default: false },
  manualItemId: { type: mongoose.Schema.Types.ObjectId, default: null },
});

const attachmentSchema = new mongoose.Schema({
  fileName: { type: String, trim: true, required: true },
  mimeType: { type: String, trim: true, required: true },
  fileExt: { type: String, trim: true, default: '' },
  size: { type: Number, default: 0 },
  dataBase64: { type: String, required: true },
  uploadedBy: { type: String, trim: true, default: '' },
  uploadedAt: { type: Date, default: Date.now },
});

const statusHistorySchema = new mongoose.Schema({
  status: { type: String, trim: true, required: true },
  actionBy: { type: String, trim: true, default: '' },
  actionAt: { type: Date, default: Date.now },
  comments: { type: String, trim: true, default: '' },
});

const revisionHistorySchema = new mongoose.Schema({
  revisionNo: { type: Number, required: true },
  editedBy: { type: String, trim: true, default: '' },
  editedAt: { type: Date, default: Date.now },
  summary: { type: String, trim: true, default: '' },
  totalItems: { type: Number, default: 0 },
  grnTotalAmount: { type: Number, default: 0 },
});

const grnApprovalSchema = new mongoose.Schema(
  {
    no: {
      type: Number,
      index: true,
    },
    approvalNumber: {
      type: String,
      trim: true,
      unique: true,
      required: [true, 'A-GRN number is required'],
      index: true,
    },
    officialGrnId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Grn',
      default: null,
      index: true,
    },
    officialGrnNumber: {
      type: String,
      trim: true,
      default: '',
    },
    date: {
      type: Date,
      default: Date.now,
    },
    supplierCode: {
      type: String,
      trim: true,
      required: [true, 'Supplier code is required'],
      index: true,
    },
    supplierName: {
      type: String,
      trim: true,
      default: '',
    },
    supplierInvoiceNo: {
      type: String,
      trim: true,
      default: '',
    },
    paidBy: {
      type: String,
      trim: true,
      default: 'Cash',
    },
    payDate: {
      type: Date,
      default: null,
    },
    remark: {
      type: String,
      trim: true,
      default: '',
    },
    lineItems: {
      type: [approvalLineItemSchema],
      default: [],
    },
    totalItems: {
      type: Number,
      default: 0,
    },
    totalQuantity: {
      type: Number,
      default: 0,
    },
    grnTotalAmount: {
      type: Number,
      default: 0,
    },
    attachments: {
      type: [attachmentSchema],
      default: [],
    },
    status: {
      type: String,
      enum: ['Draft', 'Pending', 'Approved', 'Rejected', 'Returned for Correction', 'Cancelled'],
      default: 'Draft',
      index: true,
    },
    submittedBy: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    submittedByUserId: {
      type: String,
      trim: true,
      default: '',
    },
    submittedAt: {
      type: Date,
      default: null,
    },
    reviewedBy: {
      type: String,
      trim: true,
      default: '',
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    rejectionReason: {
      type: String,
      trim: true,
      default: '',
    },
    correctionComments: {
      type: String,
      trim: true,
      default: '',
    },
    statusHistory: {
      type: [statusHistorySchema],
      default: [],
    },
    revisionHistory: {
      type: [revisionHistorySchema],
      default: [],
    },
  },
  {
    timestamps: true,
    collection: 'grnapprovals',
  }
);

grnApprovalSchema.index({ status: 1, createdAt: -1 });
grnApprovalSchema.index({ submittedBy: 1, createdAt: -1 });

const GrnApproval =
  mongoose.models.GrnApproval ||
  mongoose.model('GrnApproval', grnApprovalSchema);

export default GrnApproval;
