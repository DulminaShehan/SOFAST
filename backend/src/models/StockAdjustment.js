import mongoose from 'mongoose';

const stockAdjustmentLineSchema = new mongoose.Schema(
  {
    itemId: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    code: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
    barcode: {
      type: String,
      trim: true,
      default: '',
    },
    category: {
      type: String,
      trim: true,
      default: '',
    },
    rackBin: {
      type: String,
      trim: true,
      default: '',
    },
    quantity: {
      type: Number,
      required: true,
      min: [0.0001, 'Quantity must be greater than 0'],
    },
    cost: {
      type: Number,
      default: 0,
      min: 0,
    },
    sellingPrice: {
      type: Number,
      default: 0,
      min: 0,
    },
    discount: {
      type: Number,
      default: 0,
      min: 0,
    },
    value: {
      type: Number,
      default: 0,
    },
    previousStock: {
      type: Number,
      default: 0,
    },
    newStock: {
      type: Number,
      default: 0,
    },
  },
  { _id: false }
);

const stockAdjustmentSchema = new mongoose.Schema(
  {
    no: {
      type: Number,
      index: true,
    },
    adjustmentNumber: {
      type: String,
      required: [true, 'Adjustment number is required'],
      unique: true,
      trim: true,
      index: true,
    },
    date: {
      type: String,
      required: [true, 'Adjustment date is required'],
      trim: true,
    },
    adjustType: {
      type: String,
      required: [true, 'Adjust type is required'],
      trim: true,
    },
    adjustDirection: {
      type: String,
      enum: ['add', 'deduct'],
      default: 'add',
    },
    remark: {
      type: String,
      trim: true,
      default: '',
    },
    lineItems: {
      type: [stockAdjustmentLineSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'At least one item is required for stock adjustment',
      },
    },
    totalQuantity: {
      type: Number,
      default: 0,
    },
    totalValue: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: ['saved', 'deleted'],
      default: 'saved',
      index: true,
    },
    createdBy: {
      type: String,
      trim: true,
      default: 'admin',
    },
  },
  {
    timestamps: true,
    collection: 'stock_adjustments',
  }
);

const StockAdjustment =
  mongoose.models.StockAdjustment || mongoose.model('StockAdjustment', stockAdjustmentSchema);

export default StockAdjustment;
