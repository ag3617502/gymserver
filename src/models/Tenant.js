import mongoose from 'mongoose';

/** A tenant is one gym business using the platform. */
const tenantSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    phone: { type: String, trim: true },
    address: { type: String, trim: true, maxlength: 300 },
    city: { type: String, trim: true, maxlength: 80 },
    timezone: { type: String, default: 'Asia/Kolkata' },
    currency: { type: String, default: 'INR', uppercase: true, maxlength: 3 },
    status: { type: String, enum: ['active', 'suspended'], default: 'active' },
    saasPlan: { type: String, enum: ['trial', 'basic', 'pro', 'enterprise'], default: 'trial' },
    trialEndsAt: { type: Date },
    // Running counter used to generate member codes (M-0001, M-0002, ...).
    memberSeq: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export const Tenant = mongoose.model('Tenant', tenantSchema);
