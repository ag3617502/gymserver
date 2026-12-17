import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler as h } from '../utils/ApiError.js';
import { idParam } from '../validators/common.js';
import * as S from '../validators/schemas.js';
import * as auth from '../controllers/auth.controller.js';
import * as members from '../controllers/members.controller.js';
import * as subs from '../controllers/subscriptions.controller.js';
import * as plans from '../controllers/plans.controller.js';
import * as analytics from '../controllers/analytics.controller.js';
import * as attendance from '../controllers/attendance.controller.js';
import * as settings from '../controllers/settings.controller.js';

const router = Router();

const OWNER = requireRole('owner');
const MANAGEMENT = requireRole('owner', 'manager');

// Brute-force protection on credentials endpoints.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Too many attempts, please try again in 15 minutes' },
});

// ---------- auth ----------
router.post('/auth/register', authLimiter, validate({ body: S.registerSchema }), h(auth.registerGym));
router.post('/auth/login', authLimiter, validate({ body: S.loginSchema }), h(auth.login));
router.post('/auth/logout', auth.logout);

// Everything below requires a valid session.
router.use(requireAuth);

router.get('/auth/me', h(auth.me));
router.post('/auth/change-password', authLimiter, validate({ body: S.changePasswordSchema }), h(auth.changePassword));

// ---------- members ----------
router.get('/members', validate({ query: S.listMembersQuery }), h(members.listMembers));
router.post('/members', validate({ body: S.createMemberSchema }), h(members.createMember));
router.get('/members/:id', validate({ params: idParam }), h(members.getMember));
router.patch('/members/:id', validate({ params: idParam, body: S.updateMemberSchema }), h(members.updateMember));
router.delete('/members/:id', MANAGEMENT, validate({ params: idParam }), h(members.archiveMember));

// ---------- subscriptions & fees ----------
router.get('/subscriptions/expiring', validate({ query: S.expiringQuery }), h(subs.expiring));
router.get('/subscriptions/payments', MANAGEMENT, validate({ query: S.listPaymentsQuery }), h(subs.listPayments));
router.get('/subscriptions/member-spend', MANAGEMENT, validate({ query: S.memberSpendQuery }), h(subs.memberSpend));
router.get('/subscriptions', MANAGEMENT, validate({ query: S.listSubscriptionsQuery }), h(subs.list));
router.post('/subscriptions', validate({ body: S.createSubscriptionSchema }), h(subs.create));
router.post('/subscriptions/:id/payments', validate({ params: idParam, body: S.paymentSchema }), h(subs.addPayment));
router.delete('/subscriptions/:id/payments/:paymentId', OWNER, validate({ params: S.paymentParams }), h(subs.removePayment));
router.post('/subscriptions/:id/cancel', OWNER, validate({ params: idParam }), h(subs.cancel));

// ---------- plans ----------
router.get('/plans', h(plans.listPlans));
router.post('/plans', MANAGEMENT, validate({ body: S.createPlanSchema }), h(plans.createPlan));
router.patch('/plans/:id', MANAGEMENT, validate({ params: idParam, body: S.updatePlanSchema }), h(plans.updatePlan));
router.delete('/plans/:id', OWNER, validate({ params: idParam }), h(plans.deletePlan));

// ---------- analytics ----------
router.get('/analytics/dashboard', h(analytics.dashboard));
router.get('/analytics/overview', MANAGEMENT, validate({ query: S.overviewQuery }), h(analytics.overview));

// ---------- attendance ----------
router.get('/attendance', validate({ query: S.attendanceQuery }), h(attendance.listForDay));
router.post('/attendance', validate({ body: S.checkInSchema }), h(attendance.checkIn));
router.delete('/attendance/:id', MANAGEMENT, validate({ params: idParam }), h(attendance.removeCheckIn));

// ---------- settings (owner only) ----------
router.patch('/settings/gym', OWNER, validate({ body: S.updateGymSchema }), h(settings.updateGym));
router.get('/settings/staff', OWNER, h(settings.listStaff));
router.post('/settings/staff', OWNER, validate({ body: S.createStaffSchema }), h(settings.createStaff));
router.patch('/settings/staff/:id', OWNER, validate({ params: idParam, body: S.updateStaffSchema }), h(settings.updateStaff));

export default router;
