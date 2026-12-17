import { z } from 'zod';
import { GOALS, PAYMENT_MODES, FEE_STATUS, ROLES } from '../models/index.js';
import { dateString, monthString, objectId, optionalText, pagination, password, phone } from './common.js';

const email = z.string().trim().toLowerCase().email('Enter a valid email').max(120);

/** A payment date from a date picker. Stored at 12:00 UTC so it stays on that calendar day in any timezone from UTC-11 to UTC+11. */
const paymentDate = dateString.transform((d) => new Date(`${d}T12:00:00.000Z`));

const timezone = z
  .string()
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Unknown timezone');

// ---------- auth ----------
export const registerSchema = z.object({
  gymName: z.string().trim().min(2).max(120),
  ownerName: z.string().trim().min(2).max(100),
  email,
  phone: phone.optional(),
  password,
  city: optionalText(80),
  timezone: timezone.default('Asia/Kolkata'),
});

export const loginSchema = z.object({ email, password: z.string().min(1).max(72) });

export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(72), newPassword: password });

// ---------- payments / subscriptions ----------
export const paymentSchema = z.object({
  amount: z.coerce.number().positive('Amount must be greater than 0').max(10_000_000),
  mode: z.enum(PAYMENT_MODES).default('cash'),
  paidAt: paymentDate.optional(),
  reference: optionalText(80),
  note: optionalText(200),
});

const subscriptionCore = z.object({
  planId: objectId,
  startDate: dateString.optional(),
  discount: z.coerce.number().min(0).max(10_000_000).default(0),
  payment: paymentSchema.optional(),
  notes: optionalText(500),
});

export const createSubscriptionSchema = subscriptionCore.extend({ memberId: objectId });

const amountFilters = {
  minAmount: z.coerce.number().min(0).optional(),
  maxAmount: z.coerce.number().min(0).optional(),
};
const periodFilters = { month: monthString.optional(), from: dateString.optional(), to: dateString.optional() };

export const listSubscriptionsQuery = z.object({
  ...periodFilters,
  ...amountFilters,
  ...pagination,
  planId: objectId.optional(),
  feeStatus: z.enum(FEE_STATUS).optional(),
  search: z.string().trim().max(60).optional(),
  sort: z.enum(['newest', 'amount', 'due']).default('newest'),
});

export const listPaymentsQuery = z.object({
  ...periodFilters,
  ...amountFilters,
  ...pagination,
  planId: objectId.optional(),
  mode: z.enum(PAYMENT_MODES).optional(),
  search: z.string().trim().max(60).optional(),
});

export const memberSpendQuery = z.object({
  ...periodFilters,
  ...pagination,
  planId: objectId.optional(),
  minPaid: z.coerce.number().min(0).optional(),
  maxPaid: z.coerce.number().min(0).optional(),
  search: z.string().trim().max(60).optional(),
  sort: z.enum(['paid', 'purchases', 'due']).default('paid'),
});

export const expiringQuery = z.object({
  days: z.coerce.number().int().min(0).max(60).default(5),
  expiredWithin: z.coerce.number().int().min(0).max(365).default(7),
  band: z.enum(['red', 'orange', 'yellow', 'green']).optional(),
});

export const paymentParams = z.object({ id: objectId, paymentId: objectId });

// ---------- members ----------
const memberFields = {
  name: z.string().trim().min(2, 'Name is too short').max(100),
  phone,
  email: email.optional().or(z.literal('').transform(() => undefined)),
  gender: z.enum(['male', 'female', 'other']).optional(),
  dob: dateString.optional(),
  address: optionalText(300),
  emergencyContact: z.object({ name: optionalText(100), phone: phone.optional().or(z.literal('').transform(() => undefined)) }).optional(),
  goal: z.enum(GOALS).optional(),
  healthNotes: optionalText(1000),
};

export const createMemberSchema = z.object({
  ...memberFields,
  joinedAt: paymentDate.optional(),
  subscription: subscriptionCore.optional(),
});

export const updateMemberSchema = z
  .object(memberFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const listMembersQuery = z.object({
  ...pagination,
  search: z.string().trim().max(60).optional(),
  status: z.enum(['all', 'active', 'expired', 'none', 'expiring']).default('all'),
  expiringInDays: z.coerce.number().int().min(0).max(60).default(5),
  feeStatus: z.enum(FEE_STATUS).optional(),
  planId: objectId.optional(),
  sort: z.enum(['newest', 'oldest', 'name', 'endDate', 'totalPaid']).default('newest'),
});

// ---------- plans ----------
const planFields = {
  name: z.string().trim().min(2).max(60),
  description: optionalText(300),
  durationMonths: z.coerce.number().int().min(0).max(60).default(1),
  durationDays: z.coerce.number().int().min(0).max(365).default(0),
  price: z.coerce.number().min(0).max(10_000_000),
  features: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colour must be a hex value like #c6ff00').optional(),
  isActive: z.boolean().optional(),
};
export const createPlanSchema = z.object(planFields);
export const updatePlanSchema = z
  .object(planFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

// ---------- analytics ----------
export const overviewQuery = z.object({
  months: z.coerce.number().int().min(1).max(36).default(12),
  from: dateString.optional(),
  to: dateString.optional(),
});

// ---------- attendance ----------
export const checkInSchema = z.object({ memberId: objectId });
export const attendanceQuery = z.object({ date: dateString.optional() });

// ---------- settings ----------
export const updateGymSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    phone: phone,
    address: optionalText(300),
    city: optionalText(80),
    timezone,
    currency: z.string().trim().length(3).toUpperCase(),
  })
  .partial();

export const createStaffSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email,
  phone: phone.optional(),
  password,
  role: z.enum(ROLES.filter((r) => r !== 'owner')),
});

export const updateStaffSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone: phone.optional(),
  role: z.enum(ROLES.filter((r) => r !== 'owner')).optional(),
  isActive: z.boolean().optional(),
  password: password.optional(),
});
