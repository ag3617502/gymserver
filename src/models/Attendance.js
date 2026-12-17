import mongoose from 'mongoose';
import { tenantScope } from './plugins/tenantScope.js';

/** A member check-in at the gym. Powers the peak-hours analytics. */
const attendanceSchema = new mongoose.Schema(
  {
    memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
    checkInAt: { type: Date, required: true, default: Date.now },
    method: { type: String, enum: ['manual', 'qr'], default: 'manual' },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: false },
);

attendanceSchema.plugin(tenantScope);
attendanceSchema.index({ tenantId: 1, checkInAt: -1 });
attendanceSchema.index({ tenantId: 1, memberId: 1, checkInAt: -1 });

export const Attendance = mongoose.model('Attendance', attendanceSchema);
