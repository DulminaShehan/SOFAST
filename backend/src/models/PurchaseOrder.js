import mongoose from 'mongoose';

const purchaseOrderLineSchema = new mongoose.Schema(
  {
    itemId: { type: mongoose.Schema.Types.Mixed, default: null },
    code: { type: String, required: true, trim: true },
    description: { type: String, trim: true, default: '' },
    currentStock: { type: Number, default: 0 },
    reorderLevel: { type: Number, default: 0 },
    purchaseQuantity: { type: Number, required: true, min: [0.0001, 'Purchase quantity must be > 0'] },
    unitPrice: { type: Number, default: 0, min: 0 },
    lineTotal: { type: Number, default: 0 },
  },
  { _id: false }
);

const purchaseOrderSchema = new mongoose.Schema(
  {
    no: { type: Number, index: true },
    poNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    date: { type: String, required: true, trim: true },
    supplierId: { type: mongoose.Schema.Types.Mixed, default: null },
    supplierCode: { type: String, trim: true, default: '' },
    supplierName: { type: String, trim: true, default: '' },
    remarks: { type: String, trim: true, default: '' },
    lineItems: {
      type: [purchaseOrderLineSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'At least one item is required for a Purchase Order',
      },
    },
    totalItems: { type: Number, default: 0 },
    totalQuantity: { type: Number, default: 0 },
    estimatedTotal: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['Draft', 'Ordered', 'Cancelled'],
      default: 'Ordered',
    },
    createdBy: { type: String, trim: true, default: 'admin' },
  },
  {
    timestamps: true,
    collection: 'purchaseorders',
  }
);

const PurchaseOrder =
  mongoose.models.PurchaseOrder || mongoose.model('PurchaseOrder', purchaseOrderSchema);

export default PurchaseOrder;
