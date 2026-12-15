import mongoose from 'mongoose';

/**
 * Supplier Payment Schema (Accounting -> Have to Pay)
 * Tracks individual payments made against supplier GRNs.
 * Maps to 'supplierpayments' collection in MongoDB.
 */
const supplierPaymentSchema = new mongoose.Schema(
  {
    paymentNumber: {
      type: String,
      trim: true,
      unique: true,
      required: [true, 'Payment number is required'],
      index: true,
    },
    no: {
      type: Number,
      index: true,
    },
    grnId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Grn',
      index: true,
    },
    grnNumber: {
      type: String,
      trim: true,
      required: [true, 'GRN number is required'],
      index: true,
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
    paymentDate: {
      type: Date,
      default: Date.now,
      index: true,
    },
    amount: {
      type: Number,
      required: [true, 'Payment amount is required'],
      min: [0.01, 'Payment amount must be greater than 0'],
    },
    paymentMethod: {
      type: String,
      trim: true,
      enum: ['Cash', 'Card', 'Bank Transfer', 'Cheque'],
      default: 'Cash',
    },
    chequeNumber: {
      type: String,
      trim: true,
      default: '',
    },
    chequeDate: {
      type: Date,
      default: null,
    },
    bankName: {
      type: String,
      trim: true,
      default: '',
    },
    paymentReference: {
      type: String,
      trim: true,
      default: '',
    },
    remarks: {
      type: String,
      trim: true,
      default: '',
    },
    recordedBy: {
      type: String,
      trim: true,
      default: 'System',
    },
    idempotencyKey: {
      type: String,
      trim: true,
      default: undefined,
      index: { unique: true, sparse: true },
    },
    status: {
      type: String,
      enum: ['active', 'reversed'],
      default: 'active',
      index: true,
    },
  },
  {
    timestamps: true,
    collection: 'supplierpayments',
  }
);

supplierPaymentSchema.index({ grnNumber: 1, status: 1 });
supplierPaymentSchema.index({ supplierCode: 1, paymentDate: -1 });

const SupplierPayment =
  mongoose.models.SupplierPayment ||
  mongoose.model('SupplierPayment', supplierPaymentSchema);

export default SupplierPayment;
