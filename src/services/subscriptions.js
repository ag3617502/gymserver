import { Member, Plan, Subscription } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { addDays, planEndDate, toCalendarDate, todayIn } from '../utils/dates.js';

/**
 * Sells a plan to a member. If no start date is given and the member still has
 * an active subscription, the new one starts the day after it ends (renewal).
 */
export async function createSubscription({ tenant, userId, memberId, planId, startDate, discount = 0, payment, notes }) {
  const tenantId = tenant._id;
  const [member, plan] = await Promise.all([
    Member.findOne({ _id: memberId, tenantId, isArchived: false }).lean(),
    Plan.findOne({ _id: planId, tenantId }).lean(),
  ]);
  if (!member) throw ApiError.notFound('Member not found');
  if (!plan) throw ApiError.notFound('Plan not found');
  if (!plan.isActive) throw ApiError.badRequest('This plan is no longer offered');
  if (discount > plan.price) throw ApiError.badRequest('Discount cannot exceed the plan price');

  let start;
  if (startDate) {
    start = toCalendarDate(startDate);
  } else {
    const today = todayIn(tenant.timezone);
    const latest = await Subscription.findOne({ tenantId, memberId, isCancelled: false })
      .sort({ endDate: -1 })
      .select('endDate')
      .lean();
    start = latest && latest.endDate >= today ? addDays(latest.endDate, 1) : today;
  }

  const sub = new Subscription({
    tenantId,
    memberId,
    planId,
    planName: plan.name,
    durationMonths: plan.durationMonths,
    durationDays: plan.durationDays,
    price: plan.price,
    discount,
    startDate: start,
    endDate: planEndDate(start, plan),
    notes,
    createdBy: userId,
    payments: payment?.amount ? [{ ...payment, paidAt: payment.paidAt || new Date(), receivedBy: userId }] : [],
  });
  await sub.save();
  return sub;
}
