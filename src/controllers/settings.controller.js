import { Tenant, User } from '../models/index.js';
import { tenantFilter } from '../middleware/auth.js';
import { ApiError } from '../utils/ApiError.js';

/** PATCH /api/settings/gym — owner updates gym profile. */
export async function updateGym(req, res) {
  const tenant = await Tenant.findByIdAndUpdate(req.user.tenantId, req.valid.body, { new: true, runValidators: true });
  res.json({ success: true, tenant });
}

/** GET /api/settings/staff */
export async function listStaff(req, res) {
  const items = await User.find(tenantFilter(req)).sort({ role: 1, name: 1 });
  res.json({ success: true, items });
}

/** POST /api/settings/staff — owner adds a manager or front-desk staff account. */
export async function createStaff(req, res) {
  const exists = await User.exists({ email: req.valid.body.email }).setOptions({ skipTenantCheck: true });
  if (exists) throw ApiError.conflict('This email is already registered');
  const user = await User.create({ ...req.valid.body, tenantId: req.user.tenantId });
  res.status(201).json({ success: true, user });
}

/** PATCH /api/settings/staff/:id — change role / deactivate. Owners cannot be edited here. */
export async function updateStaff(req, res) {
  const user = await User.findOne(tenantFilter(req, { _id: req.valid.params.id }));
  if (!user) throw ApiError.notFound('User not found');
  if (user.role === 'owner') throw ApiError.forbidden('The owner account cannot be changed here');

  const { role, isActive, password, name, phone } = req.valid.body;
  if (name) user.name = name;
  if (phone !== undefined) user.phone = phone;
  if (role) user.role = role;
  if (isActive !== undefined) user.isActive = isActive;
  if (password) user.password = password;
  if (isActive === false || password || role) user.tokenVersion += 1; // force re-login
  await user.save();
  res.json({ success: true, user });
}
