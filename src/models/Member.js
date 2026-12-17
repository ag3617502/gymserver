import mongoose from 'mongoose';
import { tenantScope } from './plugins/tenantScope.js';

export const GOALS = ['weight_loss', 'muscle_gain', 'fitness', 'strength', 'endurance', 'other'];

/** A gym client. */
const memberSchema = new mongoose.Schema(
  {
    memberCode: { type: String, required: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    phone: { type: String, required: true, trim: true, maxlength: 20 },
    email: { type: String, lowercase: true, trim: true, maxlength: 120 },
    gender: { type: String, enum: ['male', 'female', 'other'] },
    dob: { type: Date },
    address: { type: String, trim: true, maxlength: 300 },
    emergencyContact: {
      name: { type: String, trim: true, maxlength: 100 },
      phone: { type: String, trim: true, maxlength: 20 },
    },
    goal: { type: String, enum: GOALS, default: 'fitness' },
    healthNotes: { type: String, trim: true, maxlength: 1000 },
    // Full timestamp (not just a date) so we can analyse what hour/day people join.
    joinedAt: { type: Date, required: true, default: Date.now },
    isArchived: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

memberSchema.plugin(tenantScope);
memberSchema.index({ tenantId: 1, phone: 1 }, { unique: true });
memberSchema.index({ tenantId: 1, memberCode: 1 }, { unique: true });
memberSchema.index({ tenantId: 1, joinedAt: -1 });

export const Member = mongoose.model('Member', memberSchema);
