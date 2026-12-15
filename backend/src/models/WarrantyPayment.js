import mongoose from 'mongoose';

/**
 * Warranty Payment (bank cheque received from a warranty company)
 * Always linked to one Warranty Claim. Never stored as a normal invoice settlement.
 * Records are never deleted; a bounced cheque is marked 'Returned' instead.
 * Maps to the 'warrantypayments' collection.
 */

export const CHEQUE_REALIZATION_STATUSES = ['Pending', 'Realized', 'Returned'];

const historyEntrySchema = new mongoose.Schema(
  {
    action: { type: String, trim: true, default: '' },
    details: { type: String, trim: true, default: '' },
    by: { type: String, trim: true, default: '' },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const warrantyPaymentSchema = new mongoose.Schema(
  {
    paymentNumber: { type: String, trim: true, required: true, unique: true, index: true },
    no: { type: Number, index: true },

    claimId: { type: mongoose.Schema.Types.ObjectId, ref: 'WarrantyClaim', required: true, index: true },
    claimNumber: { type: String, trim: true, required: true, index: true },
    invoiceNumber: { type: String, trim: true, default: '' },
    customerCode: { type: String, trim: true, default: '' },
    customerName: { type: String, trim: true, default: '' },
    warrantyCompany: { type: String, trim: true, default: '', index: true },

    paymentDate: { type: Date, required: true },
    chequeNo: { type: String, trim: true, required: [true, 'Cheque number is required'] },
    chequeDate: { type: Date, required: [true, 'Cheque date is required'] },
    amount: { type: Number, required: true, min: [0.01, 'Cheque amount must be greater than zero'] },
    bankName: { type: String, trim: true, default: '' },
    // Cheque invoice / reference number: the warranty company's payment reference
    chequeReference: { type: String, trim: true, default: '' },
    remarks: { type: String, trim: true, default: '' },

    realizationStatus: { type: String, enum: CHEQUE_REALIZATION_STATUSES, default: 'Pending', index: true },
    realizedDate: { type: Date },

    // claimId|BANK|CHEQUENO — unique, so the same cheque cannot be recorded twice on a claim
    chequeKey: { type: String, required: true, unique: true },

    history: { type: [historyEntrySchema], default: [] },
    createdBy: { type: String, trim: true, default: '' },
  },
  { timestamps: true, collection: 'warrantypayments' }
);

const WarrantyPayment =
  mongoose.models.WarrantyPayment || mongoose.model('WarrantyPayment', warrantyPaymentSchema);

export default WarrantyPayment;
