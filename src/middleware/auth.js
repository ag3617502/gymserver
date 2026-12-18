import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { Tenant, User } from '../models/index.js';
import { ApiError, asyncHandler } from '../utils/ApiError.js';

export const AUTH_COOKIE = 'gym_token';

export function signToken(user) {
  return jwt.sign(
    { sub: String(user._id), tid: String(user.tenantId), role: user.role, v: user.tokenVersion },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN, algorithm: 'HS256' },
  );
}

export const cookieOptions = (req) => {
  const isHttps = env.isProd || Boolean(req?.secure || req?.headers?.['x-forwarded-proto'] === 'https');
  return {
    httpOnly: true, // not readable by JavaScript -> safe from XSS token theft
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'strict',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  };
};

function extractToken(req) {
  if (req.cookies?.[AUTH_COOKIE]) return req.cookies[AUTH_COOKIE];
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  return null;
}

/** Verifies the JWT and attaches req.user and req.tenant. */
export const requireAuth = asyncHandler(async (req, _res, next) => {
  const token = extractToken(req);
  if (!token) throw ApiError.unauthorized();

  let payload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    throw ApiError.unauthorized('Session expired, please log in again');
  }

  const [user, tenant] = await Promise.all([
    User.findOne({ _id: payload.sub, tenantId: payload.tid }).lean(),
    Tenant.findById(payload.tid).lean(),
  ]);

  if (!user || !user.isActive || user.tokenVersion !== payload.v) {
    throw ApiError.unauthorized('Session is no longer valid');
  }
  if (!tenant || tenant.status !== 'active') {
    throw ApiError.forbidden('This gym account is suspended');
  }

  req.user = { id: user._id, tenantId: user.tenantId, role: user.role, name: user.name, email: user.email };
  req.tenant = tenant;
  next();
});

/** Restricts a route to the given roles. */
export const requireRole =
  (...roles) =>
  (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) return next(ApiError.forbidden());
    next();
  };

/** Shorthand: the tenant filter every query must include. */
export const tenantFilter = (req, extra = {}) => ({ tenantId: req.user.tenantId, ...extra });
