import mongoose from 'mongoose';
import { Attendance, Member, Subscription } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { addDays, toCalendarDate, todayIn, zonedMidnight } from '../utils/dates.js';

/** POST /api/attendance — check a member in. Blocks expired memberships. */
export async function checkIn(req, res) {
  const tenantId = req.user.tenantId;
  const { memberId } = req.valid.body;
  const today = todayIn(req.tenant.timezone);

  const member = await Member.findOne({ tenantId, _id: memberId, isArchived: false }).lean();
  if (!member) throw ApiError.notFound('Member not found');

  const active = await Subscription.exists({ tenantId, memberId, isCancelled: false, startDate: { $lte: today }, endDate: { $gte: today } });
  if (!active) throw ApiError.badRequest(`${member.name} has no active membership. Renew the plan first.`);

  // Avoid accidental double check-ins within 30 minutes.
  const recent = await Attendance.exists({ tenantId, memberId, checkInAt: { $gte: new Date(Date.now() - 30 * 60 * 1000) } });
  if (recent) throw ApiError.conflict(`${member.name} is already checked in`);

  const record = await Attendance.create({ tenantId, memberId, recordedBy: req.user.id });
  res.status(201).json({ success: true, attendance: record, member: { _id: member._id, name: member.name, memberCode: member.memberCode } });
}

/** GET /api/attendance?date=YYYY-MM-DD — check-ins for one day. */
export async function listForDay(req, res) {
  const tenantId = req.user.tenantId;
  const tz = req.tenant.timezone;
  const day = req.valid.query.date ? toCalendarDate(req.valid.query.date) : todayIn(tz);
  const items = await Attendance.aggregate([
    { $match: { tenantId, checkInAt: { $gte: zonedMidnight(day, tz), $lt: zonedMidnight(addDays(day, 1), tz) } } },
    { $sort: { checkInAt: -1 } },
    { $lookup: { from: 'members', localField: 'memberId', foreignField: '_id', as: 'member', pipeline: [{ $project: { name: 1, phone: 1, memberCode: 1 } }] } },
    { $set: { member: { $first: '$member' } } },
    { $limit: 500 },
  ]);
  res.json({ success: true, date: day, items, count: items.length });
}

/** DELETE /api/attendance/:id */
export async function removeCheckIn(req, res) {
  const r = await Attendance.deleteOne({ tenantId: req.user.tenantId, _id: new mongoose.Types.ObjectId(req.valid.params.id) });
  if (!r.deletedCount) throw ApiError.notFound('Check-in not found');
  res.json({ success: true });
}
