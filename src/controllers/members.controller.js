import mongoose from 'mongoose';
import { Attendance, Member, Subscription, Tenant } from '../models/index.js';
import { tenantFilter } from '../middleware/auth.js';
import { ApiError } from '../utils/ApiError.js';
import { todayIn } from '../utils/dates.js';
import { escapeRegex } from '../validators/common.js';
import { withCurrentSubscription } from '../services/membership.js';
import { createSubscription } from '../services/subscriptions.js';

const SORTS = {
  newest: { joinedAt: -1 },
  oldest: { joinedAt: 1 },
  name: { name: 1 },
  endDate: { 'current.endDate': 1 },
  totalPaid: { 'totals.totalPaid': -1 },
};

/** GET /api/members — searchable, filterable list with membership status. */
export async function listMembers(req, res) {
  const { search, status, expiringInDays, feeStatus, planId, sort, page, limit } = req.valid.query;
  const tenantId = req.user.tenantId;
  const today = todayIn(req.tenant.timezone);

  const match = { tenantId, isArchived: false };
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    match.$or = [{ name: rx }, { phone: rx }, { email: rx }, { memberCode: rx }];
  }

  const post = {};
  if (status === 'active') post.membershipStatus = 'active';
  if (status === 'expired') post.membershipStatus = 'expired';
  if (status === 'none') post.membershipStatus = 'none';
  if (status === 'expiring') post.daysLeft = { $gte: 0, $lte: expiringInDays };
  if (feeStatus) post['current.feeStatus'] = feeStatus;
  if (planId) post['current.planId'] = new mongoose.Types.ObjectId(planId);

  const [result] = await Member.aggregate([
    { $match: match },
    ...withCurrentSubscription(tenantId, today),
    { $match: post },
    {
      $facet: {
        items: [{ $sort: { ...SORTS[sort], _id: 1 } }, { $skip: (page - 1) * limit }, { $limit: limit }],
        total: [{ $count: 'n' }],
      },
    },
  ]);

  const total = result.total[0]?.n || 0;
  res.json({ success: true, items: result.items, page, limit, total, pages: Math.ceil(total / limit) });
}

/** GET /api/members/:id — profile, full payment history and lifetime totals. */
export async function getMember(req, res) {
  const tenantId = req.user.tenantId;
  const memberId = new mongoose.Types.ObjectId(req.valid.params.id);
  const today = todayIn(req.tenant.timezone);

  const [member] = await Member.aggregate([
    { $match: { tenantId, _id: memberId } },
    ...withCurrentSubscription(tenantId, today),
  ]);
  if (!member) throw ApiError.notFound('Member not found');

  const since30 = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const [subscriptions, planBreakdown, visits30, lastVisit, totalVisits] = await Promise.all([
    Subscription.find({ tenantId, memberId }).sort({ startDate: -1 }).lean({ virtuals: true }),
    Subscription.aggregate([
      { $match: { tenantId, memberId, isCancelled: false } },
      {
        $group: {
          _id: '$planName',
          times: { $sum: 1 },
          billed: { $sum: '$finalAmount' },
          paid: { $sum: '$amountPaid' },
        },
      },
      { $sort: { paid: -1 } },
    ]),
    Attendance.countDocuments({ tenantId, memberId, checkInAt: { $gte: since30 } }),
    Attendance.findOne({ tenantId, memberId }).sort({ checkInAt: -1 }).lean(),
    Attendance.countDocuments({ tenantId, memberId }),
  ]);

  res.json({
    success: true,
    member,
    subscriptions: subscriptions.map((s) => ({ ...s, dueAmount: Math.max(0, s.finalAmount - s.amountPaid) })),
    planBreakdown: planBreakdown.map((p) => ({ planName: p._id, times: p.times, billed: p.billed, paid: p.paid })),
    attendance: { last30Days: visits30, total: totalVisits, lastCheckInAt: lastVisit?.checkInAt || null },
  });
}

async function nextMemberCode(tenantId) {
  const t = await Tenant.findByIdAndUpdate(tenantId, { $inc: { memberSeq: 1 } }, { new: true, projection: { memberSeq: 1 } });
  return `M-${String(t.memberSeq).padStart(4, '0')}`;
}

/** POST /api/members — optionally sells the first plan in the same step. */
export async function createMember(req, res) {
  const { subscription, ...data } = req.valid.body;
  const tenantId = req.user.tenantId;

  if (await Member.exists({ tenantId, phone: data.phone })) {
    throw ApiError.conflict('A member with this phone number already exists');
  }

  const member = await Member.create({
    ...data,
    tenantId,
    memberCode: await nextMemberCode(tenantId),
    createdBy: req.user.id,
  });

  let sub = null;
  if (subscription) {
    try {
      sub = await createSubscription({ tenant: req.tenant, userId: req.user.id, memberId: member._id, ...subscription });
    } catch (err) {
      await Member.deleteOne({ tenantId, _id: member._id });
      throw err;
    }
  }

  res.status(201).json({ success: true, member, subscription: sub });
}

/** PATCH /api/members/:id */
export async function updateMember(req, res) {
  const filter = tenantFilter(req, { _id: req.valid.params.id, isArchived: false });
  if (req.valid.body.phone) {
    const clash = await Member.exists(tenantFilter(req, { phone: req.valid.body.phone, _id: { $ne: req.valid.params.id } }));
    if (clash) throw ApiError.conflict('Another member already uses this phone number');
  }
  const member = await Member.findOneAndUpdate(filter, req.valid.body, { new: true, runValidators: true });
  if (!member) throw ApiError.notFound('Member not found');
  res.json({ success: true, member });
}

/** DELETE /api/members/:id — soft delete; payment history is kept for reports. */
export async function archiveMember(req, res) {
  const member = await Member.findOneAndUpdate(
    tenantFilter(req, { _id: req.valid.params.id }),
    { isArchived: true },
    { new: true },
  );
  if (!member) throw ApiError.notFound('Member not found');
  res.json({ success: true });
}
