import mongoose from 'mongoose';

const adjustmentTypeSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Adjustment type name is required'],
      trim: true,
      unique: true,
    },
    direction: {
      type: String,
      enum: ['add', 'deduct'],
      default: 'add',
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
    collection: 'adjustment_types',
  }
);

const AdjustmentType =
  mongoose.models.AdjustmentType || mongoose.model('AdjustmentType', adjustmentTypeSchema);

export default AdjustmentType;
