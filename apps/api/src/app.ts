import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Env } from './env';
import { originGuard } from './middleware';
import { authRouter, meRouter } from './routes/auth';
import { auditRouter, compareRouter, designRouter, ingestRouter, turbinesRouter } from './routes/misc';
import { reportsRouter, runsRouter, scenariosRouter } from './routes/scenarios';
import { usersRouter } from './routes/users';

export function createApp(env: Env) {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY ? (process.env.VERCEL ? 1 : true) : false); // on Vercel: exactly one proxy hop
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use(rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false }));
  app.use(originGuard(env));

  const api = express.Router();
  api.get('/health', (_req, res) => res.json({ ok: true, simulated: true }));
  api.use('/auth', authRouter(env));
  api.use('/me', meRouter(env));
  api.use('/users', usersRouter(env));
  api.use('/scenarios', scenariosRouter(env));
  api.use('/runs', runsRouter(env));
  api.use('/design-params', designRouter(env));
  api.use('/turbines', turbinesRouter(env));
  api.use('/compare-turbines', compareRouter(env));
  api.use('/reports', reportsRouter(env));
  api.use('/audit', auditRouter(env));
  api.use('/ingest', ingestRouter(env));
  api.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use('/api', api);

  if (env.SERVE_WEB) {
    const dist = resolve(__dirname, '../../web/dist');
    if (existsSync(dist)) {
      app.use(express.static(dist));
      app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(resolve(dist, 'index.html')));
    }
  }

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled error:', err.message); // message only: no bodies, cookies or secrets
    res.status(500).json({ error: 'Internal server error' });
  });
  return app;
}
