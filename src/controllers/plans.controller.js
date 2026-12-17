import { Plan, Subscription } from '../models/index.js';
import { tenantFilter } from '../middleware/auth.js';
import { ApiError } from '../utils/ApiError.js';
import { todayIn } from '../utils/dates.js';

/** GET /api/plans — with live subscriber counts and revenue per plan. */
export async function listPlans(req, res) {
  const tenantId = req.user.tenantId;
  const today = todayIn(req.tenant.timezone);
  const [plans, stats] = await Promise.all([
    Plan.find({ tenantId }).sort({ isActive: -1, price: 1 }).lean(),
    Subscription.aggregate([
      { $match: { tenantId, isCancelled: false } },
      {
        $group: {
          _id: '$planId',
          sold: { $sum: 1 },
          collected: { $sum: '$amountPaid' },
          active: { $sum: { $cond: [{ $and: [{ $lte: ['$startDate', today] }, { $gte: ['$endDate', today] }] }, 1, 0] } },
        },
      },
    ]),
  ]);
  const map = new Map(stats.map((s) => [String(s._id), s]));
  res.json({
    success: true,
    items: plans.map((p) => {
      const s = map.get(String(p._id));
      return { ...p, stats: { sold: s?.sold || 0, collected: s?.collected || 0, active: s?.active || 0 } };
    }),
  });
}

export async function createPlan(req, res) {
  const plan = await Plan.create({ ...req.valid.body, tenantId: req.user.tenantId });
  res.status(201).json({ success: true, plan });
}

export async function updatePlan(req, res) {
  const plan = await Plan.findOneAndUpdate(tenantFilter(req, { _id: req.valid.params.id }), req.valid.body, {
    new: true,
    runValidators: true,
  });
  if (!plan) throw ApiError.notFound('Plan not found');
  res.json({ success: true, plan });
}

/** DELETE — hard delete only if never sold; otherwise it is deactivated to keep history intact. */
export async function deletePlan(req, res) {
  const filter = tenantFilter(req, { _id: req.valid.params.id });
  const used = await Subscription.exists(tenantFilter(req, { planId: req.valid.params.id }));
  if (used) {
    const plan = await Plan.findOneAndUpdate(filter, { isActive: false }, { new: true });
    if (!plan) throw ApiError.notFound('Plan not found');
    return res.json({ success: true, deactivated: true, plan });
  }
  const r = await Plan.deleteOne(filter);
  if (!r.deletedCount) throw ApiError.notFound('Plan not found');
  res.json({ success: true, deleted: true });
}
