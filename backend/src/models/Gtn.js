import mongoose from 'mongoose';

const gtnLineSchema = new mongoose.Schema(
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
    fromLocation: {
      type: String,
      required: true,
      trim: true,
    },
    availableSourceBefore: {
      type: Number,
      default: 0,
    },
    sourceAfter: {
      type: Number,
      default: 0,
    },
    toLocation: {
      type: String,
      required: true,
      trim: true,
    },
    availableDestBefore: {
      type: Number,
      default: 0,
    },
    destAfter: {
      type: Number,
      default: 0,
    },
    transferQuantity: {
      type: Number,
      required: true,
      min: [0.0001, 'Transfer quantity must be greater than zero'],
    },
    totalStockSnapshot: {
      type: Number,
      default: 0,
    },
  },
  { _id: false }
);

const gtnSchema = new mongoose.Schema(
  {
    no: {
      type: Number,
      index: true,
    },
    gtnNumber: {
      type: String,
      required: [true, 'GTN Number is required'],
      unique: true,
      trim: true,
      index: true,
    },
    date: {
      type: String,
      required: [true, 'Date is required'],
      trim: true,
    },
    referenceNumber: {
      type: String,
      trim: true,
      default: '',
    },
    remarks: {
      type: String,
      trim: true,
      default: '',
    },
    lineItems: {
      type: [gtnLineSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'At least one transfer item is required',
      },
    },
    totalItems: {
      type: Number,
      default: 0,
    },
    totalTransferQuantity: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: ['Posted', 'Deleted'],
      default: 'Posted',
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
    collection: 'gtns',
  }
);

const Gtn = mongoose.models.Gtn || mongoose.model('Gtn', gtnSchema);

export default Gtn;
