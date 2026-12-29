import mongoose from 'mongoose';

const estimateLineSchema = new mongoose.Schema(
  {
    itemId: { type: mongoose.Schema.Types.Mixed, default: null },
    code: { type: String, required: true, trim: true },
    description: { type: String, trim: true, default: '' },
    quantity: { type: Number, required: true, min: [0.0001, 'Quantity must be > 0'] },
    sellingPrice: { type: Number, default: 0, min: 0 },
    useSellingPrice: { type: Boolean, default: true },
    discountPercentage: { type: Number, default: 0, min: 0, max: 100 },
    discountAmount: { type: Number, default: 0, min: 0 },
    finalUnitPrice: { type: Number, default: 0, min: 0 },
    totalValue: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const estimateSchema = new mongoose.Schema(
  {
    no: { type: Number, index: true },
    estimateNumber: {
      type: String,
      required: [true, 'Estimate Number is required'],
      unique: true,
      trim: true,
      index: true,
    },
    date: { type: String, required: true, trim: true },
    customerId: { type: mongoose.Schema.Types.Mixed, default: null },
    customerCode: { type: String, trim: true, default: '' },
    customerName: { type: String, required: [true, 'Customer Name is required'], trim: true },
    customerTelephone: { type: String, trim: true, default: '' },
    customerAddress: { type: String, trim: true, default: '' },
    vehicleNumber: { type: String, trim: true, default: '' },
    insuranceCompany: { type: String, trim: true, default: '' },
    remarks: { type: String, trim: true, default: '' },
    lineItems: {
      type: [estimateLineSchema],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'At least one item is required in an Estimate',
      },
    },
    totalItems: { type: Number, default: 0 },
    subtotal: { type: Number, default: 0 },
    totalDiscount: { type: Number, default: 0 },
    grandTotal: { type: Number, default: 0 },
    // Show/print the estimate with item discounts (true) or at full selling price (false)
    withDiscount: { type: Boolean, default: true },
    status: {
      type: String,
      enum: ['Active', 'Deleted'],
      default: 'Active',
      index: true,
    },
    createdBy: { type: String, trim: true, default: 'admin' },
  },
  {
    timestamps: true,
    collection: 'estimates',
  }
);

const Estimate = mongoose.models.Estimate || mongoose.model('Estimate', estimateSchema);

export default Estimate;
