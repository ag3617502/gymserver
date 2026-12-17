import { ApiError } from '../utils/ApiError.js';

/**
 * Validates req.body / req.query / req.params against zod schemas.
 * Parsed (typed, stripped) values are stored on req.valid so controllers
 * never touch raw input.
 */
export const validate =
  ({ body, query, params } = {}) =>
  (req, _res, next) => {
    req.valid = req.valid || {};
    const parts = { body, query, params };
    for (const [key, schema] of Object.entries(parts)) {
      if (!schema) continue;
      const result = schema.safeParse(req[key] ?? {});
      if (!result.success) {
        const details = result.error.issues.map((i) => ({
          field: i.path.join('.'),
          message: i.message,
        }));
        return next(ApiError.badRequest(details[0]?.message || 'Invalid input', details));
      }
      req.valid[key] = result.data;
    }
    next();
  };
