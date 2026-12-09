import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { User } from '@prisma/client';
import { z, type ZodTypeAny } from 'zod';
import { prisma } from './db';
import { can, type Action } from './can';
import type { Env } from './env';
import { COOKIE_NAME, createSession, csrfFor, safeEqual, sign, verifySession, type SessionPayload } from './session';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { user?: User; session?: SessionPayload } }
}

export const ah = (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler => (req, res, next) => { fn(req, res, next).catch(next); };

export function cookieOptions(env: Env) {
  return { httpOnly: true, secure: env.NODE_ENV === 'production' || env.COOKIE_SECURE, sameSite: 'lax' as const, path: '/', maxAge: env.SESSION_HOURS * 3600_000 };
}

export function startSession(env: Env, res: Response, uid: string) {
  const { token } = createSession(env.SESSION_SECRET, uid, env.SESSION_HOURS);
  res.cookie(COOKIE_NAME, token, cookieOptions(env));
}

/** Rejects state-changing requests from other origins. */
export function originGuard(env: Env): RequestHandler {
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin && origin !== env.WEB_ORIGIN) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
}

export function requireAuth(env: Env, opts: { csrf?: boolean } = { csrf: true }): RequestHandler {
  return ah(async (req, res, next) => {
    const p = verifySession(env.SESSION_SECRET, req.cookies?.[COOKIE_NAME]);
    if (!p) return void res.status(401).json({ error: 'Not signed in' });
    const user = await prisma.user.findUnique({ where: { id: p.uid } });
    if (!user || !user.active) return void res.status(403).json({ error: 'Not authorised' });
    if (opts.csrf !== false && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const sent = req.get('x-csrf-token') ?? '';
      if (!safeEqual(sent, csrfFor(env.SESSION_SECRET, p))) return void res.status(403).json({ error: 'Invalid CSRF token' });
    }
    // sliding expiry: re-issue once half the lifetime has passed
    if (p.exp - Date.now() < (env.SESSION_HOURS * 3600_000) / 2) {
      const now = Date.now();
      const fresh: SessionPayload = { ...p, iat: now, exp: now + env.SESSION_HOURS * 3600_000 };
      res.cookie(COOKIE_NAME, sign(env.SESSION_SECRET, fresh), cookieOptions(env));
      p.exp = fresh.exp;
    }
    req.user = user;
    req.session = p;
    next();
  });
}

export function need(action: Action): RequestHandler {
  return (req, res, next) => (can(req.user, action) ? next() : void res.status(403).json({ error: 'Not permitted' }));
}

export function validate<T extends ZodTypeAny>(schema: T, source: 'body' | 'query' | 'params' = 'body'): RequestHandler {
  return (req, res, next) => {
    const r = schema.safeParse(req[source]);
    if (!r.success) return void res.status(400).json({ error: 'Invalid request', issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    (req as unknown as Record<string, unknown>)[source] = r.data;
    next();
  };
}

export const idParam = z.object({ id: z.string().min(1).max(64) });
export const emailSchema = z.string().trim().toLowerCase().email().max(254);
