import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { tenantScope } from './plugins/tenantScope.js';

export const ROLES = ['owner', 'manager', 'staff'];

/** Staff accounts that log in to a gym's dashboard. */
const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    // Unique across the platform so login needs only email + password.
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true },
    password: { type: String, required: true, minlength: 8, select: false },
    role: { type: String, enum: ROLES, default: 'staff' },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date },
    // Incremented to invalidate all issued tokens (password change, deactivation).
    tokenVersion: { type: Number, default: 0 },
  },
  { timestamps: true },
);

userSchema.plugin(tenantScope);

userSchema.pre('save', async function hashPassword() {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, 12);
});

userSchema.methods.comparePassword = function comparePassword(candidate) {
  return bcrypt.compare(candidate, this.password);
};

userSchema.set('toJSON', {
  transform: (_doc, ret) => {
    delete ret.password;
    delete ret.tokenVersion;
    delete ret.__v;
    return ret;
  },
});

export const User = mongoose.model('User', userSchema);
