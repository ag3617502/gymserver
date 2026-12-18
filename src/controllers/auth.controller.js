import bcrypt from 'bcryptjs';
import { Plan, Tenant, User } from '../models/index.js';
import { AUTH_COOKIE, cookieOptions, signToken } from '../middleware/auth.js';
import { ApiError } from '../utils/ApiError.js';
import { DEFAULT_PLANS } from '../services/defaults.js';
import { addDays } from '../utils/dates.js';

const slugify = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 40) || 'gym';

async function uniqueSlug(name) {
  const base = slugify(name);
  let slug = base;
  for (let i = 1; await Tenant.exists({ slug }); i += 1) slug = `${base}-${i}`;
  return slug;
}

function sendSession(req, res, user, tenant, status = 200) {
  res.cookie(AUTH_COOKIE, signToken(user), cookieOptions(req));
  res.status(status).json({ success: true, user: user.toJSON ? user.toJSON() : user, tenant });
}

/** POST /api/auth/register — a new gym signs up; its first user becomes the owner. */
export async function registerGym(req, res) {
  const { gymName, ownerName, email, phone, password, city, timezone } = req.valid.body;

  const existing = await User.exists({ email }).setOptions({ skipTenantCheck: true });
  if (existing) throw ApiError.conflict('An account with this email already exists');

  const tenant = await Tenant.create({
    name: gymName,
    slug: await uniqueSlug(gymName),
    email,
    phone,
    city,
    timezone,
    trialEndsAt: addDays(new Date(), 14),
  });

  try {
    const owner = await User.create({ tenantId: tenant._id, name: ownerName, email, phone, password, role: 'owner' });
    await Plan.insertMany(DEFAULT_PLANS.map((p) => ({ ...p, tenantId: tenant._id })));
    sendSession(req, res, owner, tenant, 201);
  } catch (err) {
    // Roll back the half-created tenant (works without replica-set transactions).
    await Promise.all([
      Tenant.deleteOne({ _id: tenant._id }),
      User.deleteMany({ tenantId: tenant._id }),
      Plan.deleteMany({ tenantId: tenant._id }),
    ]);
    throw err;
  }
}

/** POST /api/auth/login */
export async function login(req, res) {
  const { email, password } = req.valid.body;
  const user = await User.findOne({ email }).select('+password').setOptions({ skipTenantCheck: true });

  // Same message and a hash comparison either way, to avoid revealing which emails exist.
  const ok = user ? await user.comparePassword(password) : await fakeCompare();
  if (!user || !ok) throw ApiError.unauthorized('Invalid email or password');
  if (!user.isActive) throw ApiError.forbidden('Your account has been deactivated');

  const tenant = await Tenant.findById(user.tenantId).lean();
  if (!tenant || tenant.status !== 'active') throw ApiError.forbidden('This gym account is suspended');

  await User.updateOne({ _id: user._id, tenantId: user.tenantId }, { lastLoginAt: new Date() });
  sendSession(req, res, user, tenant);
}

const DUMMY_HASH = bcrypt.hashSync('timing-safe-dummy-password', 12);
async function fakeCompare() {
  await bcrypt.compare('x', DUMMY_HASH);
  return false;
}

/** POST /api/auth/logout */
export function logout(req, res) {
  res.clearCookie(AUTH_COOKIE, { ...cookieOptions(req), maxAge: undefined });
  res.json({ success: true });
}

/** GET /api/auth/me */
export async function me(req, res) {
  const user = await User.findOne({ _id: req.user.id, tenantId: req.user.tenantId });
  res.json({ success: true, user, tenant: req.tenant });
}

/** POST /api/auth/change-password — also logs out every other session. */
export async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.valid.body;
  const user = await User.findOne({ _id: req.user.id, tenantId: req.user.tenantId }).select('+password');
  if (!(await user.comparePassword(currentPassword))) throw ApiError.badRequest('Current password is incorrect');

  user.password = newPassword;
  user.tokenVersion += 1;
  await user.save();
  sendSession(req, res, user, req.tenant);
}
