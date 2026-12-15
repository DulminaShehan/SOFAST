import mongoose from 'mongoose';

/**
 * Warranty Claim
 * A claim made to a warranty company for item(s) sold on an original Sales Invoice.
 * Kept completely separate from the invoice, the customer's normal credit balance,
 * settlements and stock. Payments are stored in 'warrantypayments'.
 * Maps to the 'warrantyclaims' collection.
 */

export const WARRANTY_CLAIM_STATUSES = [
  'Draft',
  'Submitted',
  'Pending',
  'Approved',
  'Partially Paid',
  'Fully Paid',
  'Rejected',
];

const auditEntrySchema = new mongoose.Schema(
  {
    action: { type: String, trim: true, default: '' },
    status: { type: String, trim: true, default: '' },
    details: { type: String, trim: true, default: '' },
    by: { type: String, trim: true, default: '' },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const claimLineSchema = new mongoose.Schema(
  {
    invoiceLineId: { type: String, trim: true, default: '' },
    itemCode: { type: String, trim: true, required: true },
    description: { type: String, trim: true, default: '' },
    invoiceQty: { type: Number, default: 0 },
    sellingPrice: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    lineValue: { type: Number, default: 0 },
    claimQty: { type: Number, required: true, min: [0.0001, 'Claim quantity must be greater than zero'] },
    claimAmount: { type: Number, required: true, min: [0, 'Claim amount cannot be negative'] },
    remarks: { type: String, trim: true, default: '' },
  },
  { _id: false }
);

const warrantyClaimSchema = new mongoose.Schema(
  {
    claimNumber: { type: String, trim: true, required: true, unique: true, index: true },
    no: { type: Number, index: true },
    date: { type: Date, default: Date.now },

    // Original invoice (read only reference — the invoice itself is never modified)
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', index: true },
    invoiceNumber: { type: String, trim: true, required: true, index: true },
    invoiceDate: { type: Date },
    invoiceTotal: { type: Number, default: 0 },

    customerCode: { type: String, trim: true, default: '', index: true },
    customerName: { type: String, trim: true, default: '' },
    customerTelephone: { type: String, trim: true, default: '' },

    vehicleNumber: { type: String, trim: true, default: '' },
    warrantyCompany: { type: String, trim: true, required: true, index: true },
    remarks: { type: String, trim: true, default: '' },

    lineItems: { type: [claimLineSchema], default: [] },
    totalClaimAmount: { type: Number, default: 0 },

    // Receivable from the warranty company (only counts once Approved)
    approvedAmount: { type: Number, default: 0 },
    // Sum of cheque payments that have not been returned/bounced
    amountReceived: { type: Number, default: 0 },
    // Sum of cheque payments that have been realized (cleared)
    amountRealized: { type: Number, default: 0 },

    status: { type: String, enum: WARRANTY_CLAIM_STATUSES, default: 'Draft', index: true },
    rejectedReason: { type: String, trim: true, default: '' },

    auditLog: { type: [auditEntrySchema], default: [] },
    createdBy: { type: String, trim: true, default: '' },
    updatedBy: { type: String, trim: true, default: '' },
  },
  { timestamps: true, collection: 'warrantyclaims' }
);

const WarrantyClaim =
  mongoose.models.WarrantyClaim || mongoose.model('WarrantyClaim', warrantyClaimSchema);

export default WarrantyClaim;
