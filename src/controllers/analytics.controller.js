import { Attendance, Member, Subscription } from '../models/index.js';
import { addDays, addMonths, monthRange, toCalendarDate, todayIn, zonedMidnight } from '../utils/dates.js';
import { withCurrentSubscription } from '../services/membership.js';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const fillHours = (rows) => {
  const map = new Map(rows.map((r) => [r._id, r.count]));
  return Array.from({ length: 24 }, (_, h) => ({ hour: h, label: `${String(h).padStart(2, '0')}:00`, count: map.get(h) || 0 }));
};
const fillWeekdays = (rows) => {
  const map = new Map(rows.map((r) => [r._id, r.count]));
  // $dayOfWeek: 1 = Sunday ... 7 = Saturday
  return WEEKDAYS.map((d, i) => ({ day: d, count: map.get(i + 1) || 0 }));
};

/** Last N calendar months as YYYY-MM, oldest first. */
function lastMonths(today, n) {
  const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  return Array.from({ length: n }, (_, i) => addMonths(first, i - n + 1).toISOString().slice(0, 7));
}

/** GET /api/analytics/dashboard — headline numbers for the owner. */
export async function dashboard(req, res) {
  const tenantId = req.user.tenantId;
  const tz = req.tenant.timezone;
  const today = todayIn(tz);
  const thisMonth = today.toISOString().slice(0, 7);
  const [mCal, mEndCal] = monthRange(thisMonth);
  // Real instants for comparing against timestamps.
  const mStart = zonedMidnight(mCal, tz);
  const mEnd = zonedMidnight(mEndCal, tz);
  const lastMonthStart = zonedMidnight(addMonths(mCal, -1), tz);
  const dayStart = zonedMidnight(today, tz);
  const dayEnd = zonedMidnight(addDays(today, 1), tz);

  const [statusAgg, revenueAgg, newJoins, checkinsToday, recentPayments] = await Promise.all([
    Member.aggregate([
      { $match: { tenantId, isArchived: false } },
      ...withCurrentSubscription(tenantId, today),
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          active: { $sum: { $cond: [{ $eq: ['$membershipStatus', 'active'] }, 1, 0] } },
          expired: { $sum: { $cond: [{ $eq: ['$membershipStatus', 'expired'] }, 1, 0] } },
          noPlan: { $sum: { $cond: [{ $eq: ['$membershipStatus', 'none'] }, 1, 0] } },
          // Fee status counts only for members with an active membership.
          paid: { $sum: { $cond: [{ $and: [{ $eq: ['$membershipStatus', 'active'] }, { $eq: ['$current.feeStatus', 'paid'] }] }, 1, 0] } },
          partial: { $sum: { $cond: [{ $and: [{ $eq: ['$membershipStatus', 'active'] }, { $eq: ['$current.feeStatus', 'partial'] }] }, 1, 0] } },
          unpaid: { $sum: { $cond: [{ $and: [{ $eq: ['$membershipStatus', 'active'] }, { $eq: ['$current.feeStatus', 'unpaid'] }] }, 1, 0] } },
          pendingDues: { $sum: { $ifNull: ['$totals.totalDue', 0] } },
          red: { $sum: { $cond: [{ $and: [{ $eq: ['$band', 'red'] }, { $gte: ['$daysLeft', -7] }] }, 1, 0] } },
          orange: { $sum: { $cond: [{ $eq: ['$band', 'orange'] }, 1, 0] } },
          yellow: { $sum: { $cond: [{ $eq: ['$band', 'yellow'] }, 1, 0] } },
        },
      },
    ]),
    Subscription.aggregate([
      { $match: { tenantId, isCancelled: false, 'payments.paidAt': { $gte: lastMonthStart, $lt: mEnd } } },
      { $unwind: '$payments' },
      { $match: { 'payments.paidAt': { $gte: lastMonthStart, $lt: mEnd } } },
      {
        $group: {
          _id: null,
          thisMonth: { $sum: { $cond: [{ $gte: ['$payments.paidAt', mStart] }, '$payments.amount', 0] } },
          lastMonth: { $sum: { $cond: [{ $lt: ['$payments.paidAt', mStart] }, '$payments.amount', 0] } },
          today: { $sum: { $cond: [{ $gte: ['$payments.paidAt', dayStart] }, '$payments.amount', 0] } },
        },
      },
    ]),
    Member.countDocuments({ tenantId, isArchived: false, joinedAt: { $gte: mStart, $lt: mEnd } }),
    Attendance.countDocuments({ tenantId, checkInAt: { $gte: dayStart, $lt: dayEnd } }),
    Subscription.aggregate([
      { $match: { tenantId, isCancelled: false } },
      { $unwind: '$payments' },
      { $sort: { 'payments.paidAt': -1 } },
      { $limit: 6 },
      { $lookup: { from: 'members', localField: 'memberId', foreignField: '_id', as: 'member', pipeline: [{ $project: { name: 1, memberCode: 1 } }] } },
      { $project: { _id: '$payments._id', member: { $first: '$member' }, planName: 1, amount: '$payments.amount', mode: '$payments.mode', paidAt: '$payments.paidAt' } },
    ]),
  ]);

  const s = statusAgg[0] || {};
  const r = revenueAgg[0] || {};
  res.json({
    success: true,
    members: { total: s.total || 0, active: s.active || 0, expired: s.expired || 0, noPlan: s.noPlan || 0, newThisMonth: newJoins },
    fees: { paid: s.paid || 0, partial: s.partial || 0, unpaid: s.unpaid || 0, pendingDues: s.pendingDues || 0 },
    alerts: { red: s.red || 0, orange: s.orange || 0, yellow: s.yellow || 0 },
    revenue: { today: r.today || 0, thisMonth: r.thisMonth || 0, lastMonth: r.lastMonth || 0 },
    checkinsToday,
    recentPayments,
  });
}

/**
 * GET /api/analytics/overview?months=12 (or ?from&to)
 * Revenue trend, best-paying plans, joining & check-in patterns.
 */
export async function overview(req, res) {
  const tenantId = req.user.tenantId;
  const tz = req.tenant.timezone;
  const today = todayIn(tz);
  const { months, from, to } = req.valid.query;

  const monthKeys = lastMonths(today, months);
  const startCal = from ? toCalendarDate(from) : monthRange(monthKeys[0])[0];
  const endCal = to ? addDays(toCalendarDate(to), 1) : addDays(today, 1);
  // Calendar bounds for startDate (stored as calendar dates), zoned bounds for timestamps.
  const start = zonedMidnight(startCal, tz);
  const end = zonedMidnight(endCal, tz);

  const paymentsInRange = [
    { $match: { tenantId, isCancelled: false, 'payments.paidAt': { $gte: start, $lt: end } } },
    { $unwind: '$payments' },
    { $match: { 'payments.paidAt': { $gte: start, $lt: end } } },
  ];

  const [byMonth, byPlan, byMode, joinHour, joinWeekday, joinMonth, checkHour, checkWeekday, renewal, goals] = await Promise.all([
    Subscription.aggregate([
      ...paymentsInRange,
      { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$payments.paidAt', timezone: tz } }, revenue: { $sum: '$payments.amount' }, payments: { $sum: 1 } } },
    ]),
    // Best-paying schemes: subscriptions sold in range, ranked by money collected.
    Subscription.aggregate([
      { $match: { tenantId, isCancelled: false, startDate: { $gte: startCal, $lt: endCal } } },
      {
        $group: {
          _id: '$planName',
          sold: { $sum: 1 },
          members: { $addToSet: '$memberId' },
          billed: { $sum: '$finalAmount' },
          collected: { $sum: '$amountPaid' },
          avgTicket: { $avg: '$finalAmount' },
          months: { $first: '$durationMonths' },
        },
      },
      { $set: { members: { $size: '$members' }, perMonth: { $cond: [{ $gt: ['$months', 0] }, { $divide: ['$avgTicket', '$months'] }, null] } } },
      { $sort: { collected: -1 } },
    ]),
    Subscription.aggregate([...paymentsInRange, { $group: { _id: '$payments.mode', amount: { $sum: '$payments.amount' }, count: { $sum: 1 } } }, { $sort: { amount: -1 } }]),
    Member.aggregate([
      { $match: { tenantId, isArchived: false, joinedAt: { $gte: start, $lt: end } } },
      { $group: { _id: { $hour: { date: '$joinedAt', timezone: tz } }, count: { $sum: 1 } } },
    ]),
    Member.aggregate([
      { $match: { tenantId, isArchived: false, joinedAt: { $gte: start, $lt: end } } },
      { $group: { _id: { $dayOfWeek: { date: '$joinedAt', timezone: tz } }, count: { $sum: 1 } } },
    ]),
    Member.aggregate([
      { $match: { tenantId, isArchived: false, joinedAt: { $gte: start, $lt: end } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$joinedAt', timezone: tz } }, count: { $sum: 1 } } },
    ]),
    Attendance.aggregate([
      { $match: { tenantId, checkInAt: { $gte: start, $lt: end } } },
      { $group: { _id: { $hour: { date: '$checkInAt', timezone: tz } }, count: { $sum: 1 } } },
    ]),
    Attendance.aggregate([
      { $match: { tenantId, checkInAt: { $gte: start, $lt: end } } },
      { $group: { _id: { $dayOfWeek: { date: '$checkInAt', timezone: tz } }, count: { $sum: 1 } } },
    ]),
    // Renewal rate: share of members who bought more than one subscription.
    // $facet avoids a MongoDB 6.0.1 SBE bug on back-to-back $group stages referencing an accumulator.
    Subscription.aggregate([
      { $match: { tenantId, isCancelled: false } },
      { $group: { _id: '$memberId', n: { $sum: 1 } } },
      { $facet: { members: [{ $count: 'count' }], renewed: [{ $match: { n: { $gt: 1 } } }, { $count: 'count' }] } },
      {
        $project: {
          members: { $ifNull: [{ $first: '$members.count' }, 0] },
          renewed: { $ifNull: [{ $first: '$renewed.count' }, 0] },
        },
      },
    ]),
    Member.aggregate([{ $match: { tenantId, isArchived: false } }, { $group: { _id: '$goal', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
  ]);

  // Month axis: use requested range keys when no custom dates are given.
  const keys = from || to ? [...new Set([...byMonth.map((m) => m._id), ...joinMonth.map((m) => m._id)])].sort() : monthKeys;
  const revMap = new Map(byMonth.map((m) => [m._id, m]));
  const joinMap = new Map(joinMonth.map((m) => [m._id, m.count]));
  const monthly = keys.map((k) => ({ month: k, revenue: revMap.get(k)?.revenue || 0, payments: revMap.get(k)?.payments || 0, joins: joinMap.get(k) || 0 }));

  const joinsByHour = fillHours(joinHour);
  const checkinsByHour = fillHours(checkHour);
  const peak = (arr) => arr.reduce((a, b) => (b.count > a.count ? b : a), arr[0]);
  const activeHours = (arr) => arr.filter((h) => h.hour >= 5 && h.hour <= 22);
  const low = (arr) => activeHours(arr).reduce((a, b) => (b.count < a.count ? b : a), activeHours(arr)[0]);

  const rn = renewal[0] || { members: 0, renewed: 0 };
  const totalRevenue = monthly.reduce((s, m) => s + m.revenue, 0);

  res.json({
    success: true,
    range: { from: startCal, to: addDays(endCal, -1) },
    totals: { revenue: totalRevenue, joins: monthly.reduce((s, m) => s + m.joins, 0), avgMonthlyRevenue: keys.length ? Math.round(totalRevenue / keys.length) : 0 },
    monthly,
    plans: byPlan.map((p) => ({ planName: p._id, sold: p.sold, members: p.members, billed: p.billed, collected: p.collected, avgTicket: Math.round(p.avgTicket), perMonth: p.perMonth ? Math.round(p.perMonth) : null })),
    paymentModes: byMode.map((m) => ({ mode: m._id, amount: m.amount, count: m.count })),
    joins: { byHour: joinsByHour, byWeekday: fillWeekdays(joinWeekday), peakHour: peak(joinsByHour), lowHour: low(joinsByHour) },
    checkins: { byHour: checkinsByHour, byWeekday: fillWeekdays(checkWeekday), peakHour: peak(checkinsByHour), lowHour: low(checkinsByHour) },
    retention: { members: rn.members, renewed: rn.renewed, rate: rn.members ? Math.round((rn.renewed / rn.members) * 100) : 0 },
    goals: goals.map((g) => ({ goal: g._id || 'other', count: g.count })),
  });
}
