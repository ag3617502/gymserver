import mongoose from 'mongoose';
import { tenantScope } from './plugins/tenantScope.js';

/** A membership package a gym sells (Monthly, Quarterly, Yearly, ...). */
const planSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    description: { type: String, trim: true, maxlength: 300 },
    durationMonths: { type: Number, min: 0, max: 60, default: 1 },
    durationDays: { type: Number, min: 0, max: 365, default: 0 },
    price: { type: Number, required: true, min: 0 },
    features: [{ type: String, trim: true, maxlength: 80 }],
    color: { type: String, default: '#c6ff00', match: /^#[0-9a-fA-F]{6}$/ },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

planSchema.plugin(tenantScope);
planSchema.index({ tenantId: 1, name: 1 }, { unique: true });

planSchema.pre('validate', function ensureDuration() {
  if ((this.durationMonths || 0) === 0 && (this.durationDays || 0) === 0) {
    this.invalidate('durationMonths', 'Plan duration must be at least 1 day');
  }
});

export const Plan = mongoose.model('Plan', planSchema);
