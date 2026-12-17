import { Attendance, Member, Plan, Subscription, Tenant, User } from '../models/index.js';
import { DEFAULT_PLANS } from '../services/defaults.js';
import { addDays, addMonths, planEndDate, todayIn, zonedMidnight } from '../utils/dates.js';

/** Deterministic PRNG so the demo looks the same on every run. */
function rng(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['Aarav', 'Vivaan', 'Aditya', 'Arjun', 'Rohan', 'Karan', 'Ishaan', 'Kabir', 'Rahul', 'Vikram', 'Ananya', 'Diya', 'Priya', 'Sneha', 'Kavya', 'Meera', 'Riya', 'Neha', 'Pooja', 'Simran', 'Aman', 'Nikhil', 'Sahil', 'Tanvi', 'Isha', 'Yash', 'Dev', 'Zara', 'Kiran', 'Manav'];
const LAST = ['Sharma', 'Verma', 'Gupta', 'Patel', 'Singh', 'Reddy', 'Iyer', 'Nair', 'Mehta', 'Kapoor', 'Joshi', 'Malhotra', 'Chopra', 'Bose', 'Das', 'Kulkarni', 'Rao', 'Shah'];
const GOALS = ['weight_loss', 'muscle_gain', 'fitness', 'strength', 'endurance'];
const MODES = ['cash', 'upi', 'upi', 'upi', 'card', 'bank_transfer'];

// Realistic gym traffic: morning and evening rush, quiet afternoons.
const HOUR_WEIGHTS = { 5: 3, 6: 9, 7: 10, 8: 7, 9: 4, 10: 3, 11: 2, 12: 2, 13: 1, 14: 1, 15: 2, 16: 3, 17: 6, 18: 10, 19: 11, 20: 8, 21: 4, 22: 1 };

function weighted(rand, weights) {
  const entries = Object.entries(weights);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [k, w] of entries) {
    r -= w;
    if (r <= 0) return k;
  }
  return entries[0][0];
}

function at(day, tz, rand) {
  const hour = Number(weighted(rand, HOUR_WEIGHTS));
  const minute = Math.floor(rand() * 60);
  return new Date(zonedMidnight(day, tz).getTime() + (hour * 60 + minute) * 60 * 1000);
}

async function seedGym({ name, ownerName, slug, email, password, city, memberCount, seed, staff = [] }) {
  const rand = rng(seed);
  const tz = 'Asia/Kolkata';
  const today = todayIn(tz);

  const tenant = await Tenant.create({ name, slug, email, city, timezone: tz, saasPlan: 'pro', memberSeq: memberCount });
  const tenantId = tenant._id;
  const owner = await User.create({ tenantId, name: ownerName, email, password, role: 'owner' });
  for (const s of staff) await User.create({ tenantId, ...s, password });

  const plans = await Plan.insertMany(DEFAULT_PLANS.map((p) => ({ ...p, tenantId })));
  const planWeights = { 0: 45, 1: 25, 2: 15, 3: 15 };
  const pickPlan = () => plans[Number(weighted(rand, planWeights))];

  const members = [];
  const subs = [];
  const used = new Set();

  for (let i = 0; i < memberCount; i += 1) {
    const forced = i < 22; // guarantee members in every expiry band for the demo
    let phone;
    do phone = `9${Math.floor(100000000 + rand() * 899999999)}`;
    while (used.has(phone));
    used.add(phone);

    const daysAgo = forced ? 40 + Math.floor(rand() * 300) : Math.floor(rand() * 420);
    const joinDay = addDays(today, -daysAgo);
    const first = FIRST[Math.floor(rand() * FIRST.length)];
    const memberId = new Member()._id;
    members.push({
      _id: memberId,
      tenantId,
      memberCode: `M-${String(i + 1).padStart(4, '0')}`,
      name: `${first} ${LAST[Math.floor(rand() * LAST.length)]}`,
      phone,
      email: `${first.toLowerCase()}${i}@example.com`,
      gender: rand() > 0.4 ? 'male' : 'female',
      goal: GOALS[Math.floor(rand() * GOALS.length)],
      joinedAt: at(joinDay, tz, rand),
      createdBy: owner._id,
    });

    const makeSub = (plan, start, isCurrent) => {
      const end = planEndDate(start, plan);
      const r = rand();
      let paidRatio = 1;
      if (isCurrent) paidRatio = r < 0.68 ? 1 : r < 0.86 ? 0.5 : 0;
      else if (r < 0.03) paidRatio = 0.5;
      const discount = rand() < 0.15 ? Math.round(plan.price * 0.1) : 0;
      const finalAmount = plan.price - discount;
      const amount = Math.round(finalAmount * paidRatio);
      subs.push({
        tenantId,
        memberId,
        planId: plan._id,
        planName: plan.name,
        durationMonths: plan.durationMonths,
        durationDays: plan.durationDays,
        price: plan.price,
        discount,
        startDate: start,
        endDate: end,
        payments: amount > 0 ? [{ amount, mode: MODES[Math.floor(rand() * MODES.length)], paidAt: at(start, tz, rand), receivedBy: owner._id }] : [],
        createdBy: owner._id,
      });
      return end;
    };

    if (forced) {
      // Monthly plans ending between 6 days ago and 7 days from now.
      const target = -6 + (i % 14);
      const monthly = plans[0];
      const lastStart = addMonths(addDays(today, target + 1), -1);
      let start = joinDay;
      while (addMonths(start, monthly.durationMonths) <= lastStart) {
        makeSub(monthly, start, false);
        start = addMonths(start, monthly.durationMonths);
      }
      makeSub(monthly, lastStart, true);
      continue;
    }

    let start = joinDay;
    for (;;) {
      const plan = pickPlan();
      const end = planEndDate(start, plan);
      const isCurrent = end >= today;
      makeSub(plan, start, isCurrent);
      if (isCurrent || rand() > 0.72) break; // 72% renew
      start = addDays(end, 1 + (rand() < 0.2 ? Math.floor(rand() * 20) : 0));
      if (start > today) break;
    }
  }

  await Member.insertMany(members);
  await Subscription.insertMany(subs);

  // Check-ins over the last 60 days for members with an active plan.
  const activeIds = new Set(subs.filter((s) => s.startDate <= today && s.endDate >= today).map((s) => String(s.memberId)));
  const visits = [];
  for (const m of members) {
    if (!activeIds.has(String(m._id))) continue;
    const regularity = 0.25 + rand() * 0.5;
    for (let d = 60; d >= 0; d -= 1) {
      if (rand() >= regularity) continue;
      const checkInAt = at(addDays(today, -d), tz, rand);
      if (checkInAt <= new Date()) visits.push({ tenantId, memberId: m._id, checkInAt, recordedBy: owner._id });
    }
  }
  await Attendance.insertMany(visits);

  return { tenant, members: members.length, subscriptions: subs.length, visits: visits.length };
}

export const DEMO_LOGINS = {
  owner: { email: 'owner@ironforge.demo', password: 'Demo@1234' },
  manager: { email: 'manager@ironforge.demo', password: 'Demo@1234' },
  staff: { email: 'desk@ironforge.demo', password: 'Demo@1234' },
  secondGymOwner: { email: 'owner@pulsefit.demo', password: 'Demo@1234' },
};

/** Wipes all collections and loads two demo gyms. */
export async function seedDemo() {
  await Promise.all(
    [Attendance, Subscription, Member, Plan, User].map((M) => M.deleteMany({}).setOptions({ skipTenantCheck: true })),
  );
  await Tenant.deleteMany({});

  const a = await seedGym({
    name: 'Iron Forge Fitness',
    ownerName: 'Arjun Rathore',
    slug: 'iron-forge',
    email: DEMO_LOGINS.owner.email,
    password: DEMO_LOGINS.owner.password,
    city: 'Mumbai',
    memberCount: 160,
    seed: 42,
    staff: [
      { name: 'Riya Manager', email: DEMO_LOGINS.manager.email, role: 'manager' },
      { name: 'Front Desk', email: DEMO_LOGINS.staff.email, role: 'staff' },
    ],
  });
  const b = await seedGym({
    name: 'Pulse Fit Studio',
    ownerName: 'Meera Kulkarni',
    slug: 'pulse-fit',
    email: DEMO_LOGINS.secondGymOwner.email,
    password: DEMO_LOGINS.secondGymOwner.password,
    city: 'Pune',
    memberCount: 45,
    seed: 7,
  });
  return [a, b];
}
