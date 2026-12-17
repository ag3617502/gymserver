import mongoose from 'mongoose';
import { tenantScope } from './plugins/tenantScope.js';

export const PAYMENT_MODES = ['cash', 'upi', 'card', 'bank_transfer', 'other'];
export const FEE_STATUS = ['paid', 'partial', 'unpaid'];

const paymentSchema = new mongoose.Schema(
  {
    amount: { type: Number, required: true, min: 1 },
    mode: { type: String, enum: PAYMENT_MODES, default: 'cash' },
    paidAt: { type: Date, required: true, default: Date.now },
    reference: { type: String, trim: true, maxlength: 80 },
    note: { type: String, trim: true, maxlength: 200 },
    receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: true },
);

/**
 * One purchase of a plan by a member. Plan details are snapshotted so that
 * later price changes never rewrite history. Payments are recorded manually
 * (cash/UPI/card at the desk); there is no gateway integration.
 */
const subscriptionSchema = new mongoose.Schema(
  {
    memberId: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
    planId: { type: mongoose.Schema.Types.ObjectId, ref: 'Plan', required: true },
    planName: { type: String, required: true },
    durationMonths: { type: Number, default: 0 },
    durationDays: { type: Number, default: 0 },
    price: { type: Number, required: true, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    finalAmount: { type: Number, required: true, min: 0 },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    payments: { type: [paymentSchema], default: [] },
    amountPaid: { type: Number, default: 0, min: 0 },
    feeStatus: { type: String, enum: FEE_STATUS, default: 'unpaid' },
    isCancelled: { type: Boolean, default: false },
    notes: { type: String, trim: true, maxlength: 500 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

subscriptionSchema.plugin(tenantScope);
subscriptionSchema.index({ tenantId: 1, memberId: 1, endDate: -1 });
subscriptionSchema.index({ tenantId: 1, endDate: 1 });
subscriptionSchema.index({ tenantId: 1, startDate: -1 });
subscriptionSchema.index({ tenantId: 1, 'payments.paidAt': -1 });

subscriptionSchema.pre('validate', function computeTotals() {
  this.finalAmount = Math.max(0, (this.price || 0) - (this.discount || 0));
  this.amountPaid = this.payments.reduce((sum, p) => sum + p.amount, 0);
  if (this.amountPaid > this.finalAmount) {
    this.invalidate('payments', 'Total paid cannot exceed the subscription amount');
  }
  if (this.endDate < this.startDate) {
    this.invalidate('endDate', 'End date cannot be before start date');
  }
  if (this.amountPaid >= this.finalAmount) this.feeStatus = 'paid';
  else if (this.amountPaid > 0) this.feeStatus = 'partial';
  else this.feeStatus = 'unpaid';
});

subscriptionSchema.virtual('dueAmount').get(function dueAmount() {
  return Math.max(0, this.finalAmount - this.amountPaid);
});

subscriptionSchema.set('toJSON', { virtuals: true });

export const Subscription = mongoose.model('Subscription', subscriptionSchema);
