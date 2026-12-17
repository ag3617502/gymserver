import mongoose from 'mongoose';
import { Member, Subscription } from '../models/index.js';
import { tenantFilter } from '../middleware/auth.js';
import { ApiError } from '../utils/ApiError.js';
import { addDays, monthRange, toCalendarDate, todayIn, zonedMidnight } from '../utils/dates.js';
import { escapeRegex } from '../validators/common.js';
import { withCurrentSubscription } from '../services/membership.js';
import { createSubscription } from '../services/subscriptions.js';

const oid = (v) => new mongoose.Types.ObjectId(v);

/**
 * Builds a date range filter from ?month=YYYY-MM or ?from&to.
 * Pass `tz` when filtering timestamps (payments) so boundaries are the gym's local midnight;
 * omit it for calendar-date fields (startDate).
 */
function dateRange({ month, from, to }, tz) {
  const edge = (d) => (tz ? zonedMidnight(d, tz) : d);
  if (month) {
    const [start, end] = monthRange(month);
    return { $gte: edge(start), $lt: edge(end) };
  }
  const range = {};
  if (from) range.$gte = edge(toCalendarDate(from));
  if (to) range.$lt = edge(addDays(toCalendarDate(to), 1));
  return Object.keys(range).length ? range : null;
}

/** Stages that join the member (name/phone/code) onto each row, with optional search. */
function memberJoin(search) {
  const stages = [
    { $lookup: { from: 'members', localField: 'memberId', foreignField: '_id', as: 'member', pipeline: [{ $project: { name: 1, phone: 1, memberCode: 1 } }] } },
    { $set: { member: { $first: '$member' } } },
  ];
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    stages.push({ $match: { $or: [{ 'member.name': rx }, { 'member.phone': rx }, { 'member.memberCode': rx }] } });
  }
  return stages;
}

/** POST /api/subscriptions — sell / renew a plan. */
export async function create(req, res) {
  const sub = await createSubscription({ tenant: req.tenant, userId: req.user.id, ...req.valid.body });
  res.status(201).json({ success: true, subscription: sub });
}

/** POST /api/subscriptions/:id/payments — record a (partial) fee payment. */
export async function addPayment(req, res) {
  const sub = await Subscription.findOne(tenantFilter(req, { _id: req.valid.params.id }));
  if (!sub) throw ApiError.notFound('Subscription not found');
  if (sub.isCancelled) throw ApiError.badRequest('Cannot add a payment to a cancelled subscription');

  const due = sub.finalAmount - sub.amountPaid;
  if (due <= 0) throw ApiError.badRequest('This subscription is already fully paid');
  if (req.valid.body.amount > due) throw ApiError.badRequest(`Amount exceeds the pending due of ${due}`);

  sub.payments.push({ ...req.valid.body, paidAt: req.valid.body.paidAt || new Date(), receivedBy: req.user.id });
  await sub.save();
  res.status(201).json({ success: true, subscription: sub });
}

/** DELETE /api/subscriptions/:id/payments/:paymentId — owner corrects a wrong entry. */
export async function removePayment(req, res) {
  const sub = await Subscription.findOne(tenantFilter(req, { _id: req.valid.params.id }));
  if (!sub) throw ApiError.notFound('Subscription not found');
  const payment = sub.payments.id(req.valid.params.paymentId);
  if (!payment) throw ApiError.notFound('Payment not found');
  payment.deleteOne();
  await sub.save();
  res.json({ success: true, subscription: sub });
}

/** POST /api/subscriptions/:id/cancel — only allowed while nothing has been paid. */
export async function cancel(req, res) {
  const sub = await Subscription.findOne(tenantFilter(req, { _id: req.valid.params.id }));
  if (!sub) throw ApiError.notFound('Subscription not found');
  if (sub.amountPaid > 0) throw ApiError.badRequest('Remove the recorded payments before cancelling');
  sub.isCancelled = true;
  await sub.save();
  res.json({ success: true, subscription: sub });
}

/** GET /api/subscriptions — every plan purchase, filterable by month/plan/amount/fee status. */
export async function list(req, res) {
  const { month, from, to, planId, feeStatus, minAmount, maxAmount, search, sort, page, limit } = req.valid.query;
  const match = { tenantId: req.user.tenantId, isCancelled: false };
  const range = dateRange({ month, from, to });
  if (range) match.startDate = range;
  if (planId) match.planId = oid(planId);
  if (feeStatus) match.feeStatus = feeStatus;
  if (minAmount != null || maxAmount != null) {
    match.finalAmount = {};
    if (minAmount != null) match.finalAmount.$gte = minAmount;
    if (maxAmount != null) match.finalAmount.$lte = maxAmount;
  }

  const sortStage = { newest: { startDate: -1 }, amount: { finalAmount: -1 }, due: { due: -1 } }[sort];
  const [result] = await Subscription.aggregate([
    { $match: match },
    { $set: { due: { $subtract: ['$finalAmount', '$amountPaid'] } } },
    ...memberJoin(search),
    {
      $facet: {
        items: [{ $sort: { ...sortStage, _id: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit }, { $project: { payments: 0 } }],
        summary: [
          { $group: { _id: null, count: { $sum: 1 }, billed: { $sum: '$finalAmount' }, paid: { $sum: '$amountPaid' }, due: { $sum: '$due' } } },
        ],
      },
    },
  ]);
  const summary = result.summary[0] || { count: 0, billed: 0, paid: 0, due: 0 };
  delete summary._id;
  res.json({ success: true, items: result.items, summary, page, limit, total: summary.count, pages: Math.ceil(summary.count / limit) });
}

/** GET /api/subscriptions/payments — individual payment transactions (cash book). */
export async function listPayments(req, res) {
  const { month, from, to, planId, mode, minAmount, maxAmount, search, page, limit } = req.valid.query;
  const base = { tenantId: req.user.tenantId, isCancelled: false };
  if (planId) base.planId = oid(planId);

  const pm = {};
  const range = dateRange({ month, from, to }, req.tenant.timezone);
  if (range) pm['payments.paidAt'] = range;
  if (mode) pm['payments.mode'] = mode;
  if (minAmount != null || maxAmount != null) {
    pm['payments.amount'] = {};
    if (minAmount != null) pm['payments.amount'].$gte = minAmount;
    if (maxAmount != null) pm['payments.amount'].$lte = maxAmount;
  }

  const [result] = await Subscription.aggregate([
    { $match: base },
    { $unwind: '$payments' },
    { $match: pm },
    ...memberJoin(search),
    {
      $project: {
        _id: '$payments._id',
        subscriptionId: '$_id',
        member: 1,
        planName: 1,
        amount: '$payments.amount',
        mode: '$payments.mode',
        paidAt: '$payments.paidAt',
        reference: '$payments.reference',
        note: '$payments.note',
      },
    },
    {
      $facet: {
        items: [{ $sort: { paidAt: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit }],
        summary: [{ $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$amount' }, avg: { $avg: '$amount' } } }],
      },
    },
  ]);
  const summary = result.summary[0] || { count: 0, total: 0, avg: 0 };
  delete summary._id;
  res.json({ success: true, items: result.items, summary, page, limit, total: summary.count, pages: Math.ceil(summary.count / limit) });
}

/**
 * GET /api/subscriptions/member-spend — per-member lifetime value:
 * how many times each plan was taken and how much was paid in total.
 */
export async function memberSpend(req, res) {
  const { month, from, to, planId, minPaid, maxPaid, search, sort, page, limit } = req.valid.query;
  const match = { tenantId: req.user.tenantId, isCancelled: false };
  const range = dateRange({ month, from, to });
  if (range) match.startDate = range;

  const having = {};
  if (planId) having.planIds = oid(planId);
  if (minPaid != null || maxPaid != null) {
    having.totalPaid = {};
    if (minPaid != null) having.totalPaid.$gte = minPaid;
    if (maxPaid != null) having.totalPaid.$lte = maxPaid;
  }

  const [result] = await Subscription.aggregate([
    { $match: match },
    { $group: { _id: { m: '$memberId', p: '$planName' }, planId: { $first: '$planId' }, times: { $sum: 1 }, paid: { $sum: '$amountPaid' }, billed: { $sum: '$finalAmount' }, months: { $sum: '$durationMonths' } } },
    {
      $group: {
        _id: '$_id.m',
        plans: { $push: { planName: '$_id.p', times: '$times', paid: '$paid' } },
        planIds: { $addToSet: '$planId' },
        purchases: { $sum: '$times' },
        totalPaid: { $sum: '$paid' },
        totalBilled: { $sum: '$billed' },
        totalMonths: { $sum: '$months' },
      },
    },
    { $match: having },
    { $set: { memberId: '$_id', totalDue: { $subtract: ['$totalBilled', '$totalPaid'] } } },
    ...memberJoin(search),
    { $project: { planIds: 0 } },
    {
      $facet: {
        items: [
          { $sort: { ...({ paid: { totalPaid: -1 }, purchases: { purchases: -1 }, due: { totalDue: -1 } }[sort]), _id: 1 } },
          { $skip: (page - 1) * limit },
          { $limit: limit },
        ],
        summary: [{ $group: { _id: null, members: { $sum: 1 }, totalPaid: { $sum: '$totalPaid' }, totalDue: { $sum: '$totalDue' } } }],
      },
    },
  ]);
  const summary = result.summary[0] || { members: 0, totalPaid: 0, totalDue: 0 };
  delete summary._id;
  res.json({ success: true, items: result.items, summary, page, limit, total: summary.members, pages: Math.ceil(summary.members / limit) });
}

/**
 * GET /api/subscriptions/expiring — fee notification centre.
 * Members whose latest subscription ends within `days`, plus those expired
 * within the last `expiredWithin` days who have not renewed.
 * Bands: red (expired / today), orange (1–2 days), yellow (3–5 days).
 */
export async function expiring(req, res) {
  const { days, expiredWithin, band } = req.valid.query;
  const tenantId = req.user.tenantId;
  const today = todayIn(req.tenant.timezone);

  const items = await Member.aggregate([
    { $match: { tenantId, isArchived: false } },
    ...withCurrentSubscription(tenantId, today),
    { $match: { daysLeft: { $gte: -expiredWithin, $lte: days }, ...(band && { band }) } },
    { $project: { name: 1, phone: 1, memberCode: 1, current: 1, daysLeft: 1, band: 1, membershipStatus: 1 } },
    { $sort: { daysLeft: 1, name: 1 } },
    { $limit: 500 },
  ]);

  const counts = { red: 0, orange: 0, yellow: 0, green: 0 };
  for (const m of items) counts[m.band] += 1;
  res.json({ success: true, items, counts, today });
}
