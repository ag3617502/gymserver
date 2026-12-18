import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import { connectDB } from './config/db.js';
import { asyncHandler } from './utils/ApiError.js';
import { sanitizeInput } from './middleware/sanitize.js';
import { errorHandler, notFound } from './middleware/error.js';
import routes from './routes/index.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || env.clientOrigins.includes(origin)),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(sanitizeInput);
  app.use(rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false }));
  if (!env.isProd) app.use(morgan('dev'));

  app.get('/', (_req, res) => res.json({ ok: true, service: 'gym-saas-server' }));
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  // Serverless entrypoints (e.g. Vercel) import the app directly without calling start().
  app.use(
    '/api',
    asyncHandler(async (_req, _res, next) => {
      await connectDB(env.MONGO_URI);
      next();
    }),
    routes,
  );

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export default createApp();
