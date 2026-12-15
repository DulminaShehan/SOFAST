import mongoose from 'mongoose';

/**
 * Customer Route / Customer Category master list (Customer Details form).
 * One collection for both lists, told apart by `type`.
 */
export const CUSTOMER_LOOKUP_TYPES = ['route', 'category'];

const customerLookupSchema = new mongoose.Schema(
  {
    type: { type: String, enum: CUSTOMER_LOOKUP_TYPES, required: true, index: true },
    name: { type: String, trim: true, required: [true, 'Name is required'] },
    nameKey: { type: String, required: true }, // lower-case name, for duplicate checks
    description: { type: String, trim: true, default: '' },
    // Category only: customers in this category can be selected in Warranty Claim
    warrantyEligible: { type: Boolean, default: false },
    createdBy: { type: String, trim: true, default: '' },
    updatedBy: { type: String, trim: true, default: '' },
  },
  { timestamps: true, collection: 'customerlookups' }
);

customerLookupSchema.index({ type: 1, nameKey: 1 }, { unique: true });

const CustomerLookup = mongoose.model('CustomerLookup', customerLookupSchema);

export default CustomerLookup;
