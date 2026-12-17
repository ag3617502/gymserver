/**
 * Strips keys starting with "$" or containing "." from request input,
 * preventing MongoDB operator injection (e.g. { "password": { "$ne": null } }).
 * Mutates objects in place so it works with Express 4 and 5 getters.
 */
function clean(value, depth = 0) {
  if (depth > 10 || value === null || typeof value !== 'object') return;
  for (const key of Object.keys(value)) {
    if (key.startsWith('$') || key.includes('.') || key === '__proto__' || key === 'constructor') {
      delete value[key];
    } else {
      clean(value[key], depth + 1);
    }
  }
}

export function sanitizeInput(req, _res, next) {
  clean(req.body);
  clean(req.query);
  clean(req.params);
  next();
}
