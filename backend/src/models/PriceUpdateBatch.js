import mongoose from 'mongoose';

const priceUpdateItemSchema = new mongoose.Schema(
  {
    itemId: { type: mongoose.Schema.Types.Mixed, default: null },
    code: { type: String, required: true, trim: true },
    description: { type: String, trim: true, default: '' },
    prevPurchasePrice: { type: Number, default: 0 },
    newPurchasePrice: { type: Number, default: 0 },
    prevSellingPrice: { type: Number, default: 0 },
    newSellingPrice: { type: Number, default: 0 },
    prevDiscount: { type: Number, default: 0 },
    newDiscount: { type: Number, default: 0 },
    status: { type: String, trim: true, default: 'Price Changed' },
  },
  { _id: false }
);

const priceUpdateBatchSchema = new mongoose.Schema(
  {
    no: { type: Number, index: true },
    batchId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    uploadHash: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    date: { type: String, required: true, trim: true },
    supplierCode: { type: String, trim: true, default: '' },
    supplierName: { type: String, trim: true, default: '' },
    fileName: { type: String, trim: true, default: '' },
    updatedFields: {
      purchasePrice: { type: Boolean, default: false },
      sellingPrice: { type: Boolean, default: false },
      discount: { type: Boolean, default: false },
    },
    summary: {
      totalRecords: { type: Number, default: 0 },
      matchedItems: { type: Number, default: 0 },
      pricesUpdated: { type: Number, default: 0 },
      noChange: { type: Number, default: 0 },
      itemsNotFound: { type: Number, default: 0 },
      duplicateRecords: { type: Number, default: 0 },
      invalidRecords: { type: Number, default: 0 },
    },
    items: { type: [priceUpdateItemSchema], default: [] },
    updatedBy: { type: String, trim: true, default: 'admin' },
  },
  {
    timestamps: true,
    collection: 'price_update_batches',
  }
);

const PriceUpdateBatch =
  mongoose.models.PriceUpdateBatch || mongoose.model('PriceUpdateBatch', priceUpdateBatchSchema);

export default PriceUpdateBatch;
